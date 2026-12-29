import "server-only";
import { auditIdentity, type StaffAuditActor } from "@/lib/admin/audit";
import { BaseRepository, DatabaseError, db, getServerSupabase, type FulfillmentItemRow, type Order, type OrderItem } from "@/lib/db";
import { demoTransaction } from "@/lib/inventory/demoTransaction";

type SerialRow = {
  id: string;
  order_id: string;
  order_item_id: string;
  product_key: string;
  unit_position: number;
  serial_number: string;
  fulfillment_item_id: string | null;
};

const DEMO_INITIAL_SERIALS: SerialRow[] = !process.env.VITEST
  ? [
      {
        id: "ser-demo-1002-1",
        order_id: "ord-1002",
        order_item_id: "item-3",
        product_key: "gpu-1",
        unit_position: 1,
        serial_number: "SN-RTX4090-260902-01",
        fulfillment_item_id: null,
      },
      {
        id: "ser-demo-1002-2",
        order_id: "ord-1002",
        order_item_id: "item-4",
        product_key: "cpu-3",
        unit_position: 1,
        serial_number: "SN-7800X3D-260902-02",
        fulfillment_item_id: null,
      },
      {
        id: "ser-demo-1003-1",
        order_id: "ord-1003",
        order_item_id: "item-5",
        product_key: "gpu-3",
        unit_position: 1,
        serial_number: "SN-PROART4080S-001",
        fulfillment_item_id: null,
      },
      {
        id: "ser-demo-1003-2",
        order_id: "ord-1003",
        order_item_id: "item-5",
        product_key: "gpu-3",
        unit_position: 2,
        serial_number: "SN-PROART4080S-002",
        fulfillment_item_id: null,
      },
      {
        id: "ser-demo-1006-1",
        order_id: "ord-1006",
        order_item_id: "item-8",
        product_key: "cpu-2",
        unit_position: 1,
        serial_number: "SN-7950X3D-260906-A",
        fulfillment_item_id: null,
      },
    ]
  : [];

const records = new BaseRepository<SerialRow>("order_item_serials", DEMO_INITIAL_SERIALS);
const allocations = new BaseRepository<FulfillmentItemRow>("fulfillment_items");
export const readOrderLineSerials = (lineId: string) => records.findMany({ order_item_id: lineId });
export const shipmentSerialsRequired = "Record one serial number per tracked unit on the order before booking this shipment.";
export const pickupSerialsRequired = "Record every tracked unit serial number on the order before confirming pickup.";
const duplicateSerial = "A serial number is already recorded for this product on this order.";
const editConflict = "Serial numbers have changed. Reload the order before saving.";
const maxCount = "The serial count exceeds the remaining ordered quantity.";

export class OrderSerialError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

function editable(order: Order) {
  return Boolean(order.paid_at && !["collected", "finished", "cancelled", "refunded"].includes(order.status));
}

function readNumbers(value: unknown) {
  if (!Array.isArray(value) || value.length > 100) throw new OrderSerialError("Enter one serial number per unit.", 400);
  return value.map(entry => {
    const serial = typeof entry === "string" ? entry.trim() : "";
    if (!/^[\x20-\x7E]{1,128}$/.test(serial)) {
      throw new OrderSerialError("Enter one valid serial number per unit, up to 128 characters each.", 400);
    }
    return serial;
  });
}

export async function readOrderSerials(orderId: string) {
  const { order, items } = await db.orders.getOrderWithItems(orderId);
  if (!order) throw new OrderSerialError("Order not found.", 404);
  const tracked = items.filter(item => item.serial_tracking_required);
  if (!tracked.length) return { editable: false, lines: [] };
  const serials: SerialRow[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const page = await records.findMany({ order_id: order.id }, { orderBy: "unit_position", limit: pageSize, offset });
    serials.push(...page);
    if (page.length < pageSize) break;
  }
  const shipmentByAllocation = new Map<string, string>();
  if (serials.some(serial => serial.fulfillment_item_id)) {
    for (const { fulfillment, items: shipmentItems } of await db.fulfillments.getFulfillmentsByOrder(order.id)) {
      for (const item of shipmentItems) shipmentByAllocation.set(item.id, fulfillment.fulfillment_number);
    }
  }
  const productImages = new Map<string, string | null>();
  const productIds = Array.from(new Set(tracked.map(line => line.product_id).filter((pid): pid is string => Boolean(pid))));
  if (productIds.length > 0) {
    await Promise.all(productIds.map(async pid => {
      try {
        const product = await db.products.findById(pid);
        productImages.set(pid, product?.images?.[0] || null);
      } catch {
        productImages.set(pid, null);
      }
    }));
  }
  return {
    editable: editable(order),
    lines: tracked.map(line => ({
      id: line.id,
      name: line.product_title_snapshot || line.sku_snapshot || "Tracked product",
      variant: line.variant_title_snapshot,
      image: line.product_id ? (productImages.get(line.product_id) ?? null) : null,
      quantity: line.quantity,
      pending: serials.filter(row => row.order_item_id === line.id && !row.fulfillment_item_id).map(row => row.serial_number),
      assigned: serials.filter(row => row.order_item_id === line.id && row.fulfillment_item_id).map(row => ({
        number: row.serial_number, shipment: shipmentByAllocation.get(row.fulfillment_item_id!) ?? null,
      })),
    })),
  };
}

export async function saveOrderSerials(orderId: string, body: unknown, actor: StaffAuditActor) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new OrderSerialError("Supply serial numbers for an order line.", 400);
  const { lineId, numbers, expected } = body as Record<string, unknown>;
  if (typeof lineId !== "string" || !lineId || lineId.length > 200) throw new OrderSerialError("Select an order line.", 400);
  const serials = readNumbers(numbers);
  const snapshot = readNumbers(expected);
  const keys = serials.map(serial => serial.toUpperCase());
  if (new Set(keys).size !== keys.length) throw new OrderSerialError(duplicateSerial);

  const database = getServerSupabase();
  if (database) {
    const { data, error } = await database.rpc("record_order_line_serials", {
      p_order_id: orderId, p_line_id: lineId, p_serials: serials, p_expected: snapshot, p_actor: actor,
    });
    if (error?.code === "PT409" || error?.code === "PT404" || error?.code === "22023") {
      throw new OrderSerialError(error.message, error.code === "PT409" ? 409 : error.code === "PT404" ? 404 : 400);
    }
    if (error || data !== true) throw new DatabaseError("saveOrderSerials", "order_item_serials", error?.code);
    return;
  }

  await demoTransaction(async () => {
    const { order, items } = await db.orders.getOrderWithItems(orderId);
    if (!order) throw new OrderSerialError("Order not found.", 404);
    const line = items.find(item => item.id === lineId && item.serial_tracking_required);
    if (!line) throw new OrderSerialError("Tracked order line not found.", 404);
    if (!editable(order)) throw new OrderSerialError("Serial numbers can only be edited on an open, paid order.");
    const existing = await records.findMany({ order_id: order.id }, { orderBy: "unit_position" });
    const pending = existing.filter(row => row.order_item_id === line.id && !row.fulfillment_item_id);
    const current = JSON.stringify(pending.map(row => row.serial_number));
    if (JSON.stringify(snapshot) !== current) throw new OrderSerialError(editConflict);
    if (JSON.stringify(serials) === current) return;
    const assigned = existing.filter(row => row.order_item_id === line.id && row.fulfillment_item_id);
    if (serials.length + assigned.length > line.quantity) throw new OrderSerialError(maxCount);
    const scope = line.product_id ?? existing.find(row => row.order_item_id === line.id)?.product_key ?? line.sku_snapshot ?? line.id;
    if (existing.some(row => row.product_key === scope && (row.order_item_id !== line.id || row.fulfillment_item_id)
      && keys.includes(row.serial_number.toUpperCase()))) throw new OrderSerialError(duplicateSerial);
    const offset = Math.max(0, ...assigned.map(row => row.unit_position));
    for (const row of pending) await records.delete(row.id);
    for (let index = 0; index < serials.length; index++) {
      await records.create({
        order_id: order.id, order_item_id: line.id, product_key: scope,
        unit_position: offset + index + 1, serial_number: serials[index], fulfillment_item_id: null,
      });
    }
    await db.auditLogs.log({
      ...auditIdentity(actor, actor.role), action: "ORDER_SERIALS_RECORDED", entity_type: "order", entity_id: order.id,
      before_state: { serials_recorded: pending.length + assigned.length },
      after_state: { serials_recorded: serials.length + assigned.length }, changed_fields: ["serials_recorded"],
    });
  });
}

/** Called from demo shipment transactions. Connected shipments assign serials in the database trigger. */
export async function allocateDemoFulfillmentItem(allocation: Omit<FulfillmentItemRow, "id">, line: OrderItem) {
  const saved = await allocations.create(allocation);
  await assignDemoFulfillmentSerials(saved, line);
  return saved;
}

export async function assignDemoFulfillmentSerials(allocation: FulfillmentItemRow, line: OrderItem) {
  if (line.serial_tracking_required) {
    const pending = await records.findMany({ order_item_id: line.id, fulfillment_item_id: null },
      { orderBy: "unit_position", limit: allocation.quantity });
    if (pending.length !== allocation.quantity) throw new OrderSerialError(shipmentSerialsRequired);
    for (const row of pending) await records.update(row.id, { fulfillment_item_id: allocation.id });
  }
}

export async function assertDemoPickupSerials(orderId: string) {
  const { items } = await db.orders.getOrderWithItems(orderId);
  for (const item of items) {
    if (item.serial_tracking_required && await records.count({ order_item_id: item.id }) !== item.quantity) {
      throw new OrderSerialError(pickupSerialsRequired);
    }
  }
}

/**
 * Replaces an outbound serial number for an order line during an RMA unit exchange
 * so future RMAs and warranty checks match the replacement hardware.
 */
export async function replaceOrderLineSerial(params: {
  orderId: string;
  lineId: string;
  oldSerial?: string | null;
  newSerial: string;
  rmaId?: string | null;
  actor: StaffAuditActor;
}): Promise<{ oldSerial: string | null; newSerial: string; lineName: string }> {
  const cleanedNew = typeof params.newSerial === "string" ? params.newSerial.trim() : "";
  if (!/^[\x20-\x7E]{1,128}$/.test(cleanedNew)) {
    throw new OrderSerialError("Enter a valid replacement serial number (1 to 128 ASCII characters).", 400);
  }
  const cleanedOld = typeof params.oldSerial === "string" && params.oldSerial.trim() ? params.oldSerial.trim() : null;
  if (cleanedOld && cleanedOld.toUpperCase() === cleanedNew.toUpperCase()) {
    throw new OrderSerialError("Replacement serial number must differ from the original serial number.", 400);
  }

  const { order, items } = await db.orders.getOrderWithItems(params.orderId);
  if (!order) throw new OrderSerialError("Order not found.", 404);
  const line = items.find(item => item.id === params.lineId);
  if (!line) throw new OrderSerialError("Order line not found.", 404);
  const lineName = line.product_title_snapshot || line.sku_snapshot || line.product_id || "Order item";
  const scope = line.product_id ?? line.sku_snapshot ?? line.id;

  const database = getServerSupabase();
  if (database) {
    const { data: existingRows, error: readErr } = await database
      .from("order_item_serials")
      .select("*")
      .eq("order_id", order.id);
    if (readErr) throw new DatabaseError("replaceOrderLineSerial:read", "order_item_serials", readErr.code);

    const existing = (existingRows || []) as SerialRow[];
    const duplicate = existing.find(
      row =>
        row.product_key === scope &&
        row.serial_number.toUpperCase() === cleanedNew.toUpperCase() &&
        (!cleanedOld || row.serial_number.toUpperCase() !== cleanedOld.toUpperCase())
    );
    if (duplicate) throw new OrderSerialError(duplicateSerial, 409);

    const lineRows = existing.filter(row => row.order_item_id === line.id);
    const targetRow = cleanedOld
      ? lineRows.find(row => row.serial_number.toUpperCase() === cleanedOld.toUpperCase())
      : lineRows.length === 1
      ? lineRows[0]
      : undefined;

    if (cleanedOld && !targetRow) {
      throw new OrderSerialError("Original serial number was not found on this order line.", 404);
    }

    if (targetRow) {
      const { error: updErr } = await database
        .from("order_item_serials")
        .update({ serial_number: cleanedNew })
        .eq("id", targetRow.id);
      if (updErr) throw new DatabaseError("replaceOrderLineSerial:update", "order_item_serials", updErr.code);
    } else {
      const nextPos = Math.max(0, ...lineRows.map(r => r.unit_position)) + 1;
      const { error: insErr } = await database.from("order_item_serials").insert({
        order_id: order.id,
        order_item_id: line.id,
        product_key: scope,
        unit_position: nextPos,
        serial_number: cleanedNew,
        fulfillment_item_id: null,
      });
      if (insErr) throw new DatabaseError("replaceOrderLineSerial:insert", "order_item_serials", insErr.code);
    }

    await db.auditLogs.log({
      ...auditIdentity(params.actor, params.actor.role),
      action: "ORDER_SERIAL_REPLACED",
      entity_type: "order",
      entity_id: order.id,
      before_state: { order_item_id: line.id, serial_number: targetRow?.serial_number ?? cleanedOld },
      after_state: { order_item_id: line.id, serial_number: cleanedNew, rma_id: params.rmaId ?? null },
      changed_fields: ["serial_number"],
    });
    return { oldSerial: targetRow?.serial_number ?? cleanedOld, newSerial: cleanedNew, lineName };
  }

  return demoTransaction(async () => {
    const existing = await records.findMany({ order_id: order.id }, { orderBy: "unit_position" });
    const duplicate = existing.find(
      row =>
        row.product_key === scope &&
        row.serial_number.toUpperCase() === cleanedNew.toUpperCase() &&
        (!cleanedOld || row.serial_number.toUpperCase() !== cleanedOld.toUpperCase())
    );
    if (duplicate) throw new OrderSerialError(duplicateSerial, 409);

    const lineRows = existing.filter(row => row.order_item_id === line.id);
    const targetRow = cleanedOld
      ? lineRows.find(row => row.serial_number.toUpperCase() === cleanedOld.toUpperCase())
      : lineRows.length === 1
      ? lineRows[0]
      : undefined;

    if (cleanedOld && !targetRow) {
      throw new OrderSerialError("Original serial number was not found on this order line.", 404);
    }

    if (targetRow) {
      await records.update(targetRow.id, { serial_number: cleanedNew });
    } else {
      const nextPos = Math.max(0, ...lineRows.map(r => r.unit_position)) + 1;
      await records.create({
        order_id: order.id,
        order_item_id: line.id,
        product_key: scope,
        unit_position: nextPos,
        serial_number: cleanedNew,
        fulfillment_item_id: null,
      });
    }

    await db.auditLogs.log({
      ...auditIdentity(params.actor, params.actor.role),
      action: "ORDER_SERIAL_REPLACED",
      entity_type: "order",
      entity_id: order.id,
      before_state: { order_item_id: line.id, serial_number: targetRow?.serial_number ?? cleanedOld },
      after_state: { order_item_id: line.id, serial_number: cleanedNew, rma_id: params.rmaId ?? null },
      changed_fields: ["serial_number"],
    });
    return { oldSerial: targetRow?.serial_number ?? cleanedOld, newSerial: cleanedNew, lineName };
  });
}
