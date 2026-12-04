import { type NextRequest, NextResponse } from "next/server";
import { staffAuditActor } from "@/lib/admin/audit";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { withAccess } from "@/lib/auth/routeGuard";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { applyPurchase, listPurchases, PurchaseError, readPurchase, readPurchaseCosts } from "@/lib/purchasing/service";

export const dynamic = "force-dynamic";

function failure(error: unknown) {
  if (error instanceof PurchaseError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  return databaseFailureResponse(error) ?? NextResponse.json({ success: false, error: "Purchasing is temporarily unavailable." }, { status: 503 });
}

export const GET = withApiProtection(withAccess(async (req: NextRequest) => {
  try {
    const access = await requireAdminPermission(req, "purchasing:manage");
    if (!access.authorized) return NextResponse.json({ success: false, error: access.error }, { status: access.status ?? 403 });
    const query = req.nextUrl.searchParams;
    const page = query.get("page");
    const productId = query.get("productId");
    const orderId = query.get("orderId");
    if (productId) return NextResponse.json({ success: true, costs: await readPurchaseCosts(productId) });
    if (orderId) return NextResponse.json({ success: true, ...await readPurchase(orderId, page) });
    const kind = query.get("kind") === "suppliers" ? "suppliers" : "orders";
    return NextResponse.json({ success: true, ...await listPurchases(kind, page) });
  } catch (error) { return failure(error); }
}));

export const POST = withApiProtection(withAccess(async (req: NextRequest) => {
  try {
    const access = await requireAdminPermission(req, "purchasing:manage");
    if (!access.authorized || !access.user) return NextResponse.json({ success: false, error: access.error }, { status: access.status ?? 403 });
    const id = await applyPurchase(await req.json().catch(() => null), req.headers.get("Idempotency-Key"), staffAuditActor(req, access.user));
    return NextResponse.json({ success: true, id });
  } catch (error) { return failure(error); }
}));
