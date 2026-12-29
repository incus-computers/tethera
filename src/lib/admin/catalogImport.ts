import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { NextRequest } from "next/server";
import type { AdminUser } from "@/lib/auth/adminAuth";
import { hasPermission } from "@/lib/auth/rbac";
import { auditIdentity, staffAuditActor } from "@/lib/admin/audit";
import { writeCatalog } from "@/lib/admin/catalogWrites";
import { AdminInputError } from "@/lib/admin/input";
import { checkPublishedPrice } from "@/lib/admin/productInput";
import type { CsvImportPreviewItem } from "@/lib/csv/productCsv";
import { BaseRepository, DatabaseError, db, getServerSupabase, type PcBuilderSlot, type Product, type StoreInventory } from "@/lib/db";
import { FLAGSHIP_STORE_ID } from "@/lib/db/repositories/stores.repository";
import { adjustStock, isVariantSku, StockAdjustmentError } from "@/lib/inventory/adjustments";
import { demoTransaction } from "@/lib/inventory/demoTransaction";

const slots: Record<string, PcBuilderSlot> = {
  cpu: "cpu", gpu: "gpu", motherboards: "motherboard", ram: "ram", cooling: "cooler",
  storage: "storage_primary", cases: "case", "power-supplies": "psu", "operating-systems": "os",
};
const fallbackImage = "https://images.unsplash.com/photo-1591799264318-7e6ef8ddb7ea?w=500&auto=format&fit=crop&q=60";

type ImportResult = {
  id: string;
  summary: { created: number; updated: number; stockAdjusted: number; total: number };
  rows: { sku: string; productId: string; action: "created" | "updated"; movementId: string | null }[];
};
type UndoRow = {
  sku: string;
  productId: string;
  productBefore: Product | null;
  productAfter: Product;
  stockBefore?: number;
  stockAfter?: StoreInventory | null;
  movementId?: string;
};
const receipts = new BaseRepository<{
  id: string; fingerprint: string; result: ImportResult; createdAt?: string; fileName?: string;
  undoRows?: UndoRow[]; rolledBackAt?: string;
}>("staff_catalog_imports");
const rawProducts = new BaseRepository<Product>("products");
const orderItems = new BaseRepository<{ id: string; product_id: string }>("order_items");
const variants = new BaseRepository<{ id: string; product_id: string }>("product_variants");
export const IMPORT_HISTORY_PAGE_SIZE = 20;

function prepareRow(item: CsvImportPreviewItem, batchKey: string | undefined, actorId: string) {
  const stockKey = batchKey && "csv:" + createHash("sha256").update(JSON.stringify([batchKey, item.sku])).digest("hex");
  const productId = stockKey
    ? "prod-import-" + createHash("sha256").update(JSON.stringify([actorId, stockKey])).digest("hex").slice(0, 32)
    : "prod-" + randomUUID();
  const categorySlot = item.categorySlot !== undefined ? item.categorySlot : slots[item.categorySlug];
  const patch: Partial<Product> = {
    name: item.name, ...(item.brandProvided !== false && item.brand ? { brand: item.brand } : {}), category_slug: item.categorySlug,
    retail_price: item.retailPrice,
    ...(item.salePrice !== undefined && { sale_price: item.salePrice }),
    ...(item.costPrice !== undefined && { cost_price: item.costPrice }),
    ...(item.status !== undefined && { is_active: item.status === "ACTIVE" }),
    ...(item.warrantyMonths !== undefined && { warranty_months: item.warrantyMonths }),
    category_id: item.categoryId ?? null,
    ...(categorySlot !== undefined ? { pc_builder_slot: categorySlot } : {}),
    ...(item.description ? { description: item.description } : {}),
    ...(Object.keys(item.specs).length ? { specs: item.specs } : {}),
  };
  const stock = item.stockDelta != null ? { deltaQuantity: item.stockDelta }
    : item.stockOnHand != null && item.stockOnHand !== item.expectedStock
      ? { newStockOnHand: item.stockOnHand, expectedStock: item.expectedStock }
      : null;
  const baseSlug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || productId;
  const skuSuffix = item.sku.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);
  return {
    sku: item.sku, productId, patch, stock, stockKey,
    slug: skuSuffix ? `${baseSlug}-${skuSuffix}` : baseSlug,
    needsExisting: item.expectedStock !== undefined,
  };
}

export async function importStaffCatalog(
  items: CsvImportPreviewItem[], batchKey: string | undefined, fingerprint: string, user: AdminUser, req: NextRequest, fileName?: string,
): Promise<ImportResult> {
  const actor = staffAuditActor(req, user);
  const id = randomUUID();
  const key = batchKey ?? id;
  const rows = items.map(item => prepareRow(item, batchKey, actor.id));
  const client = getServerSupabase();
  const inventoryAllowed = hasPermission(user.role, "inventory:adjust");
  if (client) {
    const version = await client.from("application_schema_versions").select("version")
      .eq("version", "20261204090000_safe_catalog_import_defaults").maybeSingle();
    if (version.error || !version.data) {
      throw new StockAdjustmentError("Apply the safe catalogue import migration before importing a CSV.", 409);
    }
    const { data, error } = await client.rpc("commit_staff_catalog_import", {
      p_id: id, p_key: key, p_fingerprint: fingerprint, p_rows: rows,
      p_actor: { ...actor, importFilename: fileName }, p_inventory_allowed: inventoryAllowed,
    });
    if (error?.code === "PT422") throw new AdminInputError("price", error.message);
    if (error?.code === "PT403" || error?.code === "PT409" || error?.code === "PT404" || error?.code === "22023") {
      throw new StockAdjustmentError(error.message, error.code === "22023" ? 400 : Number(error.code.slice(2)));
    }
    if (error || !data?.summary) throw new DatabaseError("commitCatalogImport", "products", error?.code);
    return data as ImportResult;
  }

  return demoTransaction(async () => {
    const receiptId = JSON.stringify([actor.id, key]);
    const previous = await receipts.findById(receiptId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        throw new StockAdjustmentError("This import key was already used for a different CSV file.", 409);
      }
      if (previous.rolledBackAt) throw new StockAdjustmentError("This import was undone. Start a new import to apply the file again.", 409);
      return previous.result;
    }
    const catalog = new Map((await db.products.findMany()).map(product => [product.sku.toUpperCase(), product]));
    const result: ImportResult = { id, summary: { created: 0, updated: 0, stockAdjusted: 0, total: rows.length }, rows: [] };
    const undoRows: UndoRow[] = [];
    for (const row of rows) {
      const existing = catalog.get(row.sku);
      if (row.needsExisting && !existing) {
        throw new StockAdjustmentError("A SKU from the exported stock snapshot no longer exists. Refresh the export.");
      }
      const stock = row.stock;
      if (stock && !inventoryAllowed) throw new StockAdjustmentError("Inventory adjustment permission required.", 403);
      if (!existing && row.stock?.deltaQuantity != null && row.stock.deltaQuantity < 0) {
        throw new StockAdjustmentError("A new product cannot start with a negative stock delta.");
      }
      if (!existing && await isVariantSku(row.sku)) {
        throw new StockAdjustmentError("Adjust variant stock from the product's Inventory section.");
      }
      const productId = existing?.id ?? row.productId;
      const action = existing ? "updated" : "created";
      const productBefore = await rawProducts.findById(productId);
      if (existing?.sale_price != null && row.patch.sale_price === undefined &&
          row.patch.retail_price !== undefined && existing.sale_price > row.patch.retail_price) {
        throw new StockAdjustmentError(`The existing sale price for ${row.sku} exceeds the new retail price. Supply a new sale_price or enter CLEAR.`);
      }
      const product = existing
        ? await writeCatalog("product", "update", productId, row.patch, user, req)
        : await writeCatalog("product", "create", productId, {
          sku: row.sku, slug: row.slug, brand: "Incus", images: [fallbackImage], pc_builder_slot: null,
          warranty_months: 0, sale_price: null, cost_price: null, specs: {}, variations: [],
          description: `${row.patch.brand || "Incus"} ${row.patch.name} high performance hardware.`,
          ...row.patch,
          is_active: row.patch.is_active === true && stock !== null && row.patch.warranty_months != null,
        }, user, req);
      if (!product) throw new DatabaseError("commitCatalogImport", "products", "PT409");
      const adjustment = stock && await adjustStock({
        ...stock, productId, requestKey: row.stockKey, notes: "Bulk CSV import: " + row.sku,
      }, user, req);
      if (adjustment) result.summary.stockAdjusted++;
      undoRows.push(structuredClone({ sku: row.sku, productId, productBefore, productAfter: (await rawProducts.findById(productId))!,
        ...(adjustment && { stockBefore: adjustment.previousStock,
          stockAfter: await db.inventory.getByProductAndStore(productId, FLAGSHIP_STORE_ID), movementId: adjustment.ledgerEntry?.id }) }));
      result.summary[action]++;
      result.rows.push({ sku: row.sku, productId, action, movementId: adjustment?.ledgerEntry?.id ?? null });
    }
    const { total, ...summary } = result.summary;
    await db.auditLogs.log({
      ...auditIdentity(actor, user.role), action: "BULK_CATALOG_IMPORT", entity_type: "catalog", entity_id: id,
      before_state: null, after_state: { totalRows: total, summary },
    });
    await receipts.create({ id: receiptId, fingerprint, result, undoRows, createdAt: new Date().toISOString(), fileName });
    return result;
  });
}

export async function listCatalogImports(offset: number) {
  const client = getServerSupabase();
  if (client) {
    const { data, error } = await client.rpc("list_staff_catalog_imports", { p_offset: offset });
    if (error || !Array.isArray(data)) throw new DatabaseError("listCatalogImports", "staff_catalog_imports", error?.code);
    return data;
  }
  return (await receipts.findMany()).sort((left, right) => (right.createdAt ?? "").localeCompare(left.createdAt ?? "")
      || right.result.id.localeCompare(left.result.id))
    .slice(offset, offset + IMPORT_HISTORY_PAGE_SIZE + 1).map(({ result, createdAt, fileName, undoRows, rolledBackAt }) => ({
      id: result.id, summary: result.summary, createdAt, fileName, rolledBackAt, canUndo: Boolean(undoRows && !rolledBackAt),
    }));
}

export async function undoCatalogImport(id: string, user: AdminUser, req: NextRequest) {
  const actor = staffAuditActor(req, user);
  const client = getServerSupabase();
  if (client) {
    const { data, error } = await client.rpc("undo_staff_catalog_import", { p_id: id, p_actor: actor });
    if (error?.code === "PT422") throw new StockAdjustmentError(error.message, 409);
    if (error?.code === "PT404" || error?.code === "PT409") throw new StockAdjustmentError(error.message, Number(error.code.slice(2)));
    if (error || !data) throw new DatabaseError("undoCatalogImport", "staff_catalog_imports", error?.code);
    return data as string;
  }

  return demoTransaction(async () => {
    const receipt = (await receipts.findMany()).find(entry => entry.result.id === id);
    if (!receipt) throw new StockAdjustmentError("This import could not be found.", 404);
    if (receipt.rolledBackAt) return receipt.rolledBackAt;
    if (!receipt.undoRows) throw new StockAdjustmentError("This import was saved before undo snapshots were available.", 409);

    for (const row of receipt.undoRows) {
      const { productId, sku } = row;
      const product = await rawProducts.findById(productId);
      if (!product || !isDeepStrictEqual(product, row.productAfter)) throw new StockAdjustmentError(`Product ${sku} has changed since this import.`, 409);
      if (row.stockAfter) {
        const balance = await db.inventory.getByProductAndStore(productId, FLAGSHIP_STORE_ID);
        const ledger = await db.inventoryLedger.findMany({ product_id: productId, store_id: FLAGSHIP_STORE_ID });
        if (!balance || !isDeepStrictEqual(balance, row.stockAfter) || ledger[ledger.length - 1]?.id !== row.movementId) {
          throw new StockAdjustmentError(`Stock for ${sku} has changed since this import.`, 409);
        }
        await adjustStock({ productId, newStockOnHand: row.stockBefore!, expectedStock: balance.stock_on_hand,
          reasonCode: "MANUAL_AUDIT", notes: `Undo bulk CSV import ${id}` }, user, req);
      }
      if (!row.productBefore) {
        const balances = await db.inventory.findMany({ product_id: productId });
        if (balances.some(balance => !row.stockAfter || balance.store_id !== FLAGSHIP_STORE_ID) || await variants.count({ product_id: productId }) ||
          await orderItems.count({ product_id: productId })) throw new StockAdjustmentError(`Product ${sku} has been used since this import.`, 409);
        await rawProducts.update(productId, { is_active: false });
      } else {
        const before = row.productBefore;
        if (product.is_active !== before.is_active || product.retail_price !== before.retail_price || product.sale_price !== before.sale_price) {
          try {
            checkPublishedPrice(before.is_active, before.retail_price, before.sale_price, "product");
          } catch (error) {
            if (!(error instanceof AdminInputError)) throw error;
            throw new StockAdjustmentError(error.message, 409);
          }
        }
        if (before.category_id && !await db.categories.findById(before.category_id)) {
          throw new StockAdjustmentError(`The previous category for ${sku} has been deleted.`, 409);
        }
        const restored = { ...Object.fromEntries(Object.keys(product).map(key => [key, undefined])), ...before };
        await rawProducts.update(productId, restored);
      }
    }
    const rolledBackAt = new Date().toISOString();
    await receipts.update(receipt.id, { rolledBackAt });
    await db.auditLogs.log({ ...auditIdentity(actor, user.role), action: "BULK_CATALOG_IMPORT_UNDONE", entity_type: "catalog", entity_id: id,
      after_state: { totalRows: receipt.undoRows.length, summary: receipt.result.summary } });
    return rolledBackAt;
  });
}
