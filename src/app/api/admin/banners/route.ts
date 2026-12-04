import { withApiProtection } from "@/lib/operations/apiProtection";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { DatabaseError, db, getServerSupabase } from "@/lib/db";
import { staffAuditActor } from "@/lib/admin/audit";
import { demoTransaction } from "@/lib/inventory/demoTransaction";
import { verifyAdminClearance } from "@/lib/auth/adminAuth";
import {
  badRequestProblem,
  conflictProblem,
  forbiddenProblem,
  internalServerErrorProblem,
  notFoundProblem,
} from "@/lib/api/problemDetails";
import { safeRevalidate } from "@/lib/cache/revalidate";
import { writeCatalog } from "@/lib/admin/catalogWrites";
import { readBannerCrop } from "@/lib/media/bannerCrop";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  try {
    const clearance = await verifyAdminClearance(req, "admin");
    const banners = await db.banners.getOrderedBanners(clearance.authorized);

    return NextResponse.json({ success: true, count: banners.length, banners, canEdit: clearance.user?.role === "SUPER_ADMIN" });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

function isBannerIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 1000 &&
    value.every(id => typeof id === "string" && id.length > 0 && id.length <= 160) &&
    new Set(value).size === value.length;
}

async function handlePATCH(req: NextRequest) {
  try {
    const clearance = await verifyAdminClearance(req, "superadmin");
    if (!clearance.authorized || !clearance.user) return forbiddenProblem("Superadmin permission required.");
    const user = clearance.user;
    const body = await req.json().catch(() => null);
    const previousIds: unknown = body?.previousIds;
    const orderedIds: unknown = body?.orderedIds;
    if (!isBannerIdList(previousIds) || !isBannerIdList(orderedIds) ||
        previousIds.length !== orderedIds.length || previousIds.some(id => !orderedIds.includes(id))) {
      return badRequestProblem("Provide a complete banner order.");
    }

    const client = getServerSupabase();
    if (client) {
      const { error } = await client.rpc("reorder_staff_banners", {
        p_previous_ids: previousIds,
        p_ordered_ids: orderedIds,
        p_actor: staffAuditActor(req, user),
      });
      if (error) throw new DatabaseError("reorder", "promotional_banners", error.code);
    } else {
      await demoTransaction(async () => {
        const current = await db.banners.getOrderedBanners(true);
        if (current.length !== previousIds.length || current.some((banner, index) => banner.id !== previousIds[index])) {
          throw new DatabaseError("reorder", "promotional_banners", "PT409");
        }
        const positions = new Map(current.map(banner => [banner.id, banner.display_order]));
        for (let index = 0; index < orderedIds.length; index++) {
          const id = orderedIds[index];
          if (positions.get(id) !== index + 1) {
            await writeCatalog("banner", "update", id, { display_order: index + 1 }, user, req);
          }
        }
      });
    }
    safeRevalidate("banner");
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof DatabaseError && error.code === "PT409") {
      return conflictProblem("The banner list changed. Review the latest order and try again.");
    }
    return databaseFailureResponse(error) || internalServerErrorProblem("Could not save banner order.");
  }
}

// POST: Add new promotional banner (SUPERADMIN ONLY)
async function handlePOST(req: NextRequest) {
  try {
    const clearance = await verifyAdminClearance(req, "superadmin");
    if (!clearance.authorized) {
      return forbiddenProblem(clearance.error || "Superadmin authorization required.", {
        instance: req.nextUrl.pathname,
      });
    }

    const body = await req.json().catch(() => ({}));
    const {
      title,
      type = "content",
      highlight,
      description,
      badge,
      badge_type = "event",
      cta_text = "Explore Now",
      cta_link = "/components",
      secondary_cta_text,
      secondary_cta_link,
      image_url,
      image_crop,
      hide_overlay = false,
      perk,
      bg_gradient = "from-slate-50 via-white to-slate-100",
      tag_color = "bg-zinc-900 text-white",
      display_order,
    } = body;

    if (!title || !cta_link) {
      return badRequestProblem("Banner title and CTA link are required.", {
        instance: req.nextUrl.pathname,
      });
    }

    const crop = readBannerCrop(image_crop);
    if (image_crop != null && !crop) return badRequestProblem("Invalid banner image crop.");

    const count = await db.banners.count();
    const newBanner = await writeCatalog("banner", "create", `banner-${Date.now()}`, {
      title,
      type,
      highlight,
      description,
      badge,
      badge_type,
      cta_text,
      cta_link,
      secondary_cta_text,
      secondary_cta_link,
      image_url,
      ...(crop && { image_crop: crop }),
      hide_overlay,
      perk,
      bg_gradient,
      tag_color,
      is_active: true,
      display_order: display_order !== undefined ? Number(display_order) : count + 1,
      created_at: new Date().toISOString(),
    }, clearance.user!, req);

    // Invalidate banner ISR cache
    safeRevalidate("banner");

    return NextResponse.json({
      success: true,
      message: "New promotional banner added by Superadmin.",
      banner: newBanner,
    });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

// PUT: Update banner (SUPERADMIN ONLY)
async function handlePUT(req: NextRequest) {
  try {
    const clearance = await verifyAdminClearance(req, "superadmin");
    if (!clearance.authorized) {
      return forbiddenProblem(clearance.error || "Superadmin authorization required.", {
        instance: req.nextUrl.pathname,
      });
    }

    const body = await req.json().catch(() => ({}));
    const { id, ...updates } = body;

    if (!id) {
      return badRequestProblem("Banner ID is required.", {
        instance: req.nextUrl.pathname,
      });
    }

    if (updates.image_crop !== undefined && updates.image_crop !== null) {
      const crop = readBannerCrop(updates.image_crop);
      if (!crop) return badRequestProblem("Invalid banner image crop.");
      updates.image_crop = crop;
    }

    const updated = await writeCatalog("banner", "update", id, updates, clearance.user!, req);

    if (!updated) return notFoundProblem("This banner could not be found.");

    // Invalidate banner ISR cache
    safeRevalidate("banner");

    return NextResponse.json({
      success: true,
      message: "Promotional banner updated successfully.",
      banner: updated,
    });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

// DELETE: Remove banner (SUPERADMIN ONLY)
async function handleDELETE(req: NextRequest) {
  try {
    const clearance = await verifyAdminClearance(req, "superadmin");
    if (!clearance.authorized) {
      return forbiddenProblem(clearance.error || "Superadmin authorization required.", {
        instance: req.nextUrl.pathname,
      });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return badRequestProblem("Banner ID is required.", {
        instance: req.nextUrl.pathname,
      });
    }

    const success = Boolean(await writeCatalog("banner", "delete", id, {}, clearance.user!, req));

    // Invalidate banner ISR cache
    safeRevalidate("banner");

    return NextResponse.json({
      success,
      message: "Promotional banner deleted successfully.",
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
export const PATCH = withApiProtection(withAccess(handlePATCH));
export const DELETE = withApiProtection(withAccess(handleDELETE));
