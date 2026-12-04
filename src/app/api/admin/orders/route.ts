import { withApiProtection } from "@/lib/operations/apiProtection";
import { handleStaffOrderChange, staffOrderView } from "@/lib/orders/staffChange";
import { safeFailure } from "@/lib/operations/telemetry";
import { readOrderPage } from "@/lib/db/collectionQueries";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { verifyAdminClearance } from "@/lib/auth/adminAuth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function handleGET(req: NextRequest) {
  try {
    const clearance = await verifyAdminClearance(req, "admin");
    if (!clearance.authorized) {
      return NextResponse.json({ success: false, error: clearance.error }, { status: 401 });
    }

    const q=req.nextUrl.searchParams;
    const result=await readOrderPage({id:q.get("id")||undefined,status:q.get("status")||undefined,search:q.get("search")||undefined,sort:q.get("sort")||undefined},q.get("page"),q.get("limit"));
    if(q.get("id"))return result.rows[0]?NextResponse.json({success:true,order:staffOrderView(result.rows[0])}):NextResponse.json({success:false,error:"Order not found"},{status:404});
    return NextResponse.json({success:true,count:result.pagination.total,orders:result.rows.map(staffOrderView),pagination:result.pagination,stats:result.stats});
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json({ success: false, error: "Service temporarily unavailable. Please retry." }, { status: 500 });
  }
}

export const GET = withApiProtection(withAccess(handleGET));
export const PUT = withApiProtection(withAccess((req) => handleStaffOrderChange(req)));
