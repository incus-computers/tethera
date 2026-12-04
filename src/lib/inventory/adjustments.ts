import "server-only";
import type { NextRequest } from "next/server";
import type { AdminUser } from "@/lib/auth/adminAuth";
import { badRequestProblem, conflictProblem, notFoundProblem } from "@/lib/api/problemDetails";
import { db, BaseRepository, DatabaseError, getServerSupabase } from "@/lib/db";
import type { InventoryAdjustmentLedgerRow, ProductVariantRow, StoreInventory } from "@/lib/db";
import { FLAGSHIP_STORE_ID } from "@/lib/db/repositories/stores.repository";
import { auditIdentity, staffAuditActor, staffRpcCall } from "@/lib/admin/audit";
import { demoTransaction } from "./demoTransaction";

const REASON_CODES = ["SALE", "RESTOCK", "RETURN", "DAMAGE", "MANUAL_AUDIT", "CANCELLED_ORDER"] as const;
const MAX_STOCK = 2147483647;
const variants = new BaseRepository<ProductVariantRow>("product_variants");

type Adjustment = {
  productId: string;
  storeId?: string;
  variantId?: string;
  deltaQuantity?: number;
  newStockOnHand?: number;
  expectedStock?: number;
  lowStockThreshold?: number;
  reasonCode?: (typeof REASON_CODES)[number];
  notes?: string;
  requestKey?: string;
};

type Balance = Pick<StoreInventory, "id" | "store_id" | "product_id" | "stock_on_hand" | "stock_reserved"> & {
  variant_id: string | null;
  low_stock_threshold: number | null;
};

type AdjustmentResult = {
  inventory: Balance;
  previousStock: number;
  ledgerEntry: InventoryAdjustmentLedgerRow | null;
};

const requests = new BaseRepository<{ id: string; input: string; result: AdjustmentResult }>("staff_inventory_requests");

export class StockAdjustmentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function stockAdjustmentFailure(error: unknown, req: NextRequest) {
  if (!(error instanceof StockAdjustmentError)) return null;
  const problem = error.status === 409 ? conflictProblem : error.status === 404 ? notFoundProblem : badRequestProblem;
  return problem(error.message, { instance: req.nextUrl.pathname });
}

export function stockQuantity(value: unknown, field: string, allowNegative = false): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value > MAX_STOCK || value < (allowNegative ? -MAX_STOCK : 0)) {
    throw new StockAdjustmentError(`${field} must be a ${allowNegative ? "" : "non-negative "}whole number in range.`);
  }
  return value;
}

export function stockRequestKey(req: NextRequest): string | undefined {
  const key = req.headers.get("idempotency-key");
  if (key === null) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(key)) {
    throw new StockAdjustmentError("Invalid Idempotency-Key.");
  }
  return key;
}

export async function listVariantStock(productId: string) {
  const rows = await variants.findMany({ product_id: productId }, { orderBy: "name", orderDirection: "asc" });
  return rows.map(({ id, sku, name, stock_quantity, reserved_quantity, is_active }) => ({
    id, sku, name, is_active, stock_on_hand: stock_quantity, stock_reserved: reserved_quantity,
  }));
}

export async function isVariantSku(sku: string) {
  return Boolean(await variants.findOne({ sku }));
}

export async function adjustStock(adjustment: Adjustment, user: AdminUser, req: NextRequest): Promise<AdjustmentResult> {
  const { productId, variantId, storeId = FLAGSHIP_STORE_ID, deltaQuantity, newStockOnHand,
    lowStockThreshold, reasonCode, notes, requestKey, expectedStock } = adjustment;
  const hasDelta = deltaQuantity !== undefined;
  const hasCount = newStockOnHand !== undefined;
  const hasStock = hasDelta || hasCount;
  if (typeof productId !== "string" || !productId || typeof storeId !== "string" || !storeId ||
      (variantId !== undefined && (typeof variantId !== "string" || !variantId))) {
    throw new StockAdjustmentError("Choose a valid product, variant, and store.");
  }
  if ((hasDelta && hasCount) || (!hasStock && lowStockThreshold === undefined)) {
    throw new StockAdjustmentError("Supply a stock delta or an absolute count, or update the low-stock threshold.");
  }
  if (reasonCode !== undefined && !REASON_CODES.includes(reasonCode)) throw new StockAdjustmentError("Invalid or missing 'reasonCode'.");
  if (hasDelta && !requestKey) throw new StockAdjustmentError("Supply an Idempotency-Key for a stock delta.");
  if (variantId && (storeId !== FLAGSHIP_STORE_ID || lowStockThreshold !== undefined)) {
    throw new StockAdjustmentError("Variant stock is shared. Store thresholds apply to the product balance.");
  }
  if (notes !== undefined && (typeof notes !== "string" || notes.length > 2000)) throw new StockAdjustmentError("Notes must be at most 2,000 characters.");
  if (hasDelta) stockQuantity(deltaQuantity, "deltaQuantity", true);
  if (hasCount) stockQuantity(newStockOnHand, "newStockOnHand");
  if (expectedStock !== undefined) stockQuantity(expectedStock, "expectedStock");
  if (lowStockThreshold !== undefined) stockQuantity(lowStockThreshold, "lowStockThreshold");

  const actor = staffAuditActor(req, user);
  // Older callers did not send a count snapshot. Guard the snapshot observed by this request.
  const observed = hasCount && expectedStock === undefined
    ? variantId ? (await variants.findById(variantId))?.stock_quantity : (await db.inventory.getByProductAndStore(productId, storeId))?.stock_on_hand
    : undefined;
  const expected = hasCount ? expectedStock ?? observed ?? 0 : expectedStock;
  const input = { productId, storeId, variantId, deltaQuantity, newStockOnHand, lowStockThreshold, reasonCode, notes };
  const client = getServerSupabase();
  if (client) {
    const { data, error } = await client.rpc(...staffRpcCall("adjust_staff_inventory", { p_input: { ...input, expectedStock: expected, requestKey } }, actor));
    if (error?.code === "PT404" || error?.code === "PT409" || error?.code === "22023") {
      throw new StockAdjustmentError(error.message, error.code === "PT404" ? 404 : error.code === "PT409" ? 409 : 400);
    }
    if (error || !data?.inventory) throw new DatabaseError("adjustStock", "store_inventory", error?.code);
    return data as AdjustmentResult;
  }

  return demoTransaction(async () => {
    const fingerprint = JSON.stringify(input);
    const requestId = requestKey && JSON.stringify([actor.id, requestKey]);
    const previous = requestId ? await requests.findById(requestId) : null;
    if (previous) {
      if (previous.input !== fingerprint) throw new StockAdjustmentError("This inventory request key was already used for a different adjustment.", 409);
      return previous.result;
    }
    if (!(await db.products.findById(productId))) throw new StockAdjustmentError("Product not found.", 404);
    if (!(await db.stores.findById(storeId))) throw new StockAdjustmentError("Store not found.", 404);
    const variant = variantId ? await variants.findById(variantId) : null;
    if (variantId && variant?.product_id !== productId) throw new StockAdjustmentError("Variant not found for this product.", 404);
    if (!variant && hasStock && await variants.findOne({ product_id: productId, is_active: true })) {
      throw new StockAdjustmentError("Adjust the individual variant stock for this product.", 409);
    }
    const balance = variant ? null : await db.inventory.getByProductAndStore(productId, storeId);
    const previousStock = variant?.stock_quantity ?? balance?.stock_on_hand ?? 0;
    const reserved = variant?.reserved_quantity ?? balance?.stock_reserved ?? 0;
    const previousThreshold = variant ? null : balance?.low_stock_threshold ?? 2;
    const threshold = lowStockThreshold ?? previousThreshold;
    if (expected !== undefined && previousStock !== expected) {
      throw new StockAdjustmentError("Stock has changed. Reload the count before adjusting it.", 409);
    }
    const stock = newStockOnHand ?? previousStock + (deltaQuantity ?? 0);
    if (hasStock && (stock < Math.max(0, reserved) || stock > MAX_STOCK)) {
      throw new StockAdjustmentError("The new stock count must be in range and cover reserved units.", 409);
    }
    let id: string;
    if (variant) {
      id = variant.id;
      await variants.update(id, { stock_quantity: stock });
    } else {
      const update = { stock_on_hand: stock, low_stock_threshold: threshold! };
      const saved = balance
        ? await db.inventory.update(balance.id, update)
        : await db.inventory.create({ ...update, product_id: productId, store_id: storeId, stock_reserved: 0 });
      if (!saved) throw new DatabaseError("adjustStock", "store_inventory");
      id = saved.id;
    }
    const delta = stock - previousStock;
    const reason = reasonCode ?? (delta >= 0 ? "RESTOCK" : "MANUAL_AUDIT");
    const ledgerEntry = hasStock ? await db.inventoryLedger.recordAdjustment({
      productId, variantId, storeId, actorId: actor.id, notes, reasonCode: reason,
      deltaQuantity: delta, previousStock, newStock: stock,
    }) : null;
    const after = { store_id: storeId, variant_id: variantId ?? null,
      stock_on_hand: stock, stock_reserved: reserved, low_stock_threshold: threshold };
    const inventory = { ...after, id, product_id: productId };
    await db.auditLogs.log({
      ...auditIdentity(actor, user.role), action: "INVENTORY_ADJUSTED",
      entity_type: "inventory", entity_id: productId,
      before_state: { ...after, stock_on_hand: previousStock, low_stock_threshold: previousThreshold },
      after_state: { ...after, reason_code: reason, delta },
    });
    const result = { inventory, previousStock, ledgerEntry };
    if (requestId) await requests.create({ id: requestId, input: fingerprint, result });
    return result;
  });
}
