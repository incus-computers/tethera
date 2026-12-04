export const canManagePurchases = (role: unknown) => role === "SUPER_ADMIN" || role === "CATALOG_MANAGER";

export type Supplier = {
  id: string; name: string; contact: string | null; revision: number;
};

export type PurchaseOrder = {
  id: string; supplier_id: string; supplier_name: string; reference: string | null;
  ordered_units: number; received_units: number; created_at: string;
};

export type PurchaseLine = {
  id: string; order_id: string; product_id: string; variant_id: string | null; sku: string; name: string;
  quantity: number; received_quantity: number; unit_cost: number;
};

export type PurchaseReceipt = {
  id: string; order_id: string; reference: string | null; recorded_by: string; recorded_at: string;
};

export type PurchaseReceiptLine = {
  id: string; receipt_id: string; line_id: string; product_id: string; variant_id: string | null;
  quantity: number; unit_cost: number; freight_and_fees: number; recorded_at: string;
};

export type PurchaseCost = {
  sku: string; supplier: string; recorded_at: string; landed_unit_cost: number; selling_price: number | null;
};

export const MAX_PURCHASE_LINES = 50;
export const MAX_PURCHASE_QUANTITY = 10_000;
export const MAX_PURCHASE_COST = 9_999_999_999;

export function purchaseStatus(order: PurchaseOrder) {
  if (order.received_units === 0) return "Open";
  return order.received_units === order.ordered_units ? "Received" : "Partially received";
}
