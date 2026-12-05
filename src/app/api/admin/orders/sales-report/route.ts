import { NextRequest, NextResponse } from "next/server";
import { readSalesReport } from "@/lib/admin/readSalesReport";
import { badRequestProblem, databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { withApiProtection } from "@/lib/operations/apiProtection";

export const dynamic = "force-dynamic";

async function salesReport(req: NextRequest) {
  const productIds = Array.from(new Set(req.nextUrl.searchParams.getAll("product")));
  if (productIds.length > 100 || productIds.some(id => !id || id.length > 160)) {
    return badRequestProblem("Choose up to 100 catalogue products.");
  }
  try {
    return NextResponse.json(await readSalesReport(productIds));
  } catch (error) {
    const response = databaseFailureResponse(error);
    if (response) return response;
    throw error;
  }
}

export const GET = withApiProtection(withAccess(salesReport));
