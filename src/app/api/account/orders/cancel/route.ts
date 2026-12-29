import { NextRequest, NextResponse } from "next/server";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { customerProfile } from "@/lib/auth/customer";
import { withAccess } from "@/lib/auth/routeGuard";
import { db } from "@/lib/db";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { createReturn } from "@/lib/refunds/service";
import { RefundError } from "@/lib/refunds/contracts";

export const dynamic = "force-dynamic";

const CANCELLABLE_PRE_CONFIRM_STATUSES = new Set([
  "order_received",
  "pending_payment",
  "payment_received",
]);

async function handlePOST(req: NextRequest) {
  try {
    const customer = await customerProfile(req);
    const body = await req.json();
    const orderId = typeof body?.orderId === "string" ? body.orderId.trim() : "";
    const reasonText =
      typeof body?.reason === "string" && body.reason.trim()
        ? body.reason.trim().slice(0, 500)
        : "Cancelled by customer before store confirmation.";

    if (!orderId) {
      return NextResponse.json({ success: false, error: "orderId is required." }, { status: 400 });
    }

    const order = await db.orders.findById(orderId);
    if (!order) {
      return NextResponse.json({ success: false, error: "Order not found." }, { status: 404 });
    }

    const ownsById = Boolean(order.customer_id && order.customer_id === customer.id);
    const ownsByEmail =
      Boolean(order.customer_email && customer.email) &&
      order.customer_email.trim().toLowerCase() === customer.email.trim().toLowerCase();
    if (!ownsById && !ownsByEmail) {
      return NextResponse.json({ success: false, error: "Order not found." }, { status: 404 });
    }

    const status = String(order.status || "").toLowerCase();
    if (!CANCELLABLE_PRE_CONFIRM_STATUSES.has(status)) {
      return NextResponse.json(
        {
          success: false,
          error:
            "This order has already been confirmed by our store. Please submit a Return / Refund request instead.",
        },
        { status: 409 }
      );
    }

    // Paid but not yet confirmed by admin -> open an immediate cancellation/refund request
    if (order.paid_at) {
      const rma = await createReturn(
        order.id,
        "refund_request",
        `Customer requested cancellation before store confirmation: ${reasonText}`
      );
      return NextResponse.json({
        success: true,
        mode: "cancellation_requested",
        returnRequest: rma,
        message: `Cancellation & refund request ${rma.rma_number} submitted. Our team will process your refund shortly.`,
      });
    }

    // Unpaid newly placed order -> cancel immediately and release reserved stock
    const result = await db.orders.cancelOrder(order.id, `Customer cancelled: ${reasonText}`);
    if (!result.success || !result.order) {
      return NextResponse.json(
        { success: false, error: "Could not cancel this order right now. Please contact support." },
        { status: 409 }
      );
    }

    await db.auditLogs.log({
      actor_id: customer.id,
      actor_name: customer.fullName || customer.email || "Customer",
      role: "CUSTOMER",
      action: "ORDER_CANCELLED_BY_CUSTOMER",
      entity_type: "order",
      entity_id: order.id,
      before_state: { status: order.status },
      after_state: { status: "cancelled", reason: reasonText },
      changed_fields: ["status"],
    });

    return NextResponse.json({
      success: true,
      mode: "cancelled",
      order: result.order,
      message: `Order ${order.order_number} has been cancelled.`,
    });
  } catch (error: any) {
    if (error instanceof RefundError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Failed to cancel order. Please try again." },
      { status: 500 }
    );
  }
}

export const POST = withApiProtection(withAccess(handlePOST));
