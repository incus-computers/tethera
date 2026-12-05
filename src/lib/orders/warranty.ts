import "server-only";
import { randomUUID } from "node:crypto";
import { db, DatabaseError, getServerSupabase, type OrderItem, type Product, type ReturnRequestRow } from "@/lib/db";
import { pageInput, pagination } from "@/lib/db/pagination";
import { demoTransaction } from "@/lib/inventory/demoTransaction";

export class WarrantyError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

const excludedStatuses = ["cancelled", "refunded", "rejected"];
const closedStatuses = ["completed", "rejected"];
const jakartaOffset = 7 * 60 * 60 * 1000;

export function warrantyExpiry(paidAt: string, months: number): string {
  const local = new Date(new Date(paidAt).getTime() + jakartaOffset);
  const day = local.getUTCDate();
  local.setUTCMonth(local.getUTCMonth() + months, 1);
  const lastDay = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
  local.setUTCDate(Math.min(day, lastDay));
  return new Date(local.getTime() - jakartaOffset).toISOString();
}

function recordedWarrantyMonths(item: OrderItem, product: Product | null) {
  const metadata = item.checkout_metadata;
  return metadata && Object.hasOwn(metadata, "warrantyMonths") ? metadata.warrantyMonths : product?.warranty_months;
}

function coverage(months: unknown, paidAt: string) {
  if (typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > 10000 || !Number.isFinite(Date.parse(paidAt))) {
    return { months: null, expiresAt: null };
  }
  return { months, expiresAt: warrantyExpiry(paidAt, months) };
}

function hasPurchasedProduct(item: OrderItem) {
  return Boolean(item.product_id) || Object.hasOwn(item.checkout_metadata ?? {}, "warrantyMonths");
}

function customerClaim(claim: ReturnRequestRow) {
  return { reference: claim.rma_number, status: claim.status, requestedAt: claim.requested_at ?? null, quantity: claim.warranty_quantity ?? 1 };
}

type WarrantyPurchaseItem = {
  id: string;
  orderId: string;
  orderNumber: string;
  paidAt: string;
  name: string;
  variant: string | null;
  quantity: number;
  warrantyMonths: unknown;
  claims: ReturnType<typeof customerClaim>[];
};

async function demoWarrantyItems(customerId: string, page: number, limit: number) {
  const purchases = (await db.orders.findMany({ customer_id: customerId }))
    .filter(order => order.paid_at && !excludedStatuses.includes(order.status))
    .sort((a, b) => Date.parse(b.paid_at!) - Date.parse(a.paid_at!) || a.id.localeCompare(b.id));
  const lines = (await Promise.all(purchases.map(async order => {
    const { items } = await db.orders.getOrderWithItems(order.id);
    return items.filter(hasPurchasedProduct).sort((a, b) => a.id.localeCompare(b.id)).map(item => ({ item, order }));
  }))).flat();
  const offset = (page - 1) * limit;
  const products = new Map<string, Promise<Product | null>>();
  const claims = new Map<string, Promise<ReturnRequestRow[]>>();
  const items = await Promise.all(lines.slice(offset, offset + limit).map(async ({ item, order }): Promise<WarrantyPurchaseItem> => {
    const productId = item.product_id;
    let product: Product | null = null;
    if (productId && (!item.product_title_snapshot || !Object.hasOwn(item.checkout_metadata ?? {}, "warrantyMonths"))) {
      if (!products.has(productId)) products.set(productId, db.products.findById(productId));
      product = await products.get(productId)!;
    }
    if (!claims.has(order.id)) claims.set(order.id, db.rma.getReturnRequests({ orderId: order.id }));
    const cases = await claims.get(order.id)!;
    return {
      id: item.id, orderId: order.id, orderNumber: order.order_number, paidAt: order.paid_at!,
      name: item.product_title_snapshot || product?.name || item.sku_snapshot || "Order item",
      variant: item.variant_title_snapshot ?? null, quantity: item.quantity, warrantyMonths: recordedWarrantyMonths(item, product),
      claims: cases.filter(claim => claim.warranty_order_item_id === item.id && claim.customer_id === customerId).map(customerClaim),
    };
  }));
  return { items, total: lines.length };
}

export async function listCustomerWarranties(customerId: string, rawPage?: string | null) {
  const { page, limit } = pageInput(rawPage, 10);
  const client = getServerSupabase();
  let result: { items: WarrantyPurchaseItem[]; total: number };
  if (client) {
    const { data, error } = await client.rpc("read_customer_warranty_items", { p_customer_id: customerId, p_page: page, p_limit: limit });
    if (error || !Array.isArray(data?.items) || !Number.isSafeInteger(data.total)) {
      throw new DatabaseError("listCustomerWarranties", "order_items", error?.code);
    }
    result = data;
  } else {
    result = await demoWarrantyItems(customerId, page, limit);
  }
  return {
    items: result.items.map(({ warrantyMonths, ...item }) => ({ ...item, ...coverage(warrantyMonths, item.paidAt) })),
    pagination: pagination(result.total, page, limit),
  };
}

export type WarrantyItem = Awaited<ReturnType<typeof listCustomerWarranties>>["items"][number];

export async function submitCustomerWarranty(customerId: string, body: unknown) {
  const { orderId, itemId, quantity, description, serial } = (body ?? {}) as Record<string, unknown>;
  if (typeof orderId !== "string" || !/^[-\w]{1,150}$/.test(orderId) || typeof itemId !== "string" || !/^[-\w]{1,150}$/.test(itemId) ||
      typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100 ||
      typeof description !== "string" || description.trim().length < 5 || description.length > 1800 ||
      (serial !== undefined && (typeof serial !== "string" || serial.length > 120))) {
    throw new WarrantyError("Choose an item, enter a valid quantity, and describe the problem.", 400);
  }
  const notes = typeof serial === "string" && serial.trim() ? `Serial number: ${serial.trim()}\n\n${description.trim()}` : description.trim();
  const client = getServerSupabase();
  if (client) {
    const { data, error } = await client.rpc("submit_warranty_claim", {
      p_customer_id: customerId, p_order_id: orderId, p_order_item_id: itemId, p_quantity: quantity, p_notes: notes,
    });
    if (error?.code === "PT400" || error?.code === "PT404" || error?.code === "PT409") {
      throw new WarrantyError(error.message, Number(error.code.slice(2)));
    }
    if (error || !data?.id) throw new DatabaseError("submitWarrantyClaim", "return_requests", error?.code);
    return customerClaim(data);
  }

  return demoTransaction(async () => {
    const { order, items } = await db.orders.getOrderWithItems(orderId);
    const item = items.find(line => line.id === itemId);
    if (!order || order.customer_id !== customerId || !item || !hasPurchasedProduct(item)) throw new WarrantyError("Order item not found.", 404);
    if (!order.paid_at || excludedStatuses.includes(order.status)) throw new WarrantyError("A paid, eligible order is required for a warranty claim.", 409);
    if (quantity > item.quantity) throw new WarrantyError("The claimed quantity exceeds the purchased quantity.", 400);
    const product = item.product_id && !Object.hasOwn(item.checkout_metadata ?? {}, "warrantyMonths")
      ? await db.products.findById(item.product_id)
      : null;
    const { expiresAt } = coverage(recordedWarrantyMonths(item, product), order.paid_at);
    const now = new Date();
    if (!expiresAt) throw new WarrantyError("This item has no recorded warranty coverage.", 409);
    if (now.getTime() >= Date.parse(expiresAt)) throw new WarrantyError("The warranty for this item has expired.", 409);
    const existing = (await db.rma.getReturnRequests({ orderId })).find(claim => claim.warranty_order_item_id === itemId && !closedStatuses.includes(claim.status));
    if (existing) return customerClaim(existing);
    const id = randomUUID();
    const claim = await db.rma.returnRequests.create({
      id, rma_number: `RMA-${id}`, order_id: order.id, customer_id: customerId, customer_email: order.customer_email,
      warranty_order_item_id: itemId, warranty_quantity: quantity, warranty_expires_at: expiresAt,
      status: "requested", reason: "warranty_claim", customer_notes: notes, requested_at: now.toISOString(),
    });
    return customerClaim(claim);
  });
}
