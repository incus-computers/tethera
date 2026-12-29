import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { publicCatalogProduct } from "@/lib/api/publicCatalog";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import crypto from "crypto";

export const dynamic = "force-dynamic";

const WISHLIST_COOKIE_NAME = "tethera_wishlist_token";

function resolveWishlistSession(req: NextRequest, explicitToken?: string, explicitUser?: string): {
  sessionToken: string;
  isNewToken: boolean;
  userId?: string | null;
} {
  const cookieToken = req.cookies.get(WISHLIST_COOKIE_NAME)?.value;
  const headerToken = req.headers.get("x-wishlist-token") || req.headers.get("x-session-token");
  const queryToken = req.nextUrl.searchParams.get("sessionToken");
  const queryUser = req.nextUrl.searchParams.get("userId");
  const authHeader = req.headers.get("authorization");

  let userId: string | null = explicitUser || queryUser || null;
  if (!userId && authHeader?.startsWith("Bearer usr_")) {
    userId = authHeader.replace("Bearer ", "").trim();
  }

  const existingToken = explicitToken || queryToken || cookieToken || headerToken;
  if (existingToken) {
    return { sessionToken: existingToken, isNewToken: false, userId };
  }

  const newToken = `wsh_${crypto.randomUUID()}`;
  return { sessionToken: newToken, isNewToken: true, userId };
}

/**
 * GET /api/wishlist
 * Returns customer or session wishlist hydrated with live product pricing, specs, and stock
 */
async function handleGET(req: NextRequest) {
  try {
    const { sessionToken, isNewToken, userId } = resolveWishlistSession(req);

    const rawItems = await db.wishlist.getWishlist({ userId, sessionToken });

    // Hydrate items with live product catalog and variant-aware stock information
    const products = (
      await Promise.all(rawItems.map((item) => db.products.findById(item.product_id)))
    ).filter((p): p is NonNullable<typeof p> => Boolean(p?.is_active));
    const availableProducts = await db.products.withVariantAvailability(products);
    const productById = new Map(availableProducts.map((p) => [p.id, p]));

    const validHydratedItems = rawItems
      .map((item) => {
        const product = productById.get(item.product_id);
        if (!product) return null;
        return {
          ...item,
          product: {
            ...publicCatalogProduct(product),
            stockCount: product.stockCount ?? 0,
            inStock: product.inStock ?? false,
          },
        };
      })
      .filter((i): i is NonNullable<typeof i> => i !== null);

    const response = NextResponse.json({
      success: true,
      items: validHydratedItems,
      sessionToken,
    });

    if (isNewToken) {
      response.cookies.set(WISHLIST_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 30 * 24 * 60 * 60, // 30 days
        path: "/",
      });
    }

    return response;
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Failed to load wishlist." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/wishlist
 * Adds an item to the user or anonymous session wishlist
 */
async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { productId, sessionToken: explicitToken, userId: explicitUser } = body;

    if (!productId) {
      return NextResponse.json(
        { success: false, error: "productId is required." },
        { status: 400 }
      );
    }

    const { sessionToken, isNewToken, userId } = resolveWishlistSession(
      req,
      explicitToken,
      explicitUser
    );

    const item = await db.wishlist.addItem({ userId, sessionToken }, productId);

    const response = NextResponse.json({
      success: true,
      item,
      sessionToken,
    });

    if (isNewToken) {
      response.cookies.set(WISHLIST_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 30 * 24 * 60 * 60,
        path: "/",
      });
    }

    return response;
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Failed to add item to wishlist." },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/wishlist
 * Removes an item from the user or session wishlist
 */
async function handleDELETE(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const productId = body.productId || req.nextUrl.searchParams.get("productId");
    const explicitToken = body.sessionToken || req.nextUrl.searchParams.get("sessionToken");
    const explicitUser = body.userId || req.nextUrl.searchParams.get("userId");

    if (!productId) {
      return NextResponse.json(
        { success: false, error: "productId is required." },
        { status: 400 }
      );
    }

    const { sessionToken, userId } = resolveWishlistSession(
      req,
      explicitToken,
      explicitUser
    );

    const removed = await db.wishlist.removeItem({ userId, sessionToken }, productId);

    return NextResponse.json({
      success: true,
      removed,
    });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Failed to remove item from wishlist." },
      { status: 500 }
    );
  }
}

export const GET = withApiProtection(withAccess(handleGET));
export const POST = withApiProtection(withAccess(handlePOST));
export const DELETE = withApiProtection(withAccess(handleDELETE));
