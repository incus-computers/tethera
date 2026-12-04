import { NextRequest, NextResponse } from "next/server";
import { staffAuditActor } from "@/lib/admin/audit";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { withAccess } from "@/lib/auth/routeGuard";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { RefundError } from "@/lib/refunds/contracts";
import { recordReturnDecision } from "@/lib/refunds/returnDecisions";

export const dynamic = "force-dynamic";

export const POST = withApiProtection(withAccess(async (req: NextRequest) => {
  try {
    const access = await requireAdminPermission(req, "refunds:write");
    if (!access.authorized || !access.user) {
      return NextResponse.json({ success: false, error: access.error }, { status: access.status || 403 });
    }
    const decision = await recordReturnDecision(await req.json().catch(() => null),
      req.headers.get("Idempotency-Key"), staffAuditActor(req, access.user));
    return NextResponse.json({ success: true, decision });
  } catch (error) {
    if (error instanceof RefundError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    return databaseFailureResponse(error) ??
      NextResponse.json({ success: false, error: "Could not save the return decision. Try the same submission again." }, { status: 503 });
  }
}));
