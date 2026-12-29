import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { warrantyExpiry } from "@/lib/orders/warranty";
import { bootstrapPostgres } from "./support/postgres";

let database: Awaited<ReturnType<typeof bootstrapPostgres>>;

beforeAll(async () => {
  database = await bootstrapPostgres();
}, 30_000);

afterAll(async () => database?.close());

async function addItem(orderId: string, warrantyMonths: number | undefined) {
  const itemId = randomUUID();
  const productId = randomUUID();
  await database.query(
    "insert into public.products(id,sku,name,slug,brand,retail_price,warranty_months) values($1,$1,'Fixture',$1,'Fixture',1000,24)",
    [productId],
  );
  await database.query(
    "insert into public.order_items(id,order_id,product_id,quantity,unit_price,checkout_metadata) values($1,$2,$3,2,1000,$4)",
    [itemId, orderId, productId, JSON.stringify({ warrantyMonths })],
  );
  return { orderId, itemId, productId };
}

async function purchase(ageInDays: number, warrantyMonths: number | undefined, customerId = "customer-1", status = "delivered") {
  const orderId = randomUUID();
  await database.query(
    `insert into public.orders(id,order_number,customer_id,customer_email,customer_phone,customer_name,fulfillment_type,subtotal,total,paid_at,status)
     values($1,$1,$3,'fixture@example.test','081234567890','Fixture','click_and_collect',2000,2000,now()-make_interval(days => $2),$4)`,
    [orderId, ageInDays, customerId, status],
  );
  return addItem(orderId, warrantyMonths);
}

async function submit(order: Awaited<ReturnType<typeof purchase>>, customer = "customer-1", quantity = 1) {
  const { rows } = await database.query<{ claim: { id: string; warranty_quantity: number; warranty_order_item_id: string } }>(
    "select public.submit_warranty_claim($1,$2,$3,$4,'The item stopped working') as claim",
    [customer, order.orderId, order.itemId, quantity],
  );
  return rows[0].claim;
}

it("ends coverage at the same Jakarta time on the last available calendar day", () => {
  expect(warrantyExpiry("2028-01-30T20:00:00.000Z", 1)).toBe("2028-02-28T20:00:00.000Z");
  expect(warrantyExpiry("2027-12-31T01:00:00.000Z", 2)).toBe("2028-02-29T01:00:00.000Z");
});

it("rejects expired purchases using the captured coverage and supports legacy orders", async () => {
  const expired = await purchase(45, 1);
  await expect(submit(expired)).rejects.toMatchObject({ code: "PT409", message: expect.stringContaining("expired") });
  const uncovered = await purchase(1, 0);
  await expect(submit(uncovered)).rejects.toMatchObject({ code: "PT409", message: expect.stringContaining("no recorded") });
  const legacy = await purchase(45, undefined);
  await expect(submit(legacy)).resolves.toMatchObject({ warranty_order_item_id: legacy.itemId });
});

it("checks ownership and quantity and keeps only one open claim for a purchased item", async () => {
  const order = await purchase(2, 1);
  const unfulfilled = await purchase(1, 12, "customer-1", "order_accepted");
  await expect(submit(unfulfilled)).rejects.toMatchObject({ code: "PT409", message: expect.stringContaining("fulfilled") });
  await expect(submit(order, "another-customer")).rejects.toMatchObject({ code: "PT404" });
  await expect(submit(order, "customer-1", 3)).rejects.toMatchObject({ code: "PT400" });
  await database.query("delete from public.products where id=$1", [order.productId]);

  const [first, retry] = await Promise.all([submit(order), submit(order)]);
  expect(first).toMatchObject({ warranty_quantity: 1, warranty_order_item_id: order.itemId });
  expect(first.id).toBe(retry.id);

  const { rows } = await database.query<{ request: { id: string } }>(
    "select public.create_return_request($1,'damaged','',null) as request", [order.orderId],
  );
  expect(rows[0].request.id).not.toBe(first.id);
});

it("paginates four owned items across two orders and lets each item have its own claim", async () => {
  const owner = "warranty-list-fixture";
  const first = await purchase(2, 12, owner);
  const second = await purchase(1, 24, owner);
  const lines = [first, await addItem(first.orderId, 36), second, await addItem(second.orderId, 48)];
  const cancelled = await purchase(0, 12, owner);
  await database.query("update public.orders set status='cancelled' where id=$1", [cancelled.orderId]);
  await purchase(0, 12, "different-warranty-owner");
  await database.query("insert into public.order_items(id,order_id,quantity,unit_price) values($1,$2,1,500)", [randomUUID(), first.orderId]);
  const expected = new Map<string, string>(lines.map(line => [line.itemId, line.orderId]));

  const cases = await Promise.all(lines.map(line => submit(line, owner)));
  expect(new Set(cases.map(claim => claim.id)).size).toBe(4);
  await expect(submit({ ...first, orderId: second.orderId }, owner)).rejects.toMatchObject({ code: "PT404" });
  await database.exec("set role service_role");
  try {
    for (let page = 1; page <= 4; page++) {
      const { rows: [{ result }] } = await database.query<{
        result: { total: number; items: { id: string; orderId: string; claims: { status: string }[] }[] };
      }>("select public.read_customer_warranty_items($1,$2,1) as result", [owner, page]);
      expect(result.total).toBe(4);
      expect(result.items).toHaveLength(1);
      const [item] = result.items;
      expect(item.orderId).toBe(expected.get(item.id));
      expected.delete(item.id);
      expect(item.claims).toMatchObject([{ status: "requested" }]);
    }
  } finally {
    await database.exec("reset role");
  }
  expect(expected.size).toBe(0);
  expect((await database.query("select has_function_privilege('authenticated','public.read_customer_warranty_items(text,integer,integer)','EXECUTE') as allowed")).rows)
    .toEqual([{ allowed: false }]);
});

it("accepts bench tests and decisions only for the item on a warranty claim", async () => {
  const first = await purchase(1, 12);
  const other = await addItem(first.orderId, 12);
  const { rows: [{ request }] } = await database.query<{ request: { id: string } }>(
    "select public.create_return_request($1,'damaged','',null) as request", [first.orderId],
  );
  await database.query("update public.return_requests set status='inspected' where id=$1", [request.id]);
  const actor = JSON.stringify({ id: "fixture-tech", name: "Fixture Technician", role: "SUPER_ADMIN" });
  const bench = (itemId: string, id: string) => database.query("select public.record_return_bench_test($1,$2::jsonb,$3::jsonb) as test", [
    id, JSON.stringify({ rma_id: request.id, order_item_id: itemId, reported_fault: "Intermittent signal",
      tests_performed: "Load test", observations: "Signal dropped", result: "fault_confirmed" }), actor,
  ]);
  const evidenceFromBeforeItemBinding = randomUUID();
  await bench(other.itemId, evidenceFromBeforeItemBinding);
  await database.query(`update public.return_requests set reason='warranty_claim', warranty_order_item_id=$2,
    warranty_quantity=1, warranty_expires_at=now()+interval '1 month' where id=$1`, [request.id, first.itemId]);

  const correctEvidence = randomUUID();
  const decision = (id: string) => database.query("select public.record_return_decision($1,$2::jsonb,$3::jsonb) as decision", [
    randomUUID(), JSON.stringify({ rma_id: request.id, outcome: "repair", reason: "Repair the affected item.",
      bench_test_ids: [id], expected_decision_id: null }), actor,
  ]);
  await expect(bench(other.itemId, randomUUID())).rejects.toMatchObject({ code: "PT409", message: expect.stringContaining("item named") });
  await expect(decision(evidenceFromBeforeItemBinding)).rejects.toMatchObject({ code: "PT409", message: expect.stringContaining("item named") });
  expect((await bench(first.itemId, correctEvidence)).rows).toMatchObject([{ test: { order_item_id: first.itemId } }]);
  expect((await decision(correctEvidence)).rows).toMatchObject([{ decision: { bench_test_ids: [correctEvidence] } }]);
});
