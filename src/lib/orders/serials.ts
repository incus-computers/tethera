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

const records = new BaseRepository<SerialRow>("order_item_serials");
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
  return {
    editable: editable(order),
    lines: tracked.map(line => ({
      id: line.id,
      name: line.product_title_snapshot || line.sku_snapshot || "Tracked product",
      variant: line.variant_title_snapshot,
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
