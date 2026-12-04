import { randomUUID } from "node:crypto";
import { AdminInputError, inputObject, text } from "@/lib/admin/input";
import { readPromotionCreation, readPromotionUpdate } from "@/lib/admin/promotionInput";
import { writeCatalog } from "@/lib/admin/catalogWrites";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { promotionClaims } from "@/lib/checkout/promotionClaims";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { DatabaseError, db } from "@/lib/db";
import { requireAdminPermission } from "@/lib/auth/rbac";
import {
  badRequestProblem,
  notFoundProblem,
  conflictProblem,
  unauthorizedProblem,
  forbiddenProblem,
  internalServerErrorProblem,
} from "@/lib/api/problemDetails";
import { safeRevalidate } from "@/lib/cache/revalidate";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "promotions:read");
    if (!perm.authorized) {
      return perm.status === 401
        ? unauthorizedProblem(perm.error || "Administrative authentication required.", {
            instance: req.nextUrl.pathname,
          })
        : forbiddenProblem(perm.error || "Access denied.", {
            instance: req.nextUrl.pathname,
          });
    }

    const promotions = await db.promotions.findMany();
    return NextResponse.json({ success: true, count: promotions.length, promotions });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

// POST: Create promotion (requires promotions:write permission)
async function handlePOST(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "promotions:write");
    if (!perm.authorized) {
      return perm.status === 401
        ? unauthorizedProblem(perm.error || "Administrative authentication required.", {
            instance: req.nextUrl.pathname,
          })
        : forbiddenProblem(perm.error || "Access denied.", {
            instance: req.nextUrl.pathname,
          });
    }

    const fields = readPromotionCreation(await req.json().catch(() => null));
    if (await db.promotions.findByCode(fields.code)) {
      return conflictProblem("A promotion already uses this code.", { instance: req.nextUrl.pathname });
    }
    const newPromo = await writeCatalog("promotion", "create", "promo-" + randomUUID(), {
      ...fields, usage_count: 0, total_discount_given: 0,
      created_at: new Date().toISOString(),
    }, perm.user!, req);
    if (!newPromo) throw new DatabaseError("writeCatalog", "promotions");

    // Invalidate promotion ISR cache
    safeRevalidate("promotion");

    return NextResponse.json({
      success: true,
      message: `Promotion '${newPromo.code}' created successfully.`,
      promotion: newPromo,
    });
  } catch (error: any) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance: req.nextUrl.pathname });
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

// PUT: Update promotion (requires promotions:write permission)
async function handlePUT(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "promotions:write");
    if (!perm.authorized) {
      return perm.status === 401
        ? unauthorizedProblem(perm.error || "Administrative authentication required.", {
            instance: req.nextUrl.pathname,
          })
        : forbiddenProblem(perm.error || "Access denied.", {
            instance: req.nextUrl.pathname,
          });
    }

    const { id: rawId, ...raw } = inputObject(await req.json().catch(() => null), "Promotion");
    const id = text(rawId, "Promotion ID", 160);
    const existing = await db.promotions.findById(id);
    if (!existing) return notFoundProblem("Promotion not found.", { instance: req.nextUrl.pathname });
    const updates = readPromotionUpdate(raw, existing);
    if (updates.code !== undefined && updates.code !== existing.code) {
      if (existing.usage_count > 0 || await promotionClaims.findOne({ promotion_id: id }) || await db.orders.findOne({ promo_code: existing.code })) {
        return conflictProblem("A promotion with order history cannot be renamed. Create a new campaign instead.", { instance: req.nextUrl.pathname });
      }
      if (await db.promotions.findByCode(updates.code)) {
        return conflictProblem("A promotion already uses this code.", { instance: req.nextUrl.pathname });
      }
    }
    const updated = await writeCatalog("promotion", "update", id, { ...updates, updated_at: new Date().toISOString() }, perm.user!, req);
    if (!updated) return notFoundProblem("Promotion not found.", { instance: req.nextUrl.pathname });

    // Invalidate promotion ISR cache
    safeRevalidate("promotion");

    return NextResponse.json({
      success: true,
      message: "Promotion updated successfully.",
      promotion: updated,
    });
  } catch (error: any) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance: req.nextUrl.pathname });
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

// DELETE: Delete promotion (requires promotions:write permission)
async function handleDELETE(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "promotions:write");
    if (!perm.authorized) {
      return perm.status === 401
        ? unauthorizedProblem(perm.error || "Administrative authentication required.", {
            instance: req.nextUrl.pathname,
          })
        : forbiddenProblem(perm.error || "Access denied.", {
            instance: req.nextUrl.pathname,
          });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return badRequestProblem("Promotion ID is required.", {
        instance: req.nextUrl.pathname,
      });
    }

    const existing = await db.promotions.findById(id);
    if(existing && (existing.usage_count>0 || await promotionClaims.findOne({promotion_id:id}) || await db.orders.findOne({promo_code:existing.code})))return NextResponse.json({success:false,error:"This promotion has order history. Deactivate it to preserve existing claims."},{status:409});
    if (!existing) return notFoundProblem("Promotion not found.", { instance: req.nextUrl.pathname });
    const deleted = await writeCatalog("promotion", "delete", id, {}, perm.user!, req);
    if (!deleted) return notFoundProblem("Promotion not found.", { instance: req.nextUrl.pathname });

    // Invalidate promotion ISR cache
    safeRevalidate("promotion");

    return NextResponse.json({
      success: true,
      message: "Promotion deleted successfully.",
    });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

export const GET = withApiProtection(withAccess(handleGET));
export const POST = withApiProtection(withAccess(handlePOST));
export const PUT = withApiProtection(withAccess(handlePUT));
export const DELETE = withApiProtection(withAccess(handleDELETE));
