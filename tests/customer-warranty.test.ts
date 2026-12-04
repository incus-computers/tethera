import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { warrantyExpiry } from "@/lib/orders/warranty";
import { bootstrapPostgres } from "./support/postgres";

let database: Awaited<ReturnType<typeof bootstrapPostgres>>;

beforeAll(async () => {
  database = await bootstrapPostgres();
  await database.exec(await readFile("supabase/migrations/20261203090000_customer_warranty_claims.sql", "utf8"));
}, 30_000);

afterAll(async () => database?.close());

async function purchase(ageInDays: number, warrantyMonths: number | undefined) {
  const orderId = randomUUID();
  const itemId = randomUUID();
  const productId = randomUUID();
  await database.query(
    "insert into public.products(id,sku,name,slug,brand,retail_price,warranty_months) values($1,$1,'Fixture',$1,'Fixture',1000,24)",
    [productId],
  );
  await database.query(
    `insert into public.orders(id,order_number,customer_id,customer_email,customer_phone,customer_name,fulfillment_type,subtotal,total,paid_at)
     values($1,$1,'customer-1','fixture@example.test','081234567890','Fixture','click_and_collect',2000,2000,now()-make_interval(days => $2))`,
    [orderId, ageInDays],
  );
  await database.query(
    "insert into public.order_items(id,order_id,product_id,quantity,unit_price,checkout_metadata) values($1,$2,$3,2,1000,$4)",
    [itemId, orderId, productId, JSON.stringify({ warrantyMonths })],
  );
  return { orderId, itemId, productId };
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
