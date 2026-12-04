import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { POST as createProduct, PUT as updateProduct } from "@/app/api/admin/products/route";
import { GET as readSerials, PUT as writeSerials } from "@/app/api/admin/orders/[id]/serials/route";
import { GET as readOrder, PUT as changeOrder } from "@/app/api/admin/orders/[id]/route";
import { POST as dispatch } from "@/app/api/admin/courier/dispatch/route";
import { GET as readReturns } from "@/app/api/admin/rma/route";
import { POST as saveBenchTest } from "@/app/api/admin/rma/bench-tests/route";
import { POST as saveReturnDecision } from "@/app/api/admin/rma/decisions/route";
import { BaseRepository, db, type InventoryReservationRow } from "@/lib/db";
import { publicCatalogProduct } from "@/lib/api/publicCatalog";
import { shippingOperations } from "@/lib/shipping/dispatch";
import { bookParcel, quoteParcel } from "@/lib/shipping/parcels";
import { receiveReturn, returnReceipts, createReturn, transitionReturn } from "@/lib/refunds/service";
import { bootstrapPostgres } from "./support/postgres";
import { fixtureCookie, staffRequest } from "./support/session";

const origin = "http://localhost";
function staff(path: string, method = "GET", body?: object, role = "FULFILLMENT_OPERATOR") {
  return staffRequest(origin + path, { method, body: body && JSON.stringify(body), headers: { cookie: fixtureCookie(role) } });
}
const context = (id: string) => ({ params: Promise.resolve({ id }) });
const serialPath = (id: string) => `/api/admin/orders/${id}/serials`;

async function fixtureProduct() {
  const sku = randomUUID();
  const response = await createProduct(staff("/api/admin/products", "POST",
    { sku, name: "Fixture GPU", brand: "Fixture", retail_price: 1000, initial_stock: 0 }, "CATALOG_MANAGER"));
  expect(response.status).toBe(200);
  const { product } = await response.json();
  return product;
}

async function toggle(id: string, enabled: boolean) {
  const response = await updateProduct(staff("/api/admin/products", "PUT",
    { id, serial_tracking_enabled: enabled }, "CATALOG_MANAGER"));
  expect(response.status).toBe(200);
  expect((await response.json()).product.serial_tracking_enabled).toBe(enabled);
}

async function paidOrder(productId: string, fulfillment: "delivery" | "click_and_collect", quantity = 2) {
  return db.orders.createOrderWithItems({
    order_number: randomUUID(), customer_name: "Customer Fixture", customer_email: "serial-fixture@example.test",
    customer_phone: "081234567890", fulfillment_type: fulfillment, pickup_code: "1357",
    courier_info: fulfillment === "delivery" ? { provider: "biteship", courier_company: "jne", service_code: "jne-reg", service_name: "JNE REG", status: "pending" } : null,
    shipping_address: { street: "Fixture Street", subdistrict: "Fixture", city: "Jakarta", province: "DKI Jakarta", postalCode: "10730", country: "Indonesia" },
    status: fulfillment === "delivery" ? "ready_for_dispatch" : "ready_for_pickup",
    paid_at: new Date().toISOString(), subtotal: 1000 * quantity, total: 1000 * quantity,
  }, [{ product_id: productId, product_title_snapshot: "Fixture GPU", unit_price: 1000, quantity }]);
}

function save(orderId: string, lineId: string, numbers: string[], expected: string[] = [], role?: string) {
  return writeSerials(staff(serialPath(orderId), "PUT", { lineId, numbers, expected }, role), context(orderId));
}

describe("opt-in order serial tracking", () => {
  it("allows only Super Admins to revert a recorded advance and rejects repeat or stale undo requests", async () => {
    const product = await fixtureProduct();
    const { order } = await paidOrder(product.id, "click_and_collect");
    await db.orders.update(order.id, { status: "finding_stock" });
    const path = `/api/admin/orders/${order.id}`;
    const advance = { expectedStatus: "finding_stock", nextStatus: "ready_for_pickup" };
    expect((await changeOrder(staff(path, "PUT", advance), context(order.id))).status).toBe(200);
    const revert = { revert: true, expectedStatus: "ready_for_pickup" };
    expect((await changeOrder(staff(path, "PUT", revert), context(order.id))).status).toBe(403);
    const undo = await changeOrder(staff(path, "PUT", revert, "SUPER_ADMIN"), context(order.id));
    expect(undo.status).toBe(200);
    expect((await undo.json()).order.status).toBe("finding_stock");
    expect((await changeOrder(staff(path, "PUT", revert, "SUPER_ADMIN"), context(order.id))).status).toBe(409);
    expect((await changeOrder(staff(path, "PUT", { ...revert, expectedStatus: "finding_stock" }, "SUPER_ADMIN"), context(order.id))).status).toBe(409);
    const history = await db.auditLogs.findMany({ entity_type: "order", entity_id: order.id });
    expect(history.some(entry => entry.action === "ORDER_STATUS_REVERTED" && entry.after_state?.status === "finding_stock")).toBe(true);
  });
  it("shows a paid pickup code only to staff who can confirm collection", async () => {
    const product = await fixtureProduct();
    const { order } = await paidOrder(product.id, "click_and_collect");
    const path = `/api/admin/orders/${order.id}`;
    for (const role of ["SUPER_ADMIN", "FULFILLMENT_OPERATOR"]) {
      const response = await readOrder(staff(path, "GET", undefined, role), context(order.id));
      expect(response.status).toBe(200);
      expect((await response.json()).order.pickup_code).toBe("1357");
    }
    for (const role of ["SUPPORT_AGENT", "CATALOG_MANAGER"]) {
      const response = await readOrder(staff(path, "GET", undefined, role), context(order.id));
      expect(response.status).toBe(200);
      expect((await response.json()).order).not.toHaveProperty("pickup_code");
    }
    await db.orders.update(order.id, { paid_at: null });
    const unpaid = await readOrder(staff(path), context(order.id));
    expect((await unpaid.json()).order).not.toHaveProperty("pickup_code");
  });
  it("snapshots the catalog toggle and blocks dispatch until tracked units have distinct serial numbers", async () => {
    const product = await fixtureProduct();
    const original = await paidOrder(product.id, "delivery");
    expect(original.items[0].serial_tracking_required).toBe(false);
    await toggle(product.id, true);
    const tracked = await paidOrder(product.id, "delivery");
    const line = tracked.items[0];
    expect(line.serial_tracking_required).toBe(true);
    expect(publicCatalogProduct((await db.products.findById(product.id))!)).not.toHaveProperty("serial_tracking_enabled");
    await toggle(product.id, false);
    expect((await paidOrder(product.id, "delivery")).items[0].serial_tracking_required).toBe(false);
    expect((await db.orders.getOrderWithItems(tracked.order.id)).items[0].serial_tracking_required).toBe(true);

    const book = (orderId: string) => dispatch(staff("/api/admin/courier/dispatch", "POST", {
      orderId, courierProvider: "jne", serviceCode: "jne-reg", packingConfirmed: true,
    }));
    expect((await book(original.order.id)).status).toBe(200);
    const pending = await book(tracked.order.id);
    expect(pending.status).toBe(409);
    expect((await pending.json()).error).toMatch(/record one serial/i);
    expect(await db.fulfillments.getFulfillmentsByOrder(tracked.order.id)).toEqual([]);
    expect(await shippingOperations.findMany({ order_id: tracked.order.id })).toEqual([]);
    expect((await save(tracked.order.id, line.id, ["SN-001"], [], "SUPPORT_AGENT")).status).toBe(403);
    expect((await save(tracked.order.id, line.id, ["SN-001", "sn-001"])).status).toBe(409);
    expect((await save(tracked.order.id, line.id, ["  SN-001  ", "SN-002"])).status).toBe(200);
    const response = await book(tracked.order.id);
    expect(response.status).toBe(200);
    const { lines } = await (await readSerials(staff(serialPath(tracked.order.id)), context(tracked.order.id))).json();
    expect(lines[0]).toMatchObject({ pending: [], assigned: [{ number: "SN-001" }, { number: "SN-002" }] });
    expect(lines[0].assigned.every((entry: { shipment: string }) => entry.shipment.startsWith("FUL-"))).toBe(true);
    expect(JSON.stringify(await shippingOperations.findMany({ order_id: tracked.order.id }))).not.toContain("SN-001");
    expect((await save(tracked.order.id, line.id, ["SN-003"])).status).toBe(409);
  });

  it("assigns only the serials for each partial shipment and keeps assigned serials read-only", async () => {
    const product = await fixtureProduct();
    await toggle(product.id, true);
    const { order, items: [line] } = await paidOrder(product.id, "delivery");
    await new BaseRepository<InventoryReservationRow>("inventory_reservations").create({
      order_id: order.id, product_id: product.id, store_id: "00000000-0000-0000-0000-000000000001",
      quantity: 2, status: "settled", expires_at: new Date().toISOString(),
    });
    const legacyRequest = {
      orderId: order.id, carrier: "jne", serviceCode: "jne-reg", packingConfirmed: true,
      parcel: { weight_grams: 600, dimensions_cm: { length: 30, width: 20, height: 15 }, handling: "fragile" },
      items: [{ orderItemId: line.id, quantity: 1 }],
    };
    const quote = await quoteParcel(legacyRequest);
    const parcel = () => bookParcel({ ...legacyRequest, expectedCarrierCost: quote.rate.price }, randomUUID(), "staff");
    expect((await save(order.id, line.id, ["PARTIAL-01"])).status).toBe(200);
    await expect(parcel()).resolves.toMatchObject({ operation: { state: "booked" } });
    await expect(parcel()).rejects.toThrow(/record one serial/i);
    expect((await save(order.id, line.id, ["PARTIAL-02"], ["PARTIAL-01"])).status).toBe(409);
    expect((await save(order.id, line.id, ["partial-01"])).status).toBe(409);
    expect((await save(order.id, line.id, ["PARTIAL-02"])).status).toBe(200);
    await expect(parcel()).resolves.toMatchObject({ operation: { state: "booked" } });
    const response = await readSerials(staff(serialPath(order.id), "GET", undefined, "SUPPORT_AGENT"), context(order.id));
    const { lines } = await response.json();
    expect(lines[0].assigned.map((entry: { number: string }) => entry.number)).toEqual(["PARTIAL-01", "PARTIAL-02"]);
    expect(new Set(lines[0].assigned.map((entry: { shipment: string }) => entry.shipment)).size).toBe(2);
  });

  it("requires all serials for pickup and makes the record read-only after handoff", async () => {
    const product = await fixtureProduct();
    await toggle(product.id, true);
    const { order, items: [line] } = await paidOrder(product.id, "click_and_collect");
    const pickup = () => changeOrder(staff(`/api/admin/orders/${order.id}`, "PUT", {
      expectedStatus: "ready_for_pickup", nextStatus: "collected", pickupCode: "1357",
    }), context(order.id));
    expect((await pickup()).status).toBe(409);
    expect((await save(order.id, line.id, ["PICKUP-01"])).status).toBe(200);
    expect((await pickup()).status).toBe(409);
    expect((await save(order.id, line.id, ["PICKUP-01", "PICKUP-02"], ["PICKUP-01"])).status).toBe(200);
    expect((await pickup()).status).toBe(200);
    expect((await save(order.id, line.id, ["DIFFERENT"], ["PICKUP-01", "PICKUP-02"])).status).toBe(409);
    const result = await readSerials(staff(serialPath(order.id)), context(order.id));
    expect(await result.json()).toMatchObject({ editable: false, lines: [{ pending: ["PICKUP-01", "PICKUP-02"] }] });
    expect((await readSerials(staff(serialPath(order.id), "GET", undefined, "buyer@example.test"), context(order.id))).status).toBe(401);
  });

  it("rejects missing, unshipped, mismatched and already returned serials and keeps stock separate", async () => {
    const product = await fixtureProduct();
    await toggle(product.id, true);
    const { order, items: [line] } = await paidOrder(product.id, "delivery");
    await new BaseRepository<InventoryReservationRow>("inventory_reservations").create({
      order_id: order.id, product_id: product.id, store_id: "00000000-0000-0000-0000-000000000001", quantity: 2, status: "settled",
    });
    const rma = await createReturn(order.id, "Tracked return", undefined, [], "staff");
    for (const status of ["approved", "item_received", "inspected"] as const) await transitionReturn(rma.id, status, undefined, "staff");
    const receipt = (serialNumbers?: string[], key = randomUUID()) => receiveReturn({
      rmaId: rma.id, requestKey: key, items: [{ orderItemId: line.id, quantity: 1, serialNumbers }],
    }, "staff");
    const stock = async () => (await db.inventory.getByProductAndStore(product.id))!.stock_on_hand;
    expect((await save(order.id, line.id, ["RETURN-001", "RETURN-002"])).status).toBe(200);
    await expect(receipt()).rejects.toMatchObject({ status: 400 });
    const booking = await dispatch(staff("/api/admin/courier/dispatch", "POST", {
      orderId: order.id, courierProvider: "jne", serviceCode: "jne-reg", packingConfirmed: true,
    }));
    expect(booking.status).toBe(200);
    await expect(receipt(["RETURN-001"])).rejects.toThrow(/shipped or collected/);
    const shipped = await dispatch(staff("/api/admin/courier/dispatch", "POST", { orderId: order.id, action: "simulate_arrival" }));
    expect(shipped.status).toBe(200);
    await expect(receipt(["OTHER-001"])).rejects.toThrow(/shipped or collected/);
    expect(await returnReceipts.findMany({ order_id: order.id })).toEqual([]);
    expect(await stock()).toBe(0);
    const key = randomUUID();
    expect(await receipt(["RETURN-001"], key)).toMatchObject({ verifiedSerialCount: 1, replayed: false });
    expect(await receipt([" return-001 "], key)).toMatchObject({ verifiedSerialCount: 1, replayed: true });
    await expect(receipt(["RETURN-001"])).rejects.toThrow(/already been recorded/);
    expect(await stock()).toBe(0);
    expect(await returnReceipts.findMany({ order_id: order.id })).toHaveLength(1);
  });

  it("records repeatable bench-test evidence for received hardware with an independent staff permission", async () => {
    const product = await fixtureProduct();
    const { order, items: [line] } = await paidOrder(product.id, "click_and_collect");
    const { items: [otherLine] } = await paidOrder(product.id, "click_and_collect");
    const rma = await createReturn(order.id, "Intermittent video output");
    const endpoint = "/api/admin/rma/bench-tests";
    const body = { rmaId: rma.id, orderItemId: line.id, reportedFault: "Video drops under load",
      testsPerformed: "HDMI verification and three load tests", observations: "Fault reproduced on the third run", result: "fault_confirmed" };
    const save = (details = body, key = randomUUID(), role = "FULFILLMENT_OPERATOR") =>
      saveBenchTest(staffRequest(origin + endpoint, { method: "POST",
        headers: { cookie: fixtureCookie(role), "Idempotency-Key": key }, body: JSON.stringify(details) }));
    expect((await save()).status).toBe(409);
    for (const status of ["approved", "item_received"] as const) await transitionReturn(rma.id, status, undefined, "staff");
    expect((await save(body, randomUUID(), "SUPPORT_AGENT")).status).toBe(403);
    expect((await save({ ...body, observations: " " })).status).toBe(400);
    expect((await save({ ...body, result: "refund" })).status).toBe(400);
    expect((await save({ ...body, orderItemId: otherLine.id })).status).toBe(404);
    const key = randomUUID();
    const response = await save(body, key);
    expect(response.status).toBe(200);
    const { benchTest } = await response.json();
    expect(benchTest).toMatchObject({ id: key, order_id: order.id, order_item_id: line.id, result: "fault_confirmed",
      recorded_by_name: expect.any(String), recorded_at: expect.any(String) });
    expect((await (await save(body, key)).json()).benchTest).toEqual(benchTest);
    expect((await save({ ...body, result: "inconclusive" }, key)).status).toBe(409);
    const retest = await save({ ...body, result: "inconclusive" });
    expect(retest.status).toBe(200);
    const history = await readReturns(staff(`/api/admin/rma?orderId=${order.id}`));
    expect((await history.json()).benchTests).toHaveLength(2);
    const audit = await db.auditLogs.findMany({ entity_id: rma.id, action: "RMA_BENCH_TEST_RECORDED" });
    expect(audit).toHaveLength(2);
    expect(audit[0].after_state).toMatchObject({ bench_test_id: key, order_item_id: line.id, bench_result: body.result });
    expect(JSON.stringify(audit)).not.toContain(body.observations);
    expect((await db.rma.returnRequests.findById(rma.id))?.status).toBe("item_received");
    expect(await returnReceipts.findMany({ order_id: order.id })).toEqual([]);
    expect(await db.rma.refunds.findMany({ order_id: order.id })).toEqual([]);
    await transitionReturn(rma.id, "inspected", undefined, "staff");
    await transitionReturn(rma.id, "completed", undefined, "staff");
    expect((await save()).status).toBe(409);
    expect((await save(body, key)).status).toBe(200);
  });

  it("links return decisions to their case evidence and keeps a single current revision", async () => {
    const product = await fixtureProduct();
    async function createCase() {
      const { order, items: [line] } = await paidOrder(product.id, "click_and_collect");
      const rma = await createReturn(order.id, "Intermittent video output");
      for (const status of ["approved", "item_received"] as const) await transitionReturn(rma.id, status, undefined, "staff");
      const response = await saveBenchTest(staffRequest(origin + "/api/admin/rma/bench-tests", {
        method: "POST", headers: { cookie: fixtureCookie("FULFILLMENT_OPERATOR"), "Idempotency-Key": randomUUID() },
        body: JSON.stringify({ rmaId: rma.id, orderItemId: line.id, reportedFault: "Black screen", testsPerformed: "Display test",
          observations: "Lost signal under load", result: "fault_confirmed" }),
      }));
      expect(response.status).toBe(200);
      return { order, rma, test: (await response.json()).benchTest };
    }
    const first = await createCase();
    const second = await createCase();
    const body = { rmaId: first.rma.id, outcome: "repair", reason: "Repair the confirmed video output fault.", benchTestIds: [first.test.id],
      expectedDecisionId: null as string | null };
    const save = (data = body, key = randomUUID(), role = "SUPER_ADMIN") => saveReturnDecision(staffRequest(origin + "/api/admin/rma/decisions", {
      method: "POST", headers: { cookie: fixtureCookie(role), "Idempotency-Key": key }, body: JSON.stringify(data),
    }));
    expect((await save()).status).toBe(409);
    await transitionReturn(first.rma.id, "inspected", undefined, "staff");
    expect((await save(body, randomUUID(), "FULFILLMENT_OPERATOR")).status).toBe(403);
    expect((await save({ ...body, benchTestIds: [] })).status).toBe(400);
    expect((await save({ ...body, benchTestIds: [second.test.id] })).status).toBe(409);
    const firstKey = randomUUID();
    const response = await save(body, firstKey);
    expect(response.status).toBe(200);
    const { decision } = await response.json();
    expect(decision).toMatchObject({ id: firstKey, order_id: first.order.id, outcome: "repair", revision: 1, bench_test_ids: [first.test.id] });
    expect((await (await save(body, firstKey)).json()).decision).toEqual(decision);
    expect((await save({ ...body, outcome: "replacement" }, firstKey)).status).toBe(409);
    const revision = { ...body, outcome: "refund", expectedDecisionId: firstKey };
    const competing = await Promise.all([save(revision), save({ ...revision, outcome: "rejection" })]);
    expect(competing.map(result => result.status).sort()).toEqual([200, 409]);
    const read = await readReturns(staff(`/api/admin/rma?orderId=${first.order.id}`));
    const records = (await read.json()).decisions;
    expect(records).toHaveLength(2);
    expect(records.find((record: { revision: number }) => record.revision === 2).supersedes_id).toBe(firstKey);
    expect(await db.rma.refunds.findMany({ order_id: first.order.id })).toEqual([]);
    expect(await returnReceipts.findMany({ order_id: first.order.id })).toEqual([]);
    await transitionReturn(first.rma.id, "completed", undefined, "staff");
    expect((await save(revision)).status).toBe(409);
    expect((await save(body, firstKey)).status).toBe(200);
  });

  it("enforces serial capture, allocations, pickup and private grants in PostgreSQL", async () => {
    const pg = await bootstrapPostgres();
    try {
      const actor = { id: "serial-fixture", name: "Fixture Staff", role: "SUPER_ADMIN", requestId: randomUUID() };
      const command = async (patch: object) => pg.query(
        "select public.run_staff_audit_command('write_staff_catalog',$1::jsonb,$2::jsonb)",
        [JSON.stringify({ p_entity: "product", p_operation: "update", p_id: "serial-gpu", p_patch: patch }), JSON.stringify(actor)],
      );
      await pg.exec(`
        insert into public.products(id,sku,name,brand,slug,retail_price)
        values ('serial-gpu','SER-GPU','Fixture GPU','Fixture','serial-gpu',1000);
        insert into public.orders(id,order_number,customer_name,customer_email,customer_phone,fulfillment_type,subtotal,total,status,paid_at)
        values ('serial-delivery','SER-DEL','Fixture','serial@example.test','0811111111','delivery',2000,2000,'ready_for_dispatch',now()),
               ('serial-pickup','SER-PIC','Fixture','serial@example.test','0811111111','click_and_collect',1000,1000,'ready_for_pickup',now());
        insert into public.order_items(id,order_id,product_id,quantity,unit_price,serial_tracking_required)
        values ('before-toggle','serial-delivery','serial-gpu',1,1000,true);
      `);
      await command({ serial_tracking_enabled: true });
      await pg.exec(`
        insert into public.order_items(id,order_id,product_id,quantity,unit_price)
        values ('tracked-line','serial-delivery','serial-gpu',2,1000),
               ('pickup-line','serial-pickup','serial-gpu',1,1000);
        insert into public.fulfillments(id,order_id,fulfillment_number,carrier,service_code)
        values ('serial-fulfillment','serial-delivery','SER-PARCEL','jne','reg');
      `);
      await command({ serial_tracking_enabled: false });
      await pg.exec("update public.order_items set serial_tracking_required=false where id='tracked-line'");
      expect((await pg.query("select id,serial_tracking_required from public.order_items where id in ('before-toggle','tracked-line') order by id")).rows)
        .toEqual([{ id: "before-toggle", serial_tracking_required: false }, { id: "tracked-line", serial_tracking_required: true }]);
      const allocation = (id: string, qty: number) => pg.query(
        "insert into public.fulfillment_items(id,fulfillment_id,order_item_id,quantity) values($1,'serial-fulfillment','tracked-line',$2)", [id, qty]);
      await expect(allocation("missing-serials", 2)).rejects.toMatchObject({ code: "PT409" });
      expect((await pg.query("select * from public.fulfillment_items where id='missing-serials'")).rows).toEqual([]);
      const record = (orderId: string, lineId: string, values: string[], before: string[] = []) =>
        pg.query("select public.record_order_line_serials($1,$2,$3::jsonb,$4::jsonb,$5::jsonb)",
          [orderId, lineId, JSON.stringify(values), JSON.stringify(before), JSON.stringify(actor)]);
      await record("serial-delivery", "tracked-line", ["PG-001"]);
      await expect(allocation("too-large", 2)).rejects.toMatchObject({ code: "PT409" });
      await allocation("first-unit", 1);
      await expect(record("serial-delivery", "tracked-line", ["pg-001"])).rejects.toMatchObject({ code: "PT409" });
      await record("serial-delivery", "tracked-line", ["PG-002"]);
      await allocation("second-unit", 1);
      const identifiers = await pg.query("select serial_number,fulfillment_item_id from public.order_item_serials order by unit_position");
      expect(identifiers.rows).toEqual([{ serial_number: "PG-001", fulfillment_item_id: "first-unit" },
        { serial_number: "PG-002", fulfillment_item_id: "second-unit" }]);
      await pg.exec(`
        insert into public.return_requests(id,rma_number,order_id,customer_email,status,reason)
        values ('serial-rma','SER-RMA','serial-delivery','serial@example.test','inspected','Fixture');
        insert into public.inventory_reservations(order_id,product_id,quantity,status)
        values ('serial-delivery','serial-gpu',3,'settled');
        insert into public.store_inventory(product_id,store_id,stock_on_hand)
        values ('serial-gpu','00000000-0000-0000-0000-000000000001',0);
      `);
      const returnItem = (serial_numbers?: string[]) => ({ order_item_id: "tracked-line", quantity: 1, serial_numbers });
      const receive = async (items: object[], key = randomUUID()) => {
        const { rows } = await pg.query<{ result: any }>("select public.run_staff_audit_command('receive_return_items',$1::jsonb,$2::jsonb) result", [
          JSON.stringify({ p_key: key, p_fingerprint: "a".repeat(64), p_input: { rma_id: "serial-rma", items } }),
          JSON.stringify(actor),
        ]);
        return rows[0].result;
      };
      await expect(receive([returnItem(["PG-001"])])).rejects.toMatchObject({ code: "PT409" });
      await pg.exec("update public.fulfillments set status='shipped' where id='serial-fulfillment'");
      await expect(receive([returnItem()])).rejects.toMatchObject({ code: "22023" });
      await expect(receive([{ order_item_id: "before-toggle", quantity: 1 },
        returnItem(["OTHER"])])).rejects.toMatchObject({ code: "PT409" });
      const stock = () => pg.query("select stock_on_hand from public.store_inventory where product_id='serial-gpu'");
      expect((await stock()).rows).toEqual([{ stock_on_hand: 0 }]);
      expect((await pg.query("select id from public.return_receipts where order_id='serial-delivery'")).rows).toEqual([]);
      const returnKey = randomUUID();
      expect(await receive([returnItem(["pg-001"])], returnKey)).toMatchObject({ verifiedSerialCount: 1, replayed: false });
      expect(await receive([returnItem(["pg-001"])], returnKey)).toMatchObject({ verifiedSerialCount: 1, replayed: true });
      await expect(receive([returnItem(["PG-001"])])).rejects.toThrow(/already been recorded/);
      expect((await stock()).rows).toEqual([{ stock_on_hand: 0 }]);
      const benchKey = randomUUID();
      const bench = { rma_id: "serial-rma", order_item_id: "tracked-line", reported_fault: "Display drops",
        tests_performed: "External display under load", observations: "Dropped signal after eight minutes", result: "fault_confirmed" };
      const recordBench = async (details: object, key = benchKey, role = "FULFILLMENT_OPERATOR") =>
        pg.query("select public.record_return_bench_test($1,$2::jsonb,$3::jsonb) as test",
          [key, JSON.stringify(details), JSON.stringify({ ...actor, role })]);
      await expect(recordBench(bench, benchKey, "SUPPORT_AGENT")).rejects.toMatchObject({ code: "42501" });
      await expect(recordBench({ ...bench, order_item_id: "pickup-line" })).rejects.toMatchObject({ code: "PT404" });
      await expect(recordBench({ ...bench, observations: 15 })).rejects.toMatchObject({ code: "22023" });
      const savedBench = await recordBench(bench);
      expect(savedBench.rows).toMatchObject([{ test: { id: benchKey, result: "fault_confirmed", recorded_by: actor.id } }]);
      expect((await recordBench(bench)).rows).toEqual(savedBench.rows);
      await expect(recordBench({ ...bench, result: "inconclusive" })).rejects.toMatchObject({ code: "PT409" });
      const benchEvents = await pg.query("select after_state from public.admin_audit_logs where entity_id='serial-rma' and action='RMA_BENCH_TEST_RECORDED'");
      expect(benchEvents.rows).toEqual([{ after_state: { bench_test_id: benchKey, order_item_id: "tracked-line", bench_result: "fault_confirmed" } }]);
      const decisionKey = randomUUID();
      const decision = { rma_id: "serial-rma", outcome: "replacement", reason: "Bench test reproduced the failure",
        bench_test_ids: [benchKey], expected_decision_id: null as string | null };
      const recordDecision = (details = decision, key = decisionKey, role = "SUPER_ADMIN") =>
        pg.query("select public.record_return_decision($1,$2::jsonb,$3::jsonb) as decision",
          [key, JSON.stringify(details), JSON.stringify({ ...actor, role })]);
      await expect(recordDecision(decision, decisionKey, "FULFILLMENT_OPERATOR")).rejects.toMatchObject({ code: "42501" });
      await expect(recordDecision({ ...decision, bench_test_ids: [randomUUID()] })).rejects.toMatchObject({ code: "PT409" });
      const savedDecision = await recordDecision();
      expect(savedDecision.rows).toMatchObject([{ decision: { id: decisionKey, revision: 1, bench_test_ids: [benchKey] } }]);
      expect((await recordDecision()).rows).toEqual(savedDecision.rows);
      await expect(recordDecision(decision, randomUUID())).rejects.toMatchObject({ code: "PT409" });
      expect((await recordDecision({ ...decision, expected_decision_id: decisionKey, outcome: "refund" }, randomUUID())).rows)
        .toMatchObject([{ decision: { outcome: "refund", revision: 2, supersedes_id: decisionKey } }]);
      const decisionAudit = await pg.query("select after_state from public.admin_audit_logs where entity_id='serial-rma' and action='RMA_DECISION_RECORDED'");
      expect(decisionAudit.rows).toHaveLength(2);
      expect(JSON.stringify(decisionAudit.rows)).not.toContain(decision.reason);
      expect((await pg.query("select id from public.refunds where order_id='serial-delivery'")).rows).toEqual([]);
      expect((await stock()).rows).toEqual([{ stock_on_hand: 0 }]);
      const collect = () => pg.exec("update public.orders set status='collected' where id='serial-pickup'");
      await expect(collect()).rejects.toMatchObject({ code: "PT409" });
      await record("serial-pickup", "pickup-line", ["PG-PICKUP"]);
      await collect();
      const checks = await pg.query("select public.application_schema_health() ready, has_table_privilege('authenticated','public.order_item_serials','SELECT') shopper, has_table_privilege('service_role','public.order_item_serials','INSERT') direct_write");
      expect(checks.rows).toEqual([{ ready: true, shopper: false, direct_write: false }]);
      await pg.exec("alter table public.fulfillment_items disable trigger assign_order_serials");
      expect((await pg.query("select public.application_schema_health() as ready")).rows).toEqual([{ ready: false }]);
    } finally { await pg.close(); }
  }, 20_000);
});
