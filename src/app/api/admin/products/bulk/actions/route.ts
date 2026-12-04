import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission, hasPermission } from "@/lib/auth/rbac";
import { withAccess } from "@/lib/auth/routeGuard";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { AdminInputError } from "@/lib/admin/input";
import { bulkProducts, readBulkProducts } from "@/lib/admin/bulkProducts";
import {
  badRequestProblem,
  forbiddenProblem,
  unauthorizedProblem,
  internalServerErrorProblem,
  databaseFailureResponse,
} from "@/lib/api/problemDetails";
import { stockAdjustmentFailure } from "@/lib/inventory/adjustments";
import { safeRevalidate } from "@/lib/cache/revalidate";
import { safeFailure } from "@/lib/operations/telemetry";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  try {
    const access = await requireAdminPermission(req, "products:write");
    if (!access.authorized)
      return access.status === 401
        ? unauthorizedProblem(
            access.error || "Administrative authentication required.",
          )
        : forbiddenProblem(access.error || "Access denied.");
    const input = readBulkProducts(await req.json().catch(() => null));
    if (
      input.action === "delete" &&
      !hasPermission(access.user!.role, "products:delete")
    )
      return forbiddenProblem("Product deletion permission required.");
    const result = await bulkProducts(input, access.user!, req);
    safeRevalidate("product");
    for (const productId of input.ids) safeRevalidate("product", { productId });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof AdminInputError)
      return badRequestProblem(error.message);
    const failure =
      stockAdjustmentFailure(error, req) ?? databaseFailureResponse(error);
    if (failure) return failure;
    safeFailure();
    return internalServerErrorProblem(
      "Could not complete the bulk action. Refresh the list and try again.",
    );
  }
}

export const POST = withApiProtection(withAccess(handlePOST));
