import "server-only";
import { db, getServerSupabase, type Order } from "@/lib/db";
import { databaseError } from "@/lib/db/errors";
import { encodeCsvRow } from "@/lib/csv/spreadsheetCsv";
import { COMPLETED_ORDER_STATUSES } from "@/lib/utils/orderWorkflow";
import { orderExportDateTime } from "./exportDates";

const columns = ["id", "order_number", "created_at", "customer_name", "status", "fulfillment_type", "payment_method",
  "paid_at", "subtotal", "assembly_fee", "shipping_fee", "discount_amount", "tax_amount", "total"] as const;
export type OrderExportRow = Pick<Order, (typeof columns)[number]>;
const batchSize = 500;

export const orderHistoryCsvHeader = encodeCsvRow([
  "Order number", "Order placed (WIB)", "Customer name", "Order status", "Fulfillment", "Payment method", "Paid at (WIB)",
  "Subtotal (IDR)", "Assembly fee (IDR)", "Shipping fee (IDR)", "Discount (IDR)", "Tax (IDR)", "Total (IDR)",
]) + "\r\n";

export function orderHistoryCsvRows(rows: OrderExportRow[]) {
  return rows.map(order => encodeCsvRow([
    order.order_number, order.created_at ? orderExportDateTime(order.created_at) : "", order.customer_name,
    order.status, order.fulfillment_type, order.payment_method, order.paid_at ? orderExportDateTime(order.paid_at) : "",
    order.subtotal, order.assembly_fee, order.shipping_fee, order.discount_amount ?? 0, order.tax_amount, order.total,
  ]) + "\r\n").join("");
}

export async function* readOrderExportBatches(startAt: string, endBefore: string, completed: boolean): AsyncGenerator<OrderExportRow[]> {
  if (startAt >= endBefore) return;
  const client = getServerSupabase();
  if (!client) {
    const start = Date.parse(startAt);
    const end = Date.parse(endBefore);
    const completedStatuses: readonly string[] = COMPLETED_ORDER_STATUSES;
    const matches = (await db.orders.findMany()).filter(order => {
      const date = Date.parse(order.created_at ?? "");
      return date >= start && date < end && (!completed || completedStatuses.includes(order.status));
    }).sort((a, b) => Date.parse(b.created_at!) - Date.parse(a.created_at!) || a.id.localeCompare(b.id));
    for (let offset = 0; offset < matches.length; offset += batchSize) yield matches.slice(offset, offset + batchSize);
    return;
  }

  function page() {
    const query = client!.from("orders").select(columns.join(","))
      .gte("created_at", startAt).lt("created_at", endBefore)
      .order("created_at", { ascending: false }).order("id", { ascending: true });
    return completed ? query.in("status", COMPLETED_ORDER_STATUSES) : query;
  }

  async function read(query: ReturnType<typeof page>) {
    const { data, error } = await query;
    if (error) databaseError("orderHistoryExport", "orders", error);
    return (data ?? []) as unknown as OrderExportRow[];
  }

  let rows = await read(page().limit(batchSize));
  while (rows.length > 0) {
    yield rows;
    const cursor = rows[rows.length - 1];
    // Drain orders at the same timestamp before advancing to earlier dates.
    const sameTimestamp = await read(page().eq("created_at", cursor.created_at!).gt("id", cursor.id).limit(batchSize));
    rows = sameTimestamp.length === batchSize ? sameTimestamp : [
      ...sameTimestamp, ...await read(page().lt("created_at", cursor.created_at!).limit(batchSize - sameTimestamp.length)),
    ];
  }
}
