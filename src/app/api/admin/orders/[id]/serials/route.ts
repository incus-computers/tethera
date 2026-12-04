import { NextRequest, NextResponse } from "next/server";
import { staffAuditActor } from "@/lib/admin/audit";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { withAccess } from "@/lib/auth/routeGuard";
import { OrderSerialError, readOrderSerials, saveOrderSerials } from "@/lib/orders/serials";
import { withApiProtection } from "@/lib/operations/apiProtection";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

function failure(error: unknown) {
  if (error instanceof OrderSerialError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  return databaseFailureResponse(error) ??
    NextResponse.json({ success: false, error: "Serial numbers are temporarily unavailable." }, { status: 503 });
}

export const GET = withApiProtection(withAccess(async (_req: NextRequest, { params }: Context) => {
  try {
    return NextResponse.json({ success: true, ...await readOrderSerials((await params).id) });
  } catch (error) { return failure(error); }
}));

export const PUT = withApiProtection(withAccess(async (req: NextRequest, { params }: Context) => {
  try {
    const staff = await requireAdminPermission(req, "orders:write");
    if (!staff.authorized || !staff.user) return NextResponse.json({ success: false, error: staff.error }, { status: staff.status || 403 });
    const id = (await params).id;
    await saveOrderSerials(id, await req.json().catch(() => null), staffAuditActor(req, staff.user));
    return NextResponse.json({ success: true, ...await readOrderSerials(id) });
  } catch (error) { return failure(error); }
}));
