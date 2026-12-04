import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { isDemoMode } from "@/lib/runtime/environment";
import { shippingOperations } from "@/lib/shipping/dispatch";
import { applyShipment,reconcileShipment } from "@/lib/shipping/dispatch";
import { shipmentEvidence } from "@/lib/shipping/gateway";
import { ShippingError } from "@/lib/shipping/gateway";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdminPermission } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/fulfillments?orderId=...
 * Lists fulfillments and line-item allocations for an order (ADMIN-01)
 */
async function handleGET(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "orders:read");
    if (!perm.authorized) {
      return NextResponse.json(
        { success: false, error: perm.error },
        { status: perm.status || 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const orderId = searchParams.get("orderId");

    if (!orderId) {
      return NextResponse.json(
        { success: false, error: "orderId query parameter is required." },
        { status: 400 }
      );
    }

    const fulfillments = await db.fulfillments.getFulfillmentsByOrder(orderId);
    const operations=await shippingOperations.findMany({order_id:orderId});

    return NextResponse.json({
      success: true,
      orderId,
      fulfillments,
      operations,
    });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Failed to retrieve fulfillments." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/admin/fulfillments
 * Checks existing shipments and simulates their progress in demo.
 */
async function handlePOST(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "orders:dispatch");
    if (!perm.authorized) {
      return NextResponse.json(
        { success: false, error: perm.error },
        { status: perm.status || 403 }
      );
    }

    const body = await req.json();
    if(body.action==="reconcile" || body.action==="simulate"){
      const operation=typeof body.operationId==="string"?await shippingOperations.findById(body.operationId):null;
      if(!operation||operation.order_id!==body.orderId)throw new ShippingError("Parcel operation not found.",404);
      if(body.action==="simulate"&&!isDemoMode())throw new ShippingError("Simulation is available only in demo.",403);
      const result=body.action==="reconcile"?await reconcileShipment(operation,body.biteshipOrderId):await applyShipment(operation,shipmentEvidence({success:true,id:operation.provider_id,reference_id:operation.reference_id,status:body.status,courier:{waybill_id:operation.evidence?.waybill_id,insurance:{amount:operation.request.courier_insurance??0,fee:operation.request._quote?.insuranceFee??0}}},operation.reference_id,operation.provider_id||undefined));
      return NextResponse.json({success:true,...result});
    }
    return NextResponse.json({ success: false, error: "Use Find Courier & Dispatch to book an insured shipment for the whole order." }, { status: 409 });
  } catch (error: any) {
    if(error instanceof ShippingError)return NextResponse.json({success:false,error:error.message},{status:error.status});
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Could not check the shipment." },
      { status: 500 }
    );
  }
}

export const GET = withApiProtection(withAccess(handleGET));
export const POST = withApiProtection(withAccess(handlePOST));
