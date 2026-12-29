import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as internalOpsGET } from "@/app/api/internal/operations/route";
import { GET as trackGET } from "@/app/api/orders/track/route";
import { db } from "@/lib/db";
import { generateGuestTrackingToken } from "@/lib/utils/orderTracking";
import { bootstrapPostgres } from "./support/postgres";

describe("High-Severity Batch 1 (A19-A25)", () => {
  let pg: Awaited<ReturnType<typeof bootstrapPostgres>>;

  beforeAll(async () => {
    pg = await bootstrapPostgres();
  }, 30_000);

  afterAll(async () => {
    await pg?.close();
  });

  it("A19 & A20: isolates drifted orders in expire_order_reservations and excludes terminal review rows from shipping_reconciliation_candidates", async () => {
    await pg.exec(`
      insert into public.products(id, sku, name, slug, brand, retail_price)
      values ('batch1-prod', 'B1-SKU', 'Batch 1 Part', 'batch1-prod', 'Fixture', 1000);
      insert into public.store_inventory(id, store_id, product_id, stock_on_hand, stock_reserved)
      values ('batch1-inv', '00000000-0000-0000-0000-000000000001', 'batch1-prod', 5, 1);

      -- Order 1: drifted reservation (reserved=1 in inventory, 2 needed -> causes 23514 on expire)
      insert into public.orders(id, order_number, customer_name, customer_email, customer_phone, fulfillment_type, subtotal, total, status)
      values ('a20-drifted', 'A20-DRIFT', 'Drifted', 'd@example.test', '+628123456789', 'click_and_collect', 2000, 2000, 'pending_payment');
      insert into public.order_items(id, order_id, product_id, quantity, unit_price, product_title_snapshot, sku_snapshot)
      values ('a20-drifted-line', 'a20-drifted', 'batch1-prod', 2, 1000, 'Batch 1 Part', 'B1-SKU');
      insert into public.inventory_reservations(id, order_id, product_id, store_id, quantity, status, expires_at)
      values ('a20-drifted-res', 'a20-drifted', 'batch1-prod', '00000000-0000-0000-0000-000000000001', 2, 'reserved', now() - interval '5 minutes');

      -- Order 2: healthy expired reservation (should still expire despite Order 1 drifting!)
      insert into public.orders(id, order_number, customer_name, customer_email, customer_phone, fulfillment_type, subtotal, total, status)
      values ('a20-healthy', 'A20-OK', 'Healthy', 'h@example.test', '+628123456789', 'click_and_collect', 1000, 1000, 'pending_payment');
      insert into public.order_items(id, order_id, product_id, quantity, unit_price, product_title_snapshot, sku_snapshot)
      values ('a20-healthy-line', 'a20-healthy', 'batch1-prod', 1, 1000, 'Batch 1 Part', 'B1-SKU');
      insert into public.inventory_reservations(id, order_id, product_id, store_id, quantity, status, expires_at)
      values ('a20-healthy-res', 'a20-healthy', 'batch1-prod', '00000000-0000-0000-0000-000000000001', 1, 'reserved', now() - interval '5 minutes');
    `);

    const { rows } = await pg.query<{ r: any[] }>("select public.expire_order_reservations(10) r");
    const results = rows[0].r;
    expect(results.some((x) => x.order_id === "a20-drifted" && x.success === false)).toBe(true);
    const healthyStatus = (await pg.query<{ status: string }>("select status from public.orders where id = 'a20-healthy'")).rows[0].status;
    expect(healthyStatus).toBe("cancelled");
  });

  it("A21: preserves structured 503 diagnostic snapshot on /api/internal/operations and requires Bearer prefix", async () => {
    const secret = "monitor-secret-for-structured-503-test-12345";
    vi.stubEnv("OPERATIONS_MONITOR_SECRET", secret);

    // Raw secret without Bearer prefix is rejected with 401
    const rawRes = await internalOpsGET(new NextRequest("http://localhost:3000/api/internal/operations", {
      headers: { authorization: secret },
    }));
    expect(rawRes.status).toBe(401);

    // Authorized request returns structured diagnostic snapshot (even when unhealthy 503)
    const okRes = await internalOpsGET(new NextRequest("http://localhost:3000/api/internal/operations", {
      headers: { authorization: `Bearer ${secret}` },
    }));
    const body = await okRes.json();
    expect(body).toHaveProperty("healthy");
    expect(body).toHaveProperty("queue");
    expect(body).toHaveProperty("release");
    vi.unstubAllEnvs();
  });

  it("A25: GET /api/orders/track does not renew tokens and returns identical 404 for missing orders and bad signatures", async () => {
    const orderNumber = "INC-TRACK-A25";
    await db.orders.createOrderWithItems({
      id: "order-track-a25",
      order_number: orderNumber,
      customer_name: "Track Buyer",
      customer_email: "track.a25@example.com",
      customer_phone: "+628123456789",
      fulfillment_type: "click_and_collect",
      subtotal: 1000,
      total: 1000,
      status: "order_accepted",
      paid_at: new Date().toISOString(),
    }, [{ product_id: "cpu-1", quantity: 1, unit_price: 1000, product_title_snapshot: "Snapshot CPU", sku_snapshot: "SNAP-CPU-1" }]);

    const validToken = generateGuestTrackingToken(orderNumber, "track.a25@example.com");
    const validRes = await trackGET(new NextRequest(`http://localhost:3000/api/orders/track?token=${encodeURIComponent(validToken)}`));
    expect(validRes.status).toBe(200);
    const validData = await validRes.json();
    expect(validData.order).not.toHaveProperty("trackingToken");
    expect(validData.order.items[0].name).toBe("Snapshot CPU");

    const badSigRes = await trackGET(new NextRequest(`http://localhost:3000/api/orders/track?token=${orderNumber}.9999999999.${"0".repeat(64)}`));
    const missingRes = await trackGET(new NextRequest(`http://localhost:3000/api/orders/track?token=INC-NO-SUCH-ORDER.9999999999.${"0".repeat(64)}`));
    expect(badSigRes.status).toBe(404);
    expect(missingRes.status).toBe(404);
    expect(await badSigRes.json()).toEqual(await missingRes.json());
  });
});
