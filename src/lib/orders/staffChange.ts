import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { AuthError } from "@/lib/auth/errors";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { limitAuth } from "@/lib/auth/session";
import { BaseRepository, DatabaseError, db, getServerSupabase, type Order } from "@/lib/db";
import { demoTransaction } from "@/lib/inventory/demoTransaction";
import { auditIdentity, staffAuditActor, staffRpcCall, type StaffAuditActor } from "@/lib/admin/audit";
import { safeFailure } from "@/lib/operations/telemetry";
import { paymentAttempts } from "@/lib/payment/attempts";
import type { RefundOperation } from "@/lib/refunds/contracts";
import { shippingOperations } from "@/lib/shipping/dispatch";
import { canCancelAwaitingPayment, getStaffOrderStep } from "@/lib/utils/orderWorkflow";
import { assertDemoPickupSerials, OrderSerialError, pickupSerialsRequired } from "./serials";

type StaffChange = { nextStatus?: string; expectedStatus?: string; notes?: string | null; pickupCode?: string; revert?: true };

const refunds = new BaseRepository<RefundOperation>("refund_operations");

export function staffOrderView<T extends { pickup_code?: unknown; pickup_ready_event_id?: unknown }>(order: T) {
  const { pickup_code: _pickupCode, pickup_ready_event_id: _pickupReadyEvent, ...view } = order;
  return view;
}

function readChange(body: Record<string, unknown>): StaffChange {
  const { nextStatus, expectedStatus, notes, pickupCode, revert, orderId: _orderId, ...other } = body;
  if (Object.keys(other).length) throw new AuthError("Use the fulfillment workflow to update courier and other order details.", 400);
  if (revert !== undefined) {
    if (revert !== true || typeof expectedStatus !== "string" || !/^[a-z_]{1,64}$/.test(expectedStatus) ||
      nextStatus !== undefined || notes !== undefined || pickupCode !== undefined) throw new AuthError("Supply the current status to revert the last advance.", 400);
    return { revert: true, expectedStatus };
  }
  if (notes !== undefined && notes !== null && (typeof notes !== "string" || notes.length > 10000)) {
    throw new AuthError("Internal notes must be text of up to 10,000 characters.", 400);
  }
  if (nextStatus === undefined) {
    if (notes === undefined || expectedStatus !== undefined || pickupCode !== undefined) throw new AuthError("Supply internal notes or a fulfillment action.", 400);
    return { notes };
  }
  if (typeof nextStatus !== "string" || !/^[a-z_]{1,64}$/.test(nextStatus) ||
      typeof expectedStatus !== "string" || !/^[a-z_]{1,64}$/.test(expectedStatus)) {
    throw new AuthError("Supply the current order status and the requested action.", 400);
  }
  if (nextStatus === "collected") {
    if (typeof pickupCode !== "string" || !/^\d{4}$/.test(pickupCode)) throw new AuthError("Enter the customer's four-digit pickup code.", 400);
    if (notes !== undefined) throw new AuthError("Save internal notes separately.", 400);
    return { nextStatus, expectedStatus, pickupCode };
  }
  if (pickupCode !== undefined || (nextStatus !== "cancelled" && notes !== undefined)) {
    throw new AuthError("Supply the fields needed for this fulfillment action.", 400);
  }
  return { nextStatus, expectedStatus, notes };
}

async function applyDemoChange(orderId: string, change: StaffChange, actor: StaffAuditActor) {
  return demoTransaction(async () => {
    const order = await db.orders.findById(orderId);
    if (!order) throw new AuthError("Order not found.", 404);
    let { nextStatus } = change;
    const { expectedStatus, notes, pickupCode } = change;
    if (change.revert) {
      if (actor.role !== "SUPER_ADMIN") throw new AuthError("Only Super Admins can revert workflow advances.", 403);
      if (order.status !== expectedStatus) throw new AuthError("The order has changed. Refresh it before continuing.", 409);
      if (!["finding_stock", "testing_bench", "ready_for_pickup", "ready_for_dispatch"].includes(order.status)) {
        throw new AuthError("This order has no reversible fulfillment advance.", 409);
      }
      const history = await db.auditLogs.findMany({ entity_type: "order", entity_id: orderId }, { orderBy: "created_at", orderDirection: "desc" });
      const latest = history.find(entry => ["ORDER_STATUS_CHANGED", "ORDER_STATUS_REVERTED", "ORDER_PICKUP_CONFIRMED"].includes(entry.action));
      const previous = latest?.before_state?.status;
      if (latest?.action !== "ORDER_STATUS_CHANGED" || latest.after_state?.status !== order.status || typeof previous !== "string" ||
        getStaffOrderStep({ ...order, status: previous })?.nextStatus !== order.status) {
        throw new AuthError("There is no recorded workflow advance to revert for this status.", 409);
      }
      nextStatus = previous;
    }
    let action = "ORDER_UPDATED";
    let updated: Order | null;
    if (!nextStatus) {
      if ((order.notes ?? null) === notes) return staffOrderView(order);
      updated = await db.orders.update(orderId, { notes, updated_at: new Date().toISOString() });
    } else {
      if (order.status !== expectedStatus) throw new AuthError("The order has changed. Refresh it before continuing.", 409);
      const payment = await paymentAttempts.findOne({ order_id: orderId });
      if (nextStatus === "cancelled") {
        if (!canCancelAwaitingPayment(order)) throw new AuthError("Only unpaid orders awaiting payment can be cancelled here.", 409);
        if (payment && payment.state !== "cancelled") throw new AuthError("Midtrans has an active payment attempt. Wait for payment reconciliation.", 409);
        const result = await db.orders.cancelOrder(orderId, notes || "Cancelled by staff.");
        if (!result.success || !result.order) throw new AuthError("Cancellation requires an active, consistent inventory reservation.", 409);
        updated = result.order;
      } else {
        if (!order.paid_at || (payment && payment.state !== "settled")) throw new AuthError("Verified payment is required before fulfillment.", 409);
        const [refundOperations, returnRequests] = await Promise.all([
          refunds.findMany({ order_id: orderId }),
          db.rma.getReturnRequests({ orderId }),
        ]);
        if (refundOperations.some(row => row.state !== "completed") ||
            returnRequests.some(row => !["rejected", "completed"].includes(row.status))) {
          throw new AuthError("Resolve the outstanding refund or return before changing fulfillment.", 409);
        }
        if (await shippingOperations.findOne({ order_id: orderId }) || await db.fulfillments.findOne({ order_id: orderId })) {
          throw new AuthError("Use the shipment workflow for this order.", 409);
        }
        const step = getStaffOrderStep(order);
        if (!change.revert && (!step || step.nextStatus !== nextStatus)) {
          throw new AuthError("This status change is unavailable. Use the next fulfillment action or the payment, refund, or shipment workflow.", 409);
        }
        if (nextStatus === "collected") {
          await assertDemoPickupSerials(orderId);
          if (!/^\d{4}$/.test(order.pickup_code || "")) throw new AuthError("This order has no valid pickup code. Contact a manager.", 409);
          await limitAuth("staff-pickup", orderId, 5);
          if (order.pickup_code !== pickupCode) throw new AuthError("The pickup code does not match this order.", 403);
        }
        updated = await db.orders.update(orderId, { status: nextStatus as Order["status"], updated_at: new Date().toISOString() });
      }
      action = change.revert ? "ORDER_STATUS_REVERTED" : nextStatus === "collected" ? "ORDER_PICKUP_CONFIRMED" : "ORDER_STATUS_CHANGED";
    }
    if (!updated) throw new DatabaseError("staffOrderChange", "orders");
    await db.auditLogs.log({
      ...auditIdentity(actor, actor.role), action,
      entity_type: "order", entity_id: orderId,
      before_state: { status: order.status },
      after_state: { status: updated.status, notes_changed: order.notes !== updated.notes },
    });
    return staffOrderView(updated);
  });
}

export async function handleStaffOrderChange(req: NextRequest, pathOrderId?: string) {
  try {
    const perm = await requireAdminPermission(req, "orders:write");
    if (!perm.authorized || !perm.user) {
      return NextResponse.json({ success: false, error: perm.error }, { status: perm.status || 401 });
    }
    const body: unknown = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AuthError("Supply a valid order update.", 400);
    const input = body as Record<string, unknown>;
    const orderId = pathOrderId ?? input.orderId;
    if (typeof orderId !== "string" || !orderId || orderId.length > 200 ||
        (input.orderId !== undefined && input.orderId !== orderId)) throw new AuthError("Supply a valid order ID.", 400);
    const change = readChange(input);
    if (change.revert && perm.user.role !== "SUPER_ADMIN") throw new AuthError("Only Super Admins can revert workflow advances.", 403);
    const actor = staffAuditActor(req, perm.user);
    const client = getServerSupabase();
    const response = (order: ReturnType<typeof staffOrderView<Order>>) => NextResponse.json({
      success: true,
      message: change.nextStatus === "collected" ? "Pickup confirmed." : change.nextStatus === "cancelled" ? "Order cancelled." : "Order updated.",
      order,
    });
    if (!client) {
      return response(await applyDemoChange(orderId, change, actor));
    }
    const { data, error } = await client.rpc(...staffRpcCall("apply_staff_order_change", { p_order_id: orderId, p_change: change }, actor));
    if (error?.code === "PT409" && error.message === pickupSerialsRequired) throw new OrderSerialError(pickupSerialsRequired);
    if (error?.code === "PT404" || error?.code === "PT409" || error?.code === "22023") {
      throw new AuthError(error.message, error.code === "PT404" ? 404 : error.code === "PT409" ? 409 : 400);
    }
    if (data?.success === false && (data.status === 403 || data.status === 429)) throw new AuthError(data.error, data.status);
    if (error || data?.success !== true || !data.order?.id) throw new DatabaseError("staffOrderChange", "orders", error?.code);
    return response(staffOrderView(data.order as Order));
  } catch (error) {
    if (error instanceof OrderSerialError) {
      return NextResponse.json({ success: false, error: error.message, code: "SERIALS_REQUIRED" }, { status: error.status });
    }
    if (error instanceof AuthError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json({ success: false, error: "Service temporarily unavailable. Please retry." }, { status: 503 });
  }
}
