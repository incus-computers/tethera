import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { reconcileShipping } from "@/lib/shipping/dispatch";
import { bootstrapPostgres } from "./support/postgres";

let database: Awaited<ReturnType<typeof bootstrapPostgres>>;
const orderId = "reconciliation-order";
const insured = { insurance_status: "confirmed", insurance_confirmed: 1000, insurance_handoff: null };

beforeAll(async () => {
  database = await bootstrapPostgres();
  await database.query(`
    insert into public.orders(id, order_number, customer_name, customer_email, customer_phone,
      fulfillment_type, status, paid_at, subtotal, total)
    values ($1, $1, 'Shipping Fixture', 'fixture@example.test', '081234567890',
      'delivery', 'on_delivery', now(), 1000, 1000)
  `, [orderId]);
}, 30_000);
afterAll(async () => { await database?.close(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function shipment(id: string, options: {
  carrier?: string | null;
  parcel?: string;
  state?: string;
  snapshot?: object | null;
  request?: object;
  updatedAt?: string;
} = {}) {
  await database.transaction(async (tx) => {
    await tx.query(`
      insert into public.fulfillments(id, order_id, fulfillment_number, carrier, service_code, status, package_snapshot)
      values ($1, $2, $1, 'jne', 'reg', $3, $4)
    `, [id, orderId, options.parcel ?? "delivered", options.snapshot === undefined ? insured : options.snapshot]);
    await tx.query(`
      insert into public.shipping_operations(id, order_id, fulfillment_id, reference_id, provider_id,
        environment, request, state, shipment_status, request_key, updated_at)
      values ($1, $2, $1, 'SHIP-' || $1, case when $3::text is not null then 'provider-' || $1 end,
        'test', $4, $5, $3, $1, $6)
    `, [id, orderId, options.carrier === undefined ? "delivered" : options.carrier,
      options.request ?? { courier_insurance: 1000 }, options.state ?? "booked", options.updatedAt ?? "2026-01-01"]);
  });
}

async function candidates(limit: number) {
  return database.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return (await tx.query<{ id: string }>("select * from public.shipping_reconciliation_candidates($1)", [limit])).rows;
  });
}

describe("carrier reconciliation queue", () => {
  it("reaches an active parcel on the first one-parcel sweep despite a delivered backlog", async () => {
    await database.exec(`
      insert into public.fulfillments(id, order_id, fulfillment_number, carrier, service_code, status, package_snapshot)
      select 'archived-' || n, '${orderId}', 'archived-' || n, 'jne', 'reg', 'delivered',
        '{"insurance_status":"confirmed","insurance_confirmed":1000,"insurance_handoff":null}'::jsonb
      from generate_series(1, 500) n;
      insert into public.shipping_operations(id, order_id, fulfillment_id, reference_id, provider_id,
        environment, request, state, shipment_status, request_key, updated_at)
      select id, order_id, id, 'SHIP-' || id, 'provider-' || id, 'test', '{"courier_insurance":1000}'::jsonb,
        'booked', 'delivered', id, '2025-01-01' from public.fulfillments where id like 'archived-%';
    `);
    await shipment("active", { carrier: "picked", parcel: "shipped", updatedAt: "2026-02-01" });
    expect((await candidates(1)).map(({ id }) => id)).toEqual(["active"]);

    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://reconciliation-fixture.supabase.invalid");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture-service");
    vi.stubEnv("BITESHIP_API_KEY", "biteship_test.reconciliation-fixture");
    vi.stubEnv("BITESHIP_ENV", "test");
    vi.stubEnv("BITESHIP_BASE_URL", "https://api.biteship.com/v1");
    const carrierLookups: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/rpc/shipping_reconciliation_candidates")) {
        const { p_limit } = JSON.parse(String(init?.body));
        return Response.json(await candidates(p_limit));
      }
      if (url.origin === "https://api.biteship.com") {
        carrierLookups.push(url.pathname);
        return Response.json({
          success: true, id: "provider-active", reference_id: "SHIP-active", status: "in_transit",
          courier: { insurance: { amount: 1000, fee: 5 } },
        });
      }
      if (url.pathname.endsWith("/rpc/apply_shipping_evidence")) {
        const { p_operation_id, p_evidence } = JSON.parse(String(init?.body));
        const result = await database.query<{ result: unknown }>(
          "select public.apply_shipping_evidence($1, $2::jsonb) result", [p_operation_id, p_evidence],
        );
        return Response.json(result.rows[0].result);
      }
      if (url.pathname.endsWith("/shipping_operations") && init?.method === "PATCH") {
        const id = url.searchParams.get("id");
        const { updated_at } = JSON.parse(String(init.body));
        expect(id).toBe("eq.active");
        await database.query("update public.shipping_operations set updated_at=$1 where id='active'", [updated_at]);
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected fixture URL.");
    }));

    expect(await reconcileShipping(1)).toEqual([{ id: "active", success: true, state: "booked" }]);
    expect(carrierLookups).toEqual(["/v1/orders/provider-active"]);
    expect((await database.query("select shipment_status from public.shipping_operations where id='active'")).rows)
      .toEqual([{ shipment_status: "in_transit" }]);
  });

  it("keeps open reviews, unknown bookings and inconsistent delivery evidence eligible", async () => {
    await shipment("missing-snapshot", { snapshot: null });
    await shipment("short-coverage", { snapshot: { ...insured, insurance_confirmed: 999 } });
    await shipment("zero-coverage", { snapshot: { ...insured, insurance_confirmed: 0 }, request: { courier_insurance: 0 } });
    await shipment("insurance-hold", { snapshot: { ...insured, insurance_handoff: "pickup_review" } });
    await shipment("undelivered-parcel", { parcel: "shipped" });
    await shipment("manual-review", { state: "review" });
    await shipment("carrier-failure", { state: "review", carrier: "failed", parcel: "failed" });
    await shipment("unknown-booking", { state: "creating", carrier: null, parcel: "processing", snapshot: null });
    const ids = (await candidates(50)).map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining([
      "missing-snapshot", "short-coverage", "zero-coverage", "insurance-hold", "undelivered-parcel",
      "manual-review", "unknown-booking",
    ]));
    expect(ids).not.toContain("carrier-failure");
    expect(ids.some((id) => id.startsWith("archived-"))).toBe(false);

    await database.query("select public.apply_shipping_evidence('short-coverage', $1::jsonb)", [{
      provider_id: "provider-short-coverage", reference_id: "SHIP-short-coverage", status: "delivered", insured_value: 1000,
    }]);
    expect((await candidates(50)).map(({ id }) => id)).not.toContain("short-coverage");
  });

  it.each(["anon", "authenticated"])("keeps the candidate routine unavailable to %s", async (role) => {
    const result = await database.query<{ allowed: boolean }>(`
      select has_function_privilege($1, 'public.shipping_reconciliation_candidates(integer)', 'execute') allowed
    `, [role]);
    expect(result.rows).toEqual([{ allowed: false }]);
  });
});
