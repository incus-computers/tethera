import { withApiProtection } from "@/lib/operations/apiProtection";
import { staffAuditActor } from "@/lib/admin/audit";
import { NextRequest, NextResponse } from "next/server";
import { withAccess } from "@/lib/auth/routeGuard";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { db } from "@/lib/db";
import { GatewayError } from "@/lib/payment/gateway";
import { RefundError } from "@/lib/refunds/contracts";
import { isAllowedImageUrl } from "@/lib/media/imageUrl";
import { readReturnBenchTests } from "@/lib/refunds/benchTests";
import { readReturnDecisions } from "@/lib/refunds/returnDecisions";
import { listClaimMessagesByOrder, postClaimMessage, resolveReturnDeadline, setClaimResolution } from "@/lib/refunds/claimChat";
import { createReturn, expireOverdueReturns, issueRefund, receiveReturn, reconcileRefund, recordManualRefund, refundOperations, returnReceipts, returnReceiptItems, revertReturn, transitionReturn } from "@/lib/refunds/service";
import { OrderSerialError, readOrderSerials, replaceOrderLineSerial } from "@/lib/orders/serials";
import { paymentAttempts } from "@/lib/payment/attempts";
export const dynamic = "force-dynamic";
function failure(error: unknown) {
  if (error instanceof OrderSerialError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  }
  return databaseFailureResponse(error) || NextResponse.json({success: false, error: error instanceof RefundError || error instanceof GatewayError ? error.message : "Return/refund processing is unavailable. Keep the same request key when retrying."},
    {status: error instanceof RefundError || error instanceof GatewayError ? error.status : 503});
}
async function handleGET(req: NextRequest) {
  try {
    const access = await requireAdminPermission(req, "refunds:read");
    if (!access.authorized) return NextResponse.json({success: false, error: access.error}, {status: access.status || 403});
    const orderId = req.nextUrl.searchParams.get("orderId") || undefined;
    const rawReturnRequests = await expireOverdueReturns(
      await db.rma.getReturnRequests({orderId, status: req.nextUrl.searchParams.get("status") as any || undefined})
    );
    const returnRequests = rawReturnRequests.map((r: any) => ({
      ...r,
      return_deadline_at: resolveReturnDeadline(r),
    }));
    const operations = await refundOperations.findMany(orderId ? {order_id: orderId} : undefined, {limit: 100, orderBy: "updated_at", orderDirection: "desc"});
    const receipts = await returnReceipts.findMany(orderId ? {order_id: orderId} : undefined, {limit: 100});
    const receiptItems = (await Promise.all(receipts.map(receipt => returnReceiptItems.findMany({receipt_id: receipt.id})))).flat();
    const [benchTests, decisions, messages, orderWithItems, serialData] = orderId
      ? await Promise.all([
          readReturnBenchTests(orderId),
          readReturnDecisions(orderId),
          listClaimMessagesByOrder(orderId),
          db.orders.getOrderWithItems(orderId),
          readOrderSerials(orderId).catch(() => ({ editable: false, lines: [] })),
        ])
      : [[], [], [], { order: null, items: [] }, { editable: false, lines: [] }];

    const receiptLines = orderWithItems.items
      .filter(item => item.product_id)
      .map(item => ({
        id: item.id,
        name: item.product_title_snapshot ?? item.sku_snapshot ?? item.product_id,
        variant: item.variant_title_snapshot,
        quantity: item.quantity,
        serialRequired: item.serial_tracking_required === true,
      }));

    const serialImageByLineId = new Map<string, string | null>(
      serialData.lines.map(line => [line.id, line.image ?? null])
    );

    const productMetaById = new Map<string, { image: string | null; url: string | null }>();
    const uniqueProductIds = Array.from(
      new Set(orderWithItems.items.map(item => item.product_id).filter((pid): pid is string => Boolean(pid)))
    );
    if (uniqueProductIds.length > 0) {
      await Promise.all(
        uniqueProductIds.map(async pid => {
          try {
            const product = await db.products.findById(pid);
            productMetaById.set(pid, {
              image: product?.images?.[0] || null,
              url: product ? `/products/${product.slug || product.id}` : `/products/${pid}`,
            });
          } catch {
            productMetaById.set(pid, { image: null, url: `/products/${pid}` });
          }
        })
      );
    }

    const orderItems = orderWithItems.items.map(item => {
      const unitPrice = Number(item.unit_price || 0);
      const quantity = Math.max(1, Number(item.quantity || 1));
      const discount = Number(item.discount_snapshot || 0);
      const grossTotal =
        typeof item.gross_total_snapshot === "number"
          ? item.gross_total_snapshot
          : Math.max(0, unitPrice * quantity - discount);
      const meta = item.product_id ? productMetaById.get(item.product_id) : undefined;
      return {
        id: item.id,
        product_id: item.product_id ?? null,
        product_url: meta?.url ?? (item.product_id ? `/products/${item.product_id}` : null),
        name: item.product_title_snapshot ?? item.sku_snapshot ?? item.product_id ?? "Order Item",
        sku: item.sku_snapshot ?? null,
        variant: item.variant_title_snapshot ?? null,
        quantity,
        unit_price: unitPrice,
        discount,
        line_total: grossTotal,
        tax_amount: Number(item.tax_amount_snapshot || 0),
        serial_tracking_required: item.serial_tracking_required === true,
        image: serialImageByLineId.get(item.id) ?? meta?.image ?? null,
      };
    });

    const orderFinancials = orderWithItems.order
      ? {
          subtotal: Number(orderWithItems.order.subtotal || 0),
          shipping_fee: Number(orderWithItems.order.shipping_fee || 0),
          assembly_fee: Number(orderWithItems.order.assembly_fee || 0),
          discount_amount: Number(orderWithItems.order.discount_amount || 0),
          tax_amount: Number(orderWithItems.order.tax_amount || 0),
          tax_rate:
            typeof orderWithItems.order.tax_rate === "number"
              ? orderWithItems.order.tax_rate
              : orderWithItems.order.financial_snapshot?.taxPolicy?.rateBps
                ? orderWithItems.order.financial_snapshot.taxPolicy.rateBps / 10000
                : 0.11,
          tax_mode: orderWithItems.order.financial_snapshot?.taxPolicy?.mode ?? "inclusive",
          dpp_amount: Number(orderWithItems.order.dpp_amount || 0),
          total: Number(orderWithItems.order.total || 0),
          promo_code: orderWithItems.order.promo_code ?? null,
        }
      : null;

    const reviewAttempts = await paymentAttempts
      .findMany(orderId ? { order_id: orderId, state: "review" } : { state: "review" }, { limit: 200 })
      .catch(() => []);
    const paymentReviewOrderIds = Array.from(new Set(reviewAttempts.map(attempt => attempt.order_id)));

    return NextResponse.json({
      success: true,
      count: returnRequests.length,
      returnRequests,
      operations,
      paymentReviewOrderIds,
      receipts,
      receiptItems,
      receiptLines,
      orderItems,
      orderFinancials,
      outboundSerials: serialData.lines,
      benchTests,
      decisions,
      messages,
    });
  } catch (error) { return failure(error); }
}
async function handlePUT(req: NextRequest) {
  try {
    const access = await requireAdminPermission(req, "refunds:write");
    if (!access.authorized) return NextResponse.json({success: false, error: access.error}, {status: access.status || 403});
    const body = await req.json();
    if (typeof body.rmaId !== "string" || typeof body.status !== "string") throw new RefundError("Return ID and status are required.", 400);
    let updated = await transitionReturn(body.rmaId, body.status as any, body.adminNotes, staffAuditActor(req, access.user!));
    if (body.resolutionType === "return_required" || body.resolutionType === "refund_only") {
      const outcome =
        body.resolutionOutcome === "exchange" || body.resolutionOutcome === "repair" || body.resolutionOutcome === "refund"
          ? body.resolutionOutcome
          : undefined;
      updated = (await setClaimResolution(body.rmaId, body.resolutionType, outcome)) || updated;
    }
    return NextResponse.json({success: true, returnRequest: updated, message: "Return case updated. This does not move money or restock inventory."});
  } catch (error) { return failure(error); }
}
async function handlePOST(req: NextRequest) {
  try {
    const access = await requireAdminPermission(req, "refunds:write");
    if (!access.authorized) return NextResponse.json({success: false, error: access.error}, {status: access.status || 403});
    const body = await req.json(), actor = staffAuditActor(req, access.user!);
    if (body.action === "receive_items") {
      const result = await receiveReturn({...body, requestKey: req.headers.get("Idempotency-Key")}, actor);
      return NextResponse.json({success: true, ...result,
        message: result.verifiedSerialCount > 0 ? "Serial numbers verified and inspected receipt recorded." : "Inspected return receipt recorded."});
    }
    if (body.action === "post_message") {
      const msg = await postClaimMessage({
        rmaId: body.rmaId,
        senderRole: "staff",
        senderName: actor.name || "Incus Support",
        message: body.message,
        attachments: body.attachments,
      });
      return NextResponse.json({ success: true, message: msg });
    }
    if (body.action === "revert_rma") {
      const rmaId = typeof body.rmaId === "string" ? body.rmaId : "";
      if (!rmaId) throw new RefundError("rmaId is required.", 400);
      const updated = await revertReturn(rmaId, actor);
      return NextResponse.json({
        success: true,
        returnRequest: updated,
        message: `Reverted return case back to ${String(updated?.status || "").replaceAll("_", " ")}.`,
      });
    }
    if (body.action === "complete_non_refund") {
      const rmaId = typeof body.rmaId === "string" ? body.rmaId : "";
      const orderId = typeof body.orderId === "string" ? body.orderId : "";
      const resolutionKind = body.resolutionKind === "replacement" ? "replacement" : body.resolutionKind === "repair" ? "repair" : null;
      if (!rmaId || !orderId || !resolutionKind) {
        throw new RefundError("rmaId, orderId, and resolutionKind ('repair' or 'replacement') are required.", 400);
      }
      const existingRma = await db.rma.returnRequests.findById(rmaId);
      if (!existingRma || existingRma.order_id !== orderId) {
        throw new RefundError("Return request not found for this order.", 404);
      }
      if (existingRma.status !== "inspected") {
        throw new RefundError("Complete bench inspection before closing this RMA as a repair or replacement.", 409);
      }
      const noteText = typeof body.notes === "string" ? body.notes.trim() : "";
      let replacementResult: { oldSerial: string | null; newSerial: string; lineName: string } | null = null;
      if (resolutionKind === "replacement") {
        const rep = body.replacement;
        if (!rep || typeof rep.lineId !== "string" || !rep.lineId || typeof rep.newSerial !== "string" || !rep.newSerial.trim()) {
          throw new RefundError("Select the replaced product and enter the new replacement serial number.", 400);
        }
        replacementResult = await replaceOrderLineSerial({
          orderId,
          lineId: rep.lineId,
          oldSerial: typeof rep.oldSerial === "string" ? rep.oldSerial : null,
          newSerial: rep.newSerial,
          rmaId,
          actor,
        });
      }
      const summaryPrefix =
        resolutionKind === "replacement" && replacementResult
          ? `Completed (Unit Exchange): ${replacementResult.lineName} S/N updated ${replacementResult.oldSerial || "(none)"} -> ${replacementResult.newSerial}.`
          : "Completed (Warranty Repair): Original unit repaired and returned without monetary refund.";
      const combinedNotes = [summaryPrefix, noteText].filter(Boolean).join(" ").slice(0, 2000);
      const updated = await transitionReturn(rmaId, "completed", combinedNotes, actor);
      return NextResponse.json({
        success: true,
        returnRequest: updated,
        replacementSerial: replacementResult,
        message:
          resolutionKind === "replacement"
            ? "RMA completed as unit exchange and replacement serial number recorded."
            : "RMA completed as warranty repair without monetary refund.",
      });
    }
    if (body.action === "create_return") {
      const photos = Array.isArray(body.photos) ? body.photos.filter((p: unknown): p is string => typeof p === "string" && isAllowedImageUrl(p.trim())).map((p: string) => p.trim()).slice(0, 8) : [];
      const result = await createReturn(body.orderId, body.reason, body.customerNotes, photos, actor);
      return NextResponse.json({success: true, returnRequest: result});
    }
    let result;
    if (body.action === "reconcile") {
      const operation = typeof body.operationId === "string" ? await refundOperations.findById(body.operationId) : null;
      if (!operation || (body.orderId && operation.order_id !== body.orderId)) throw new RefundError("Refund operation not found.", 404);
      result = await reconcileRefund(operation);
    } else if (body.action === "manual_refund") {
      if (access.user!.role !== "SUPER_ADMIN") {
        throw new RefundError("Only a Super Admin can record manual bank-transfer refunds.", 403);
      }
      result = await recordManualRefund({...body, requestKey: req.headers.get("Idempotency-Key")}, actor);
    } else {
      if (body.action && body.action !== "refund") throw new RefundError("Unsupported refund action.", 400);
      result = await issueRefund({...body, requestKey: req.headers.get("Idempotency-Key")}, actor);
    }
    return NextResponse.json({success: true, ...result, message: result.pending ? "Refund is awaiting provider confirmation or review. Keep this operation; do not issue another." : "Refund confirmed. Inventory is unchanged."});
  } catch (error) { return failure(error); }
}
export const GET = withApiProtection(withAccess(handleGET));
export const PUT = withApiProtection(withAccess(handlePUT));
export const POST = withApiProtection(withAccess(handlePOST));
