import "server-only";
import { auditIdentity, type StaffAuditActor } from "@/lib/admin/audit";
import { BaseRepository, DatabaseError, db, getServerSupabase, type ProductVariantRow } from "@/lib/db";
import { pageInput, pagination } from "@/lib/db/pagination";
import { demoTransaction } from "@/lib/inventory/demoTransaction";
import {
  canManagePurchases, MAX_PURCHASE_COST, MAX_PURCHASE_LINES, MAX_PURCHASE_QUANTITY,
  type PurchaseCost, type PurchaseLine, type PurchaseOrder, type PurchaseReceipt, type PurchaseReceiptLine, type Supplier,
} from "./types";

const suppliers = new BaseRepository<Supplier>("purchase_suppliers");
const orders = new BaseRepository<PurchaseOrder>("supplier_purchase_orders");
const lines = new BaseRepository<PurchaseLine>("supplier_purchase_lines");
const receipts = new BaseRepository<PurchaseReceipt>("supplier_purchase_receipts");
const receiptLines = new BaseRepository<PurchaseReceiptLine>("supplier_purchase_receipt_lines");
const requests = new BaseRepository<{ id: string; actor_id: string; input: string; entity_id: string }>("supplier_purchase_requests");
const variants = new BaseRepository<ProductVariantRow>("product_variants");

export class PurchaseError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function identifier(value: unknown, label: string) {
  if (typeof value !== "string" || !uuid.test(value)) throw new PurchaseError(`Choose a valid ${label}.`);
  return value.toLowerCase();
}

function bodyObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PurchaseError("Enter valid purchase details.");
  return value as Record<string, unknown>;
}

function field(value: unknown, label: string, max: number, required?: false): string | null;
function field(value: unknown, label: string, max: number, required: true): string;
function field(value: unknown, label: string, max: number, required = false) {
  if (value == null || value === "") {
    if (required) throw new PurchaseError(`Enter ${label}.`);
    return null;
  }
  if (typeof value !== "string" || value.length > max || value.includes("\0") || (required && !value.trim())) {
    throw new PurchaseError(`Enter ${label} within ${max} characters.`);
  }
  return value.trim() || null;
}

function whole(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new PurchaseError(`Enter ${label} as a whole number from ${min} to ${max.toLocaleString("en-US")}.`);
  }
  return value;
}

function boundedItems(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PURCHASE_LINES) {
    throw new PurchaseError(`Enter 1 to ${MAX_PURCHASE_LINES} items.`);
  }
  return value.map(bodyObject);
}

function command(value: unknown) {
  const body = bodyObject(value);
  const action = body.action;
  if (action === "create_supplier" || action === "update_supplier") {
    const fields = { name: field(body.name, "a supplier name", 140, true), contact: field(body.contact, "contact details", 240) };
    return action === "create_supplier" ? { action, ...fields } as const : {
      action, ...fields, supplierId: identifier(body.supplierId, "supplier"),
      expectedRevision: whole(body.expectedRevision, 1, 2_147_483_647, "the supplier revision"),
    } as const;
  }
  const reference = field(body.reference, "a reference", 140);
  if (action === "create_order") {
    const items = boundedItems(body.items).map(item => ({
      sku: field(item.sku, "a catalog SKU", 140, true).toUpperCase(),
      quantity: whole(item.quantity, 1, MAX_PURCHASE_QUANTITY, "quantity"),
      unitCost: whole(item.unitCost, 0, MAX_PURCHASE_COST, "unit cost"),
    }));
    if (new Set(items.map(item => item.sku)).size !== items.length) throw new PurchaseError("Enter each catalog SKU once.");
    return { action, supplierId: identifier(body.supplierId, "supplier"), reference, items } as const;
  }
  if (action === "receive") {
    const items = boundedItems(body.items).map(item => ({
      lineId: identifier(item.lineId, "purchase line"),
      quantity: whole(item.quantity, 1, MAX_PURCHASE_QUANTITY, "received quantity"),
      unitCost: item.unitCost == null ? null : whole(item.unitCost, 0, MAX_PURCHASE_COST, "unit cost"),
      freightAndFees: item.freightAndFees == null ? 0 : whole(item.freightAndFees, 0, MAX_PURCHASE_COST, "freight and fees"),
    }));
    if (new Set(items.map(item => item.lineId)).size !== items.length) throw new PurchaseError("Enter each received item once.");
    return { action, orderId: identifier(body.orderId, "purchase order"), reference, items } as const;
  }
  throw new PurchaseError("Choose a purchasing action.");
}

type Command = ReturnType<typeof command>;
type OrderCommand = Extract<Command, { action: "create_order" }>;
type ReceiptCommand = Extract<Command, { action: "receive" }>;
type PurchaseEvent = { id: string; action: string; after: Record<string, string | number>; before?: Record<string, string | number> };

function mustExist<T>(row: T | null, label: string) {
  if (!row) throw new PurchaseError(`${label} not found.`, 404);
  return row;
}

async function saveOrder(id: string, input: OrderCommand): Promise<PurchaseEvent> {
  const supplier = mustExist(await suppliers.findById(input.supplierId), "Supplier");
  const [products, activeVariants] = await Promise.all([db.products.findMany({ is_active: true }), variants.findMany({ is_active: true })]);
  const productsById = new Map(products.map(product => [product.id, product]));
  const parentIds = new Set(activeVariants.map(variant => variant.product_id));
  const catalog = [
    ...products.filter(product => !parentIds.has(product.id)).map(product => ({
      product_id: product.id, variant_id: null, name: product.name, sku: product.sku,
    })),
    ...activeVariants.filter(variant => productsById.has(variant.product_id)).map(variant => ({
      product_id: variant.product_id, variant_id: variant.id, name: `${productsById.get(variant.product_id)!.name} · ${variant.name}`, sku: variant.sku,
    })),
  ];
  const orderedUnits = input.items.reduce((sum, item) => sum + item.quantity, 0);
  await orders.create({ id, supplier_id: supplier.id, supplier_name: supplier.name, reference: input.reference,
    ordered_units: orderedUnits, received_units: 0, created_at: new Date().toISOString() });
  for (const item of input.items) {
    const matches = catalog.filter(entry => entry.sku.trim().toUpperCase() === item.sku);
    if (matches.length !== 1) throw new PurchaseError(matches.length ? `More than one catalog item matches SKU: ${item.sku}` : `Unknown active SKU: ${item.sku}`);
    await lines.create({ ...matches[0], order_id: id, sku: item.sku, quantity: item.quantity, received_quantity: 0, unit_cost: item.unitCost });
  }
  return { id, action: "PURCHASE_ORDER_CREATED", after: { order_id: id, supplier_id: supplier.id, ordered_units: orderedUnits, received_units: 0 } };
}

async function saveReceipt(id: string, input: ReceiptCommand, actor: StaffAuditActor): Promise<PurchaseEvent> {
  const order = mustExist(await orders.findById(input.orderId), "Purchase order");
  const timestamp = new Date().toISOString();
  await receipts.create({ id, order_id: order.id, reference: input.reference, recorded_by: actor.name, recorded_at: timestamp });
  let units = 0;
  for (const item of input.items) {
    const line = await lines.findById(item.lineId);
    if (!line || line.order_id !== order.id) throw new PurchaseError("This item belongs to another purchase order.");
    const received = line.received_quantity + item.quantity;
    if (received > line.quantity) throw new PurchaseError(`Delivery exceeds outstanding units for ${line.sku}.`, 409);
    await receiptLines.create({ receipt_id: id, line_id: line.id, product_id: line.product_id, variant_id: line.variant_id,
      quantity: item.quantity, unit_cost: item.unitCost ?? line.unit_cost, freight_and_fees: item.freightAndFees, recorded_at: timestamp });
    await lines.update(line.id, { received_quantity: received });
    units += item.quantity;
  }
  const received = order.received_units + units;
  await orders.update(order.id, { received_units: received });
  return { id: order.id, action: "PURCHASE_RECEIPT_RECORDED", before: { order_id: order.id, received_units: order.received_units },
    after: { order_id: order.id, receipt_id: id, received_units: received } };
}

async function saveSupplier(id: string, input: Extract<Command, { action: "create_supplier" | "update_supplier" }>): Promise<PurchaseEvent> {
  const existing = input.action === "update_supplier" ? mustExist(await suppliers.findById(input.supplierId), "Supplier") : null;
  if (input.action === "update_supplier" && existing?.revision !== input.expectedRevision) {
    throw new PurchaseError("Supplier details changed. Reload before saving.", 409);
  }
  const duplicate = (await suppliers.findMany()).some(supplier => supplier.id !== existing?.id && supplier.name.toLowerCase() === input.name.toLowerCase());
  if (duplicate) throw new PurchaseError("There is already a supplier with that name.", 409);
  const supplierId = existing?.id ?? id;
  const fields = { name: input.name, contact: input.contact, revision: (existing?.revision ?? 0) + 1 };
  if (existing) await suppliers.update(supplierId, fields);
  else await suppliers.create({ id, ...fields });
  return { id: supplierId, action: existing ? "SUPPLIER_UPDATED" : "SUPPLIER_CREATED",
    before: existing ? { supplier_id: existing.id, revision: existing.revision } : undefined,
    after: { supplier_id: supplierId, revision: fields.revision } };
}

export async function applyPurchase(body: unknown, requestKey: unknown, actor: StaffAuditActor) {
  if (!canManagePurchases(actor.role)) throw new PurchaseError("Purchasing permission is required.", 403);
  const id = identifier(requestKey, "request key");
  const input = command(body);
  const client = getServerSupabase();
  if (client) {
    const { data, error } = await client.rpc("apply_supplier_purchase", { p_id: id, p_input: input, p_actor: actor });
    if (error?.code === "PT409" || error?.code === "PT404" || error?.code === "22023" || error?.code === "42501") {
      const status = { PT409: 409, PT404: 404, "22023": 400, "42501": 403 }[error.code];
      throw new PurchaseError(error.message, status);
    }
    if (error?.code === "23505") throw new PurchaseError("These purchase details duplicate an existing record.", 409);
    if (error || typeof data !== "string") throw new DatabaseError("applyPurchase", "purchasing", error?.code);
    return data;
  }

  return demoTransaction(async () => {
    const payload = JSON.stringify(input);
    const prior = await requests.findById(id);
    if (prior) {
      if (prior.actor_id !== actor.id || prior.input !== payload) throw new PurchaseError("This request key was used for different purchase details.", 409);
      return prior.entity_id;
    }
    const event = input.action === "create_order" ? await saveOrder(id, input)
      : input.action === "receive" ? await saveReceipt(id, input, actor) : await saveSupplier(id, input);
    await db.auditLogs.log({ ...auditIdentity(actor, actor.role), action: event.action, entity_type: "purchasing", entity_id: event.id,
      before_state: event.before, after_state: event.after });
    await requests.create({ id, actor_id: actor.id, input: payload, entity_id: event.id });
    return event.id;
  });
}

export async function listPurchases(kind: "suppliers" | "orders", requestedPage: string | null) {
  const { page, limit } = pageInput(requestedPage, 20);
  const offset = (page - 1) * limit;
  if (kind === "suppliers") {
    const [rows, total] = await Promise.all([suppliers.findMany({}, { orderBy: "name", limit, offset }), suppliers.count()]);
    return { suppliers: rows, pagination: pagination(total, page, limit) };
  }
  const [rows, total] = await Promise.all([orders.findMany({}, { orderBy: "created_at", orderDirection: "desc", limit, offset }), orders.count()]);
  return { orders: rows, pagination: pagination(total, page, limit) };
}

export async function readPurchase(id: string, requestedPage: string | null) {
  const orderId = identifier(id, "purchase order");
  const { page, limit } = pageInput(requestedPage, 10);
  const filter = { order_id: orderId };
  const [order, orderLines, history, receiptCount] = await Promise.all([
    orders.findById(orderId), lines.findMany(filter, { orderBy: "sku", limit: MAX_PURCHASE_LINES }),
    receipts.findMany(filter, { orderBy: "recorded_at", orderDirection: "desc", limit, offset: (page - 1) * limit }), receipts.count(filter),
  ]);
  const purchase = mustExist(order, "Purchase order");
  const deliveries = await Promise.all(history.map(async receipt => ({
    ...receipt, items: await receiptLines.findMany({ receipt_id: receipt.id }, { orderBy: "line_id", limit: MAX_PURCHASE_LINES }),
  })));
  return { order: purchase, lines: orderLines, receipts: deliveries, pagination: pagination(receiptCount, page, limit) };
}

export async function readPurchaseCosts(productId: string): Promise<PurchaseCost[]> {
  field(productId, "a product ID", 150, true);
  const client = getServerSupabase();
  if (client) {
    const { data, error } = await client.rpc("read_latest_purchase_costs", { p_product_id: productId });
    if (error || !Array.isArray(data)) throw new DatabaseError("readPurchaseCosts", "purchasing", error?.code);
    return data;
  }
  const product = mustExist(await db.products.findById(productId), "Product");
  const rows = await receiptLines.findMany({ product_id: productId }, { orderBy: "recorded_at", orderDirection: "desc" });
  const latest = new Map<string | null, PurchaseReceiptLine>();
  for (const row of rows) if (!latest.has(row.variant_id)) latest.set(row.variant_id, row);
  return Promise.all(Array.from(latest.values(), async row => {
    const line = mustExist(await lines.findById(row.line_id), "Purchase line");
    const order = mustExist(await orders.findById(line.order_id), "Purchase order");
    const variant = row.variant_id ? await variants.findById(row.variant_id) : null;
    return { sku: row.variant_id ? variant?.sku ?? line.sku : product.sku, supplier: order.supplier_name, recorded_at: row.recorded_at,
      landed_unit_cost: row.unit_cost + Math.round(row.freight_and_fees * 100 / row.quantity) / 100,
      selling_price: row.variant_id ? variant?.sale_price ?? variant?.price ?? null : product.sale_price ?? product.retail_price };
  }));
}
