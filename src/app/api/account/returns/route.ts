import { NextRequest, NextResponse } from "next/server";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { customerProfile } from "@/lib/auth/customer";
import { AuthError } from "@/lib/auth/errors";
import { withAccess } from "@/lib/auth/routeGuard";
import { db } from "@/lib/db";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { listClaimMessagesByRma, resolveReturnDeadline } from "@/lib/refunds/claimChat";
import { expireOverdueReturns } from "@/lib/refunds/service";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  try {
    const customer = await customerProfile(req);
    const customerOrders = await db.orders.findMany({ customer_id: customer.id }, { limit: 500 });
    const orderById = new Map(customerOrders.map((o) => [o.id, o]));

    if (customerOrders.length === 0) {
      return NextResponse.json({
        success: true,
        activeCount: 0,
        totalCount: 0,
        returns: [],
      });
    }

    const rmaLists = await Promise.all(
      customerOrders.map((order) => db.rma.getReturnRequests({ orderId: order.id }))
    );
    const allRmas = await expireOverdueReturns(rmaLists.flat());

    const enriched = await Promise.all(
      allRmas.map(async (r: any) => {
        const order = orderById.get(r.order_id);
        const messages = await listClaimMessagesByRma(r.id);
        const latestMessage = messages.length > 0 ? messages[messages.length - 1] : null;
        return {
          id: r.id,
          rma_number: r.rma_number,
          order_id: r.order_id,
          order_number: order?.order_number || r.order_id,
          order_status: order?.status || null,
          order_total: Number(order?.total || 0),
          status: r.status,
          reason: r.reason,
          customer_notes: r.customer_notes || null,
          staff_response: r.admin_notes || null,
          requested_at: r.requested_at,
          resolved_at: r.resolved_at || null,
          resolution_type: r.resolution_type || null,
          resolution_outcome: r.resolution_outcome || null,
          return_handoff_method: r.return_handoff_method || null,
          return_courier: r.return_courier || null,
          return_tracking_number: r.return_tracking_number || null,
          return_deadline_at: resolveReturnDeadline(r),
          message_count: messages.length,
          latest_message: latestMessage
            ? {
                sender_role: latestMessage.sender_role,
                sender_name: latestMessage.sender_name,
                message: latestMessage.message,
                created_at: latestMessage.created_at,
              }
            : null,
        };
      })
    );

    const isActive = (status: string) => status !== "completed" && status !== "rejected";
    enriched.sort((a, b) => {
      const activeDiff = Number(isActive(b.status)) - Number(isActive(a.status));
      if (activeDiff !== 0) return activeDiff;
      return Date.parse(b.requested_at || "") - Date.parse(a.requested_at || "");
    });

    return NextResponse.json({
      success: true,
      activeCount: enriched.filter((r) => isActive(r.status)).length,
      totalCount: enriched.length,
      returns: enriched,
    });
  } catch (error: any) {
    if (error instanceof AuthError) throw error;
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Failed to load return and refund cases." },
      { status: 500 }
    );
  }
}

export const GET = withApiProtection(withAccess(handleGET));
