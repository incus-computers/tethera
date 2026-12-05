import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { summarizeProductSales, summarizeSalesReport, type SalesReportData } from "@/lib/admin/salesReport";
import { readSalesReport } from "@/lib/admin/readSalesReport";
import { db } from "@/lib/db";
import { GET as getReport } from "@/app/api/admin/orders/sales-report/route";
import { NextRequest } from "next/server";
import { fixtureCookie, staffRequest } from "./support/session";
import { bootstrapPostgres } from "./support/postgres";

const asOf = "2026-12-04T12:00:00.000Z";
const productId = "report-cpu";

describe("staff sales accounting on PostgreSQL", () => {
  let pg: Awaited<ReturnType<typeof bootstrapPostgres>>;
  beforeAll(async () => {
    pg = await bootstrapPostgres();
    await pg.exec(`
      insert into public.products (id, sku, name, slug, brand, retail_price, cost_price)
      values ('${productId}', '${productId}', 'Report CPU', '${productId}', 'Fixture', 1000, 1);
      insert into public.orders (id, order_number, customer_name, customer_email, customer_phone,
        total, subtotal, fulfillment_type, paid_at, created_at, status)
      select 'report-' || n, 'report-' || n, 'Fixture', 'test@example.test', '08123456789',
        1000, 1000, 'click_and_collect', case
          when n = 62 then '2026-12-03 17:00:00+00'::timestamptz
          when n = 61 then '2026-11-27 16:59:59+00'::timestamptz
          when n < 61 then '2025-01-01 01:00:00+00'::timestamptz
        end,
        '2026-12-04 01:00:00+00',
        case when n = 63 then 'pending_payment' when n = 1 then 'partially_refunded' else 'finished' end
      from generate_series(1, 63) n;
      insert into public.order_items (id, order_id, product_id, quantity, unit_price,
        gross_total_snapshot, tax_amount_snapshot, unit_cost_snapshot)
      select id || '-line', id, '${productId}', 1, 1000, 1000, 100,
        case when id <> 'report-62' then 600 end
      from public.orders where id like 'report-%';
      insert into public.refunds (id, refund_number, order_id, amount, currency, status, created_at, reason)
      values ('report-refund', 'report-refund', 'report-1', 250, 'IDR', 'completed', '2026-12-02 01:00:00+00', 'Fixture'),
        ('report-pending', 'report-pending', 'report-2', 200, 'IDR', 'pending', '2026-12-02 01:00:00+00', 'Fixture'),
        ('report-future', 'report-future', 'report-3', 100, 'IDR', 'completed', '2026-12-25 01:00:00+00', 'Fixture');
    `);
  }, 30_000);
  afterAll(async () => { await pg?.close(); });

  async function report(date = asOf) {
    const { rows } = await pg.query<{ data: Omit<SalesReportData, "asOf"> }>(
      "select public.read_staff_sales_report(array[$1]::text[], $2) as data", [productId, date],
    );
    return { ...rows[0].data, asOf: date };
  }

  it("uses payment and refund dates with Jakarta boundaries and a full history", async () => {
    await pg.exec("set role service_role");
    const data = await report();
    await pg.exec("reset role");
    const summary = summarizeSalesReport(data);
    expect(summary).toMatchObject({
      weeklySales: 750, weeklyRefunds: 250, weeklyOrdersCount: 1, weeklyUnits: 1, weeklyAov: 1000,
      lifetimeSales: 61750, lifetimeOrdersCount: 62, salesGrowthPct: -25, weeklyGrossProfit: null, lifetimeGrossProfit: null,
    });
    expect(summary.dailyBreakdown.find(day => day.dateStr === "2026-12-02")).toMatchObject({ revenue: -250, profit: null, orders: 0 });
    expect(summary.dailyBreakdown.at(-1)).toMatchObject({ dateStr: "2026-12-04", revenue: 1000, profit: null, orders: 1 });
    const product = summarizeProductSales(data, productId);
    expect(product).toMatchObject({ weeklyUnits: 1, weeklyRevenue: 1000, weeklyGrossProfit: null, lifetimeUnits: 62 });
    expect(product.orders).toHaveLength(10);
    expect(product.orders[0]).toMatchObject({ order: { id: "report-62" }, profit: null });
  });

  it("shows an empty week as zero and sources profit from sold-line costs", async () => {
    const empty = summarizeSalesReport(await report("2026-12-20T04:00:00.000Z"));
    expect(empty.weeklySales).toBe(0);
    expect(empty.weeklyOrdersCount).toBe(0);
    expect(empty.dailyBreakdown.every(day => day.revenue === 0)).toBe(true);

    const data = await report("2026-11-27T16:59:59.000Z");
    expect(summarizeSalesReport(data)).toMatchObject({ weeklyGrossProfit: 300, weeklyMarginPct: 33 });
    expect(summarizeProductSales(data, productId)).toMatchObject({ weeklyGrossProfit: 300, unitCost: 600 });
  });

  it("keeps the reporting query server-only", async () => {
    const { rows } = await pg.query<{ allowed: boolean }>(
      "select has_function_privilege('anon', 'public.read_staff_sales_report(text[],timestamptz)', 'EXECUTE') as allowed",
    );
    expect(rows[0].allowed).toBe(false);
  });
});

it("uses settled demo orders and completed refunds and requires staff access to the report", async () => {
  const now = new Date();
  const baseline = summarizeSalesReport(await readSalesReport([], now));
  const { order } = await db.orders.createOrderWithItems({
    id: "demo-sales-report-fixture", order_number: "demo-sales-report-fixture", customer_name: "Fixture",
    customer_email: "test@example.test", customer_phone: "08123456789", fulfillment_type: "click_and_collect",
    paid_at: now.toISOString(), total: 1000, subtotal: 1000, status: "finished",
  }, [{ product_id: "cpu-1", quantity: 1, unit_price: 1000, unit_cost_snapshot: 600, tax_amount_snapshot: 100 }]);
  await db.rma.refunds.create({ order_id: order.id, status: "completed", currency: "IDR", amount: 250, created_at: now.toISOString() });
  const data = await readSalesReport(["cpu-1"], now);
  expect(summarizeSalesReport(data).weeklySales).toBe(baseline.weeklySales + 750);
  const line = data.recentLines.find(record => record.order.id === order.id);
  expect(line).toMatchObject({ revenue: 1000, profit: 300 });
  const url = "http://localhost/api/admin/orders/sales-report";
  expect((await getReport(new NextRequest(url))).status).toBe(401);
  const response = await getReport(staffRequest(url, { headers: { cookie: fixtureCookie("CATALOG_MANAGER") } }));
  expect(response.status).toBe(200);
  expect((await response.json()).recentLines).toEqual([]);
});
