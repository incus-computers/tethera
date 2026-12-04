import { NextRequest, NextResponse } from "next/server";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { customerProfile } from "@/lib/auth/customer";
import { withAccess } from "@/lib/auth/routeGuard";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { listCustomerWarranties, submitCustomerWarranty, WarrantyError } from "@/lib/orders/warranty";

export const dynamic = "force-dynamic";

export const GET = withApiProtection(withAccess(async (request: NextRequest) => {
  const customer = await customerProfile(request);
  try {
    return NextResponse.json({ success: true, ...await listCustomerWarranties(customer.id, request.nextUrl.searchParams.get("page")) });
  } catch (error) {
    return databaseFailureResponse(error) || NextResponse.json({ error: "Warranty information is unavailable. Please try again." }, { status: 503 });
  }
}));

export const POST = withApiProtection(withAccess(async (request: NextRequest) => {
  const customer = await customerProfile(request);
  try {
    const claim = await submitCustomerWarranty(customer.id, await request.json());
    return NextResponse.json({ success: true, claim });
  } catch (error) {
    if (error instanceof WarrantyError) return NextResponse.json({ error: error.message }, { status: error.status });
    return databaseFailureResponse(error) || NextResponse.json({ error: "Could not submit the warranty claim. Please try again." }, { status: 503 });
  }
}));
