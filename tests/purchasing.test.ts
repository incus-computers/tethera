import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/admin/purchasing/route";
import { db } from "@/lib/db";
import { fixtureCookie, staffRequest } from "./support/session";
import { bootstrapPostgres } from "./support/postgres";

const url = "http://localhost:3000/api/admin/purchasing";

describe("staff purchasing in the dummy store", () => {
  it("records a supplier, partial deliveries and current margin inputs without adding stock", async () => {
    const product = await db.products.findById("cpu-1");
    expect(product).toBeTruthy();
    const sku = product!.sku;
    const stockBefore = await db.inventory.getByProductAndStore(product!.id);
    const request = (body: object, key = randomUUID(), role = "CATALOG_MANAGER") => POST(staffRequest(url, {
      method: "POST", headers: { cookie: fixtureCookie(role), "Idempotency-Key": key }, body: JSON.stringify(body),
    }));
    const read = (query: string, role = "CATALOG_MANAGER") => GET(staffRequest(`${url}?${query}`, { headers: { cookie: fixtureCookie(role) } }));
    const save = async (body: object, key = randomUUID()) => {
      const response = await request(body, key);
      const result = await response.json();
      expect(response.status, JSON.stringify(result)).toBe(200);
      return result.id as string;
    };

    const supplier = { action: "create_supplier", name: `Fixture supplier ${randomUUID()}`, contact: "fixture@example.test" };
    expect((await request(supplier, randomUUID(), "SUPPORT_AGENT")).status).toBe(403);
    expect((await read(`productId=${product!.id}`, "FULFILLMENT_OPERATOR")).status).toBe(403);
    expect((await read("kind=suppliers", "buyer@example.test")).status).toBe(401);
    expect((await GET(staffRequest(`${url}?kind=suppliers`))).status).toBe(401);
    const supplierId = await save(supplier);
    const order = { action: "create_order", supplierId, reference: "DIST-100", items: [{ sku: sku.toLowerCase(), quantity: 10, unitCost: 1000 }] };
    expect((await request({ ...order, items: [...order.items, { sku: "MISSING-PURCHASE-SKU", quantity: 1, unitCost: 1 }] })).status).toBe(400);
    const orderId = await save(order);
    const edit = { ...supplier, action: "update_supplier", supplierId, expectedRevision: 1, name: "Updated fixture supplier" };
    expect(await save(edit)).toBe(supplierId);
    expect((await request(edit)).status).toBe(409);

    const getOrder = async () => (await read(`orderId=${orderId}`)).json();
    const { lines: [line] } = await getOrder();
    const partial = { action: "receive", orderId, reference: "FIRST-BOX", items: [{ lineId: line.id, quantity: 6, unitCost: 1100, freightAndFees: 600 }] };
    expect((await request({ ...partial, items: [...partial.items, { lineId: randomUUID(), quantity: 1 }] })).status).toBe(400);
    expect(await getOrder()).toMatchObject({ order: { received_units: 0 }, receipts: [] });
    const receiptKey = randomUUID();
    expect(await save(partial, receiptKey)).toBe(orderId);
    expect(await save(partial, receiptKey)).toBe(orderId);
    expect((await request({ ...partial, reference: "DIFFERENT" }, receiptKey)).status).toBe(409);
    expect(await getOrder()).toMatchObject({ order: { received_units: 6, ordered_units: 10, supplier_name: supplier.name },
      receipts: [{ id: receiptKey, items: [{ quantity: 6, unit_cost: 1100, freight_and_fees: 600 }] }] });
    expect(await (await read(`productId=${product!.id}`)).json()).toMatchObject({ costs: [{ sku, landed_unit_cost: 1200 }] });

    const remainder = { ...partial, reference: "FINAL-BOX", items: [{ lineId: line.id, quantity: 4 }] };
    const responses = await Promise.all([request(remainder), request(remainder)]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    expect(await getOrder()).toMatchObject({ order: { received_units: 10 }, lines: [{ received_quantity: 10 }] });
    expect(await db.inventory.getByProductAndStore(product!.id)).toEqual(stockBefore);
    const audit = await db.auditLogs.findMany({ entity_type: "purchasing", entity_id: orderId });
    expect(audit.map(event => event.action)).toEqual(["PURCHASE_ORDER_CREATED", "PURCHASE_RECEIPT_RECORDED", "PURCHASE_RECEIPT_RECORDED"]);
  });
});

describe("supplier purchases in PostgreSQL", () => {
  it("uses the exact variant SKU, bounds receipts, preserves stock, and keeps costs private", async () => {
    const pg = await bootstrapPostgres();
    try {
      await pg.exec(`
        insert into public.products(id,sku,name,slug,brand,retail_price,is_active) values ('purchase-gpu','PO-GPU','GPU','purchase-gpu','Fixture',2000,true);
        insert into public.product_variants(id,product_id,sku,name,attribute_type,attribute_value,price,sale_price,stock_quantity,is_active)
          values ('purchase-gpu-oc','purchase-gpu','PO-GPU-OC','OC','model','OC',2200,2000,7,true);
      `);
      const actor = { id: "purchase-fixture", name: "Purchasing Staff", role: "CATALOG_MANAGER" };
      const command = (input: object, key = randomUUID(), role = actor.role) => pg.query<{ id: string }>(
        "select public.apply_supplier_purchase($1,$2::jsonb,$3::jsonb) id", [key, JSON.stringify(input), JSON.stringify({ ...actor, role })],
      );
      const supplier = { action: "create_supplier", name: "Hardware Distributor", contact: "private-purchase-fixture@example.test" };
      await expect(command(supplier, randomUUID(), "FULFILLMENT_OPERATOR")).rejects.toMatchObject({ code: "42501" });
      const [{ id: supplierId }] = (await command(supplier)).rows;
      await command({ ...supplier, action: "update_supplier", supplierId, expectedRevision: 1, contact: "Updated private contact" });
      const order = { action: "create_order", supplierId, items: [{ sku: "po-gpu-oc", quantity: 10, unitCost: 1000 }] };
      await expect(command({ ...order, items: [{ ...order.items[0], sku: "PO-GPU" }] })).rejects.toMatchObject({ code: "22023" });
      const [{ id: orderId }] = (await command(order)).rows;
      const purchaseLine = (await pg.query<{ id: string }>("select id from public.supplier_purchase_lines where order_id=$1", [orderId])).rows[0];
      const receipt = { action: "receive", orderId, items: [{ lineId: purchaseLine.id, quantity: 6, freightAndFees: 600 }] };
      await expect(command({ ...receipt, items: [...receipt.items, { lineId: randomUUID(), quantity: 1 }] })).rejects.toMatchObject({ code: "22023" });
      expect((await pg.query("select received_units from public.supplier_purchase_orders where id=$1", [orderId])).rows).toEqual([{ received_units: 0 }]);
      const key = randomUUID();
      expect((await command(receipt, key)).rows).toEqual([{ id: orderId }]);
      expect((await command(receipt, key)).rows).toEqual([{ id: orderId }]);
      await expect(command(receipt)).rejects.toMatchObject({ code: "PT409" });
      const costs = await pg.query("select sku,landed_unit_cost,selling_price from public.read_latest_purchase_costs('purchase-gpu')");
      expect(costs.rows).toEqual([{ sku: "PO-GPU-OC", landed_unit_cost: "1100.00", selling_price: "2000.00" }]);
      expect((await pg.query("select stock_quantity from public.product_variants where id='purchase-gpu-oc'")).rows).toEqual([{ stock_quantity: 7 }]);
      const security = await pg.query(`select public.application_schema_health() ready,
        has_table_privilege('authenticated','public.supplier_purchase_receipt_lines','SELECT') shopper,
        has_table_privilege('service_role','public.supplier_purchase_receipt_lines','INSERT') direct_write`);
      expect(security.rows).toEqual([{ ready: true, shopper: false, direct_write: false }]);
      const audit = await pg.query("select action,after_state from public.admin_audit_logs where entity_id=$1 and entity_type='purchasing'", [orderId]);
      expect(audit.rows).toEqual(expect.arrayContaining([{ action: "PURCHASE_RECEIPT_RECORDED", after_state: { order_id: orderId, receipt_id: key, received_units: 6 } }]));
      expect(audit.rows).toHaveLength(2);
    } finally { await pg.close(); }
  }, 30_000);
});
