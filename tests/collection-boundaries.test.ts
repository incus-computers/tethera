import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { readOrderPage, readCustomerPage, readAdminProductPage } from "@/lib/db/collectionQueries";
import { GET as catalogGET } from "@/app/api/products/route";
import { GET as ordersGET } from "@/app/api/admin/orders/route";
import { GET as accountGET } from "@/app/api/account/orders/route";
import { GET as trackingGET } from "@/app/api/orders/track/route";
import { generateGuestTrackingToken } from "@/lib/utils/orderTracking";
import { BaseRepository, type OrderItem } from "@/lib/db";
import { fixtureCookie } from "./support/session";

beforeEach(() => { process.env.APP_ENV = "demo"; });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
describe("bounded collection HTTP and transport contract", () => {
  it.each(["limit=101", "limit=0", "page=-1", "page=1.5", "page=10001", "minPrice=garbage", "maxPrice=-1", "sort=unexpected"])("rejects invalid catalog parameters: %s", async query => {
    expect((await catalogGET(new NextRequest(`http://localhost:3000/api/products?${query}`))).status).toBe(400);
  });
  it("returns correct page metadata in demo mode without any connected request", async () => {
    const first = await (await catalogGET(new NextRequest("http://localhost:3000/api/products?limit=3&page=1&sort=price-asc"))).json();
    const second = await (await catalogGET(new NextRequest("http://localhost:3000/api/products?limit=3&page=2&sort=price-asc"))).json();
    expect(first.products).toHaveLength(3); expect(second.products).toHaveLength(3);
    expect(first.pagination.total).toBe(second.pagination.total);
    expect(new Set([...first.products,...second.products].map(p => p.id)).size).toBe(6);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps admin permissions and verified account ownership ahead of paging", async () => {
    expect((await ordersGET(new NextRequest("http://localhost:3000/api/admin/orders?limit=1"))).status).toBe(401);
    const result = await accountGET(new NextRequest("http://localhost:3000/api/account/orders?customerId=cust-002&email=budi.builder@techcorp.id&limit=1", { headers: { cookie: fixtureCookie("alex.gamer@example.com") } }));
    expect(result.status).toBe(200);
    const data = await result.json();
    expect(data.orders.every((o: any) => o.customer_id !== "cust-002")).toBe(true);
    expect(data.pagination.limit).toBe(1);
  });
  it("returns shopper delivery details without courier payloads or internal item metadata", async () => {
    const owner = "cust-001";
    const orderNumber = "ORD-PUBLIC-PROJECTION";
    const { order, items } = await db.orders.createOrderWithItems({
      order_number: orderNumber, customer_id: owner, customer_name: "Fixture Buyer", customer_email: "alex.gamer@example.com",
      customer_phone: "081234567890", fulfillment_type: "delivery", status: "on_delivery", subtotal: 1000, total: 1000,
      shipping_address: { street: "Public street", subdistrict: "Fixture", city: "Jakarta", province: "DKI Jakarta", postalCode: "10730", country: "Indonesia", route_internal: "private" } as any,
      courier_info: { provider: "biteship", service_name: "Regular", tracking_id: "TRACK-001", quote_origin: { warehouse: "private" },
        status_history: [{ status: "in_transit", updated_at: "2026-11-19T10:00:00Z", note: "private courier note", raw: { supplier: "private" } }] } as any,
      notes: "private internal order note",
    }, [{ product_id: "cpu-1", quantity: 1, unit_price: 1000, product_title_snapshot: "Recorded CPU", checkout_metadata: { private: "private internal line detail" }, unit_cost_snapshot: 800 }]);
    try {
      const response = await accountGET(new NextRequest("http://localhost:3000/api/account/orders?search=" + orderNumber, {
        headers: { cookie: fixtureCookie("alex.gamer@example.com") },
      }));
      expect(response.status).toBe(200);
      const summary = (await response.json()).orders[0];
      expect(summary).toMatchObject({ order_number: orderNumber, shipping_address: { street: "Public street" },
        courier_info: { service_name: "Regular", tracking_id: "TRACK-001" }, items: [{ product_title_snapshot: "Recorded CPU" }] });
      expect(summary.shipping_address).not.toHaveProperty("route_internal");
      expect(summary.courier_info).not.toHaveProperty("quote_origin");
      expect(summary.items[0]).not.toHaveProperty("checkout_metadata");
      expect(summary.items[0]).not.toHaveProperty("unit_cost_snapshot");
      expect(summary).not.toHaveProperty("notes");

      const token = generateGuestTrackingToken(orderNumber, order.customer_email);
      const tracking = await trackingGET(new NextRequest("http://localhost:3000/api/orders/track?token=" + encodeURIComponent(token)));
      expect(tracking.status).toBe(200);
      expect((await tracking.json()).order.courierInfo.statusHistory).toEqual([{ status: "in_transit", updated_at: "2026-11-19T10:00:00Z" }]);
    } finally {
      for (const item of items) await new BaseRepository<OrderItem>("order_items").delete(item.id);
      await db.orders.delete(order.id);
    }
  });
  it("uses one RPC per connected page and never fetches a whole table or enriches per item", async () => {
    vi.stubEnv("APP_ENV", "staging"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://paging-fixture.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-paging-key-not-a-real-secret");
    const responses: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any, init?: RequestInit) => {
      expect(String(input)).toContain("/rpc/read_collection_page");
      responses.push(JSON.parse(String(init!.body)));
      return new Response(JSON.stringify({ rows: [], pagination: { page: 2, limit: 10, total: 30, totalPages: 3 },
        facets: { brands: [], categories: [], priceRange: {min:0,max:0}, inStockCount:0,totalMatching:30 } }), { headers: { "Content-Type": "application/json" } });
    }));
    const scan = vi.spyOn(db.products, "findMany"); const enrichment = vi.spyOn(db.orders, "getOrderWithItems");
    await db.products.getFacetedCatalog({ search: "late match", page: 2, limit: 10 });
    await readOrderPage({ search: "owned" }, 2, 10, "verified-owner");
    await readAdminProductPage({}, 2, 10); await readCustomerPage({}, 2, 10);
    expect(fetch).toHaveBeenCalledTimes(4); expect(scan).not.toHaveBeenCalled(); expect(enrichment).not.toHaveBeenCalled();
    expect(responses.map(r => r.p_kind)).toEqual(["catalog","orders","products","customers"]);
    expect(responses[1]).toMatchObject({ p_owner: "verified-owner", p_page: 2, p_limit: 10 });
  });
  it("returns a safe failure when the connected RPC is unavailable, with no dummy fallback", async () => {
    vi.stubEnv("APP_ENV", "staging"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://paging-fixture.example.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-paging-key-not-a-real-secret");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "42883", message: "private SQL detail" }), { status: 404, headers: { "Content-Type": "application/json" } })));
    const response = await catalogGET(new NextRequest("http://localhost:3000/api/products"));
    expect(response.status).toBe(503); expect(await response.text()).not.toContain("private SQL detail");
  });
});
