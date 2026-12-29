import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isAllowedImageUrl } from "@/lib/media/imageUrl";
import { listClaimMessagesByRma, postClaimMessage, resolveReturnDeadline, setCustomerReturnHandoff } from "@/lib/refunds/claimChat";
import { expireOverdueReturns } from "@/lib/refunds/service";
import { getStorefrontProfile } from "@/lib/storefront/profile";
import { RefundError } from "@/lib/refunds/contracts";

export const dynamic = "force-dynamic";

/**
 * GET /api/orders/rma?orderNumber=...&email=...
 * Customer checks their active return request status (CUST-05)
 */
async function handleGET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const orderNumber = searchParams.get("orderNumber");
    const rmaNumber = searchParams.get("rmaNumber");
    const email = searchParams.get("email");

    if (!orderNumber && !rmaNumber) {
      return NextResponse.json(
        { success: false, error: "orderNumber or rmaNumber is required." },
        { status: 400 }
      );
    }

    const ownedOrderId = searchParams.get("_ownedOrderId") || undefined;
    let requests = await expireOverdueReturns(
      await db.rma.getReturnRequests({
        orderId: ownedOrderId,
        customerEmail: ownedOrderId ? undefined : email || undefined,
      })
    );

    if (rmaNumber) {
      requests = requests.filter((r) => r.rma_number === rmaNumber.trim().toUpperCase());
    }

    let orderItems: Array<{
      id: string;
      name: string;
      variant: string | null;
      quantity: number;
      unit_price: number;
    }> = [];

    if (orderNumber) {
      const order = await db.orders.findByOrderNumber(orderNumber.trim().toUpperCase());
      if (order) {
        requests = requests.filter((r) => r.order_id === order.id);
        const { items } = await db.orders.getOrderWithItems(order.id);
        orderItems = items.map((item) => ({
          id: item.id,
          name: item.product_title_snapshot || item.sku_snapshot || item.product_id || "Order Item",
          variant: item.variant_title_snapshot ?? null,
          quantity: Math.max(1, Number(item.quantity || 1)),
          unit_price: Number(item.unit_price || 0),
        }));
      } else {
        requests = [];
      }
    }

    return NextResponse.json({
      success: true,
      count: requests.length,
      orderItems,
      returnRequests: await Promise.all(
        requests.map(async (r: any) => ({
          id: r.id,
          rma_number: r.rma_number,
          order_id: r.order_id,
          status: r.status,
          reason: r.reason,
          customer_notes: r.customer_notes,
          photos: Array.isArray(r.photos) ? r.photos : [],
          staff_response: r.admin_notes || null,
          requested_at: r.requested_at,
          resolution_type: r.resolution_type || null,
          resolution_outcome: r.resolution_outcome || null,
          return_handoff_method: r.return_handoff_method || null,
          return_courier: r.return_courier || null,
          return_tracking_number: r.return_tracking_number || null,
          return_handoff_selected_at: r.return_handoff_selected_at || null,
          return_deadline_at: resolveReturnDeadline(r),
          messages: await listClaimMessagesByRma(r.id),
        }))
      ),
      storeReturnInfo: (() => {
        const p = getStorefrontProfile();
        return {
          storeName: p.legalName,
          address: p.pickupAddress,
          openingHours: p.openingHours,
          whatsapp: p.whatsapp,
          supportEmail: p.supportEmail,
        };
      })(),
    });
  } catch (error: any) {
    if (error instanceof RefundError) {
      return NextResponse.json(
        {
          success: false,
          error: error.status >= 500 ? "Service temporarily unavailable. Please retry." : error.message,
        },
        { status: error.status }
      );
    }
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Failed to retrieve return requests." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/orders/rma
 * Customer submits a Return Merchandise Authorization (RMA) request (CUST-05)
 */
async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      action,
      orderNumber,
      email,
      reason,
      customerNotes,
      photos,
      rmaId,
      message,
      method,
      courier,
      trackingNumber,
    } = body;
    if (action === "post_message" || action === "select_handoff") {
      if (!orderNumber || !rmaId) {
        return NextResponse.json({ success: false, error: "orderNumber and rmaId are required." }, { status: 400 });
      }
      const order = await db.orders.findByOrderNumber(String(orderNumber).trim().toUpperCase());
      const existingRma = await db.rma.returnRequests.findById(String(rmaId));
      if (!order || !existingRma || existingRma.order_id !== order.id) {
        return NextResponse.json({ success: false, error: "Return claim not found for this order." }, { status: 404 });
      }
      if (action === "post_message") {
        const posted = await postClaimMessage({
          rmaId: existingRma.id,
          senderRole: "customer",
          senderName: order.customer_name || email || "Customer",
          message: String(message || ""),
          attachments: body.attachments,
        });
        return NextResponse.json({ success: true, message: posted });
      }
      const updated = await setCustomerReturnHandoff(existingRma.id, { method, courier, trackingNumber });
      return NextResponse.json({ success: true, returnRequest: updated });
    }

    if (!orderNumber || !email || !reason) {
      return NextResponse.json(
        { success: false, error: "orderNumber, email, and reason are required to submit an RMA request." },
        { status: 400 }
      );
    }

    if (
      photos !== undefined &&
      (!Array.isArray(photos) ||
        photos.length > 8 ||
        photos.some((p) => typeof p !== "string" || !isAllowedImageUrl(p.trim())))
    ) {
      return NextResponse.json(
        { success: false, error: "Attach up to 8 valid uploaded or allowed HTTPS photo URLs." },
        { status: 400 }
      );
    }
    const rma = await db.rma.createReturnRequest({
      orderNumber,
      customerEmail: email,
      reason,
      customerNotes,
      photos: Array.isArray(photos) ? photos.map((p: string) => p.trim()) : [],
    });

    return NextResponse.json({
      success: true,
      message: `Return request '${rma.rma_number}' submitted successfully. Our support team will inspect and review your request.`,
      returnRequest: {
        id: rma.id,
        rma_number: rma.rma_number,
        order_id: rma.order_id,
        status: rma.status,
        reason: rma.reason,
        customer_notes: rma.customer_notes,
        photos: Array.isArray(rma.photos) ? rma.photos : [],
        requested_at: rma.requested_at,
      },
    });
  } catch (error: any) {
    if (error instanceof RefundError) {
      return NextResponse.json(
        {
          success: false,
          error: error.status >= 500 ? "Service temporarily unavailable. Please retry." : error.message,
        },
        { status: error.status }
      );
    }
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Failed to submit return request." },
      { status: 400 }
    );
  }
}

export const GET = withApiProtection(withAccess(handleGET));
export const POST = withApiProtection(withAccess(handlePOST));
