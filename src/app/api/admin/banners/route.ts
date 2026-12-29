import { withApiProtection } from "@/lib/operations/apiProtection";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { randomUUID } from "crypto";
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
import { AdminInputError, boolean, readFields, text, wholeNumber } from "@/lib/admin/input";
import { isAllowedImageUrl, isSafeNavigationLink } from "@/lib/media/imageUrl";

const BANNER_TYPES = new Set(["content", "image"]);
const BADGE_TYPES = new Set(["hot", "flagship", "event", "bundle", "partner"]);

function optionalText(max: number) {
  return (value: unknown, field: string) => {
    if (value === null || value === "") return undefined;
    return text(value, field, max, false);
  };
}

function requiredSafeLink(value: unknown, field: string) {
  const link = text(value, field, 2048);
  if (!isSafeNavigationLink(link)) {
    throw new AdminInputError(field, `${field} must be an HTTPS URL or local path.`);
  }
  return link;
}

function optionalSafeLink(value: unknown, field: string) {
  if (value === null || value === "") return undefined;
  return requiredSafeLink(value, field);
}

function optionalImageUrl(value: unknown, field: string) {
  if (value === null || value === "") return undefined;
  const link = text(value, field, 2048);
  if (!isAllowedImageUrl(link)) {
    throw new AdminInputError(field, "Banner images must use an uploaded local path or an allowed HTTPS image host.");
  }
  return link;
}

function optionalCrop(value: unknown, field: string) {
  if (value === null) return null;
  const crop = readBannerCrop(value);
  if (!crop) throw new AdminInputError(field, "Invalid banner image crop.");
  return crop;
}

const BANNER_FIELD_SCHEMA = {
  title: (v: unknown, f: string) => text(v, f, 200),
  type: (v: unknown, f: string) => {
    const t = text(v, f, 20);
    if (!BANNER_TYPES.has(t)) throw new AdminInputError(f, "Banner type must be content or image.");
    return t as "content" | "image";
  },
  highlight: optionalText(200),
  description: optionalText(1000),
  badge: optionalText(100),
  badge_type: (v: unknown, f: string) => {
    if (v === null || v === "") return undefined;
    const t = text(v, f, 30);
    if (!BADGE_TYPES.has(t)) throw new AdminInputError(f, "Invalid badge type.");
    return t as "hot" | "flagship" | "event" | "bundle" | "partner";
  },
  cta_text: optionalText(100),
  cta_link: requiredSafeLink,
  secondary_cta_text: optionalText(100),
  secondary_cta_link: optionalSafeLink,
  image_url: optionalImageUrl,
  image_crop: optionalCrop,
  hide_overlay: boolean,
  perk: optionalText(200),
  bg_gradient: optionalText(200),
  tag_color: optionalText(200),
  is_active: boolean,
  display_order: (v: unknown, f: string) => wholeNumber(v, f, 10000, 0),
};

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

    const rawBody = await req.json().catch(() => null);
    const fields = readFields(rawBody, BANNER_FIELD_SCHEMA, "Banner");

    if (!fields.title || !fields.cta_link) {
      return badRequestProblem("Banner title and CTA link are required.", {
        instance: req.nextUrl.pathname,
      });
    }

    const count = await db.banners.count();
    const newBanner = await writeCatalog("banner", "create", `banner-${randomUUID()}`, {
      type: "content",
      badge_type: "event",
      cta_text: "Explore Now",
      hide_overlay: false,
      bg_gradient: "from-slate-50 via-white to-slate-100",
      tag_color: "bg-zinc-900 text-white",
      is_active: true,
      display_order: count + 1,
      ...fields,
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
    if (error instanceof AdminInputError) {
      return badRequestProblem(error.message, { instance: req.nextUrl.pathname });
    }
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

    const rawBody = await req.json().catch(() => null);
    const parsed = readFields(
      rawBody,
      { id: (v: unknown, f: string) => text(v, f, 160), ...BANNER_FIELD_SCHEMA },
      "Banner",
    );
    const { id, ...updates } = parsed;

    if (!id) {
      return badRequestProblem("Banner ID is required.", {
        instance: req.nextUrl.pathname,
      });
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
    if (error instanceof AdminInputError) {
      return badRequestProblem(error.message, { instance: req.nextUrl.pathname });
    }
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
    if (!success) return notFoundProblem("This banner could not be found.");

    // Invalidate banner ISR cache
    safeRevalidate("banner");

    return NextResponse.json({
      success: true,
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
