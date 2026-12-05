import "server-only";
import { BaseRepository, DatabaseError, db, getServerSupabase, type OrderItem } from "@/lib/db";
import { orderExportDateTime } from "@/lib/orders/exportDates";
import { addSalesBucket, emptySalesBucket, reportDays, type ReportLine, type SalesBucket, type SalesReportData } from "./salesReport";

const items = new BaseRepository<OrderItem>("order_items");

export async function readSalesReport(productIds: string[], now = new Date()): Promise<SalesReportData> {
  const asOf = now.toISOString();
  const client = getServerSupabase();
  if (client) {
    const { data, error } = await client.rpc("read_staff_sales_report", { p_product_ids: productIds, p_as_of: asOf });
    if (error || !Array.isArray(data?.buckets) || !Array.isArray(data?.recentLines)) {
      throw new DatabaseError("readSalesReport", "orders", error?.code);
    }
    return { ...data, asOf };
  }

  const [orders, allItems, refunds] = await Promise.all([
    db.orders.findMany(), items.findMany(), db.rma.refunds.findMany({ status: "completed", currency: "IDR" }),
  ]);
  const firstDay = reportDays(now)[0];
  const dayFor = (date: string) => {
    const day = orderExportDateTime(date).slice(0, 10);
    return day < firstDay ? "" : day;
  };
  const bucketMap = new Map<string, SalesBucket>();
  const record = (row: SalesBucket) => {
    const key = JSON.stringify([row.day, row.productId]);
    const group = bucketMap.get(key) ?? emptySalesBucket(row.day, row.productId);
    bucketMap.set(key, addSalesBucket(group, row));
  };
  const orderItems = new Map<string, OrderItem[]>();
  for (const item of allItems) {
    if (!item.product_id && !item.variant_id && !Object.hasOwn(item.checkout_metadata ?? {}, "warrantyMonths")) continue;
    const group = orderItems.get(item.order_id) ?? [];
    group.push(item);
    orderItems.set(item.order_id, group);
  }
  const settled = orders.filter(order => order.paid_at && Date.parse(order.paid_at) <= now.getTime())
    .sort((a, b) => Date.parse(b.paid_at!) - Date.parse(a.paid_at!) || a.id.localeCompare(b.id));
  const paidIds = new Set(settled.map(order => order.id));
  const selected = new Set(productIds);
  const recentCounts = new Map<string, number>();
  const recentLines: ReportLine[] = [];
  for (const order of settled) {
    const day = dayFor(order.paid_at!);
    const shop = { ...emptySalesBucket(day), paid: Number(order.total), orders: 1 };
    let subtotal = 0;
    for (const item of orderItems.get(order.id) ?? []) {
      const gross = Number(item.unit_price) * item.quantity;
      subtotal += gross;
      const revenue = item.gross_total_snapshot != null ? Number(item.gross_total_snapshot)
        : Number(order.discount_amount ?? 0) === 0 ? gross : null;
      const net = revenue == null || item.tax_amount_snapshot == null ? null : revenue - Number(item.tax_amount_snapshot);
      const cost = item.unit_cost_snapshot == null ? null : Number(item.unit_cost_snapshot) * item.quantity;
      const line = {
        ...emptySalesBucket(day, item.product_id ?? null), units: item.quantity, merchandise: revenue ?? 0,
        netMerchandise: net ?? 0, cost: cost ?? 0, missingMerchandise: revenue == null, missingProfit: net == null || cost == null,
      };
      addSalesBucket(shop, line);
      if (!item.product_id || !selected.has(item.product_id)) continue;
      record(line);
      const count = recentCounts.get(item.product_id) ?? 0;
      if (count >= 10) continue;
      recentCounts.set(item.product_id, count + 1);
      recentLines.push({
        productId: item.product_id, item: { id: item.id, quantity: item.quantity, unit_price: Number(item.unit_price) },
        order: { id: order.id, order_number: order.order_number, paid_at: order.paid_at!, customer_name: order.customer_name, status: order.status },
        revenue, profit: net != null && cost != null ? net - cost : null,
      });
    }
    shop.missingProfit ||= Number(order.subtotal) !== subtotal;
    record(shop);
  }
  for (const refund of refunds) {
    if (!paidIds.has(refund.order_id) || !refund.created_at || !(Date.parse(refund.created_at) <= now.getTime())) continue;
    record({ ...emptySalesBucket(dayFor(refund.created_at)), refunded: Number(refund.amount) });
  }
  return { asOf, buckets: Array.from(bucketMap.values()), recentLines };
}
