import { preparePrebuiltListing } from "@/lib/admin/prebuiltListing";
import { randomUUID } from "node:crypto";
import { AdminInputError, inputObject, text } from "@/lib/admin/input";
import { writeCatalog } from "@/lib/admin/catalogWrites";
import { checkSalePrice, productSlot, readProductCreation, readProductFields } from "@/lib/admin/productInput";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { readAdminProductPage } from "@/lib/db/collectionQueries";
import { normalizeProduct } from "@/lib/db/repositories/products.repository";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { DatabaseError, db } from "@/lib/db";
import { hasPermission, requireAdminPermission } from "@/lib/auth/rbac";
import { adjustStock, stockAdjustmentFailure, stockQuantity, stockRequestKey } from "@/lib/inventory/adjustments";
import { FLAGSHIP_STORE_ID } from "@/lib/db/repositories/stores.repository";
import {
  badRequestProblem,
  unauthorizedProblem,
  forbiddenProblem,
  notFoundProblem,
  internalServerErrorProblem,
} from "@/lib/api/problemDetails";
import { safeRevalidate } from "@/lib/cache/revalidate";

export const dynamic = "force-dynamic";

// GET: Fetch all products with inventory levels for admin
async function handleGET(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "products:read");
    if (!perm.authorized) {
      return perm.status === 401
        ? unauthorizedProblem(perm.error || "Administrative authentication required.", {
            instance: req.nextUrl.pathname,
          })
        : forbiddenProblem(perm.error || "Access denied.", {
            instance: req.nextUrl.pathname,
          });
    }

    const q=req.nextUrl.searchParams;
    if (q.has("id")) {
      const id = text(q.get("id"), "Product ID", 160);
      const product = await db.products.findById(id);
      if (!product) return notFoundProblem("Product not found.", { instance: req.nextUrl.pathname });
      const [editable] = await db.products.withVariantAvailability([product], { includeUnlisted: true });
      return NextResponse.json({
        success: true,
        product: editable,
        canEdit: Boolean(perm.user && hasPermission(perm.user.role, "products:write")),
        canReadStock: Boolean(perm.user && hasPermission(perm.user.role, "inventory:read")),
        canAdjustStock: Boolean(perm.user && hasPermission(perm.user.role, "inventory:adjust")),
      });
    }
    const result = await readAdminProductPage({
      search: q.get("search") || undefined, sort: q.get("sort") || undefined, category: q.get("category") || undefined,
      stock: q.get("stock") || undefined, stockView: q.get("view") === "stock",
    }, q.get("page"), q.get("limit"));
    const products = await db.products.withVariantAvailability(result.rows.map(normalizeProduct), { includeUnlisted: true });
    return NextResponse.json({ success: true, count: result.pagination.total, products, pagination: result.pagination, stats: result.stats });
  } catch (error: any) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance: req.nextUrl.pathname });
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

// POST: Add new product (requires products:write permission)
async function handlePOST(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "products:write");
    if (!perm.authorized) {
      return perm.status === 401
        ? unauthorizedProblem(perm.error || "Administrative authentication required.", {
            instance: req.nextUrl.pathname,
          })
        : forbiddenProblem(perm.error || "Access denied.", {
            instance: req.nextUrl.pathname,
          });
    }

    const { fields, initialStock: stockCount } = readProductCreation(await req.json().catch(() => null));
    if (!hasPermission(perm.user!.role, "inventory:adjust")) {
      return forbiddenProblem("Inventory adjustment permission required.", { instance: req.nextUrl.pathname });
    }
    await preparePrebuiltListing(fields);
    const { name, brand, retail_price, category_slug = "components" } = fields;
    const prodId = "prod-" + randomUUID();
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || prodId;
    const createdProduct = await writeCatalog("product", "create", prodId, {
      description: `${brand} ${name} high performance hardware.`,
      sale_price: null,
      cost_price: Math.round(retail_price * 0.8),
      warranty_months: 24,
      is_active: true,
      specs: {},
      ...fields,
      slug,
      category_slug,
      pc_builder_slot: productSlot(fields) ?? null,
      images: fields.images?.length ? fields.images : ["https://images.unsplash.com/photo-1591799264318-7e6ef8ddb7ea?w=500&auto=format&fit=crop&q=60"],
      variations: fields.variations?.map(variant => ({ ...variant, productId: prodId })),
    }, perm.user!, req, { initialStock: stockCount });
    if (!createdProduct) throw new DatabaseError("writeCatalog", "products");
    const [saved] = await db.products.withVariantAvailability([createdProduct], { includeUnlisted: true });

    // Invalidate ISR cache paths & tags
    safeRevalidate("product", {
      productId: prodId,
      productSlug: slug,
      categorySlug: category_slug || "components",
    });

    return NextResponse.json({
      success: true,
      message: `Product '${createdProduct.name}' created successfully.`,
      product: {
        ...saved,
        stock_on_hand: stockCount,
        stock_reserved: 0,
        stock_available: stockCount,
      },
    });
  } catch (error: any) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance: req.nextUrl.pathname });
    const adjustmentFailure = stockAdjustmentFailure(error, req);
    if (adjustmentFailure) return adjustmentFailure;
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

// PUT: Update any element of a product (requires products:write permission)
async function handlePUT(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "products:write");
    if (!perm.authorized) {
      return perm.status === 401
        ? unauthorizedProblem(perm.error || "Administrative authentication required.", {
            instance: req.nextUrl.pathname,
          })
        : forbiddenProblem(perm.error || "Access denied.", {
            instance: req.nextUrl.pathname,
          });
    }

    const { id: rawId, stock_on_hand, expected_stock_on_hand, variantPriceIds, removedVariantIds, ...raw } = inputObject(await req.json().catch(() => null), "Product");
    const id = text(rawId, "Product ID", 160);
    const updates = readProductFields(raw);
    if (variantPriceIds !== undefined) {
      const variationIds = new Set(updates.variations?.map(variant => variant.id));
      if (!updates.variations || !Array.isArray(variantPriceIds) || variantPriceIds.length > variationIds.size ||
          variantPriceIds.some(variantId => typeof variantId !== "string" || !variationIds.has(variantId))) {
        throw new AdminInputError("variantPriceIds", "Submit a price change only for a variation being saved.");
      }
    }
    if (removedVariantIds !== undefined && (!Array.isArray(removedVariantIds) || removedVariantIds.length > 100 ||
      removedVariantIds.some(value => typeof value !== "string" || !value || value.length > 100 || updates.variations?.some(entry => entry.id === value)))) {
      throw new AdminInputError("removedVariantIds", "Select valid variations to retire.");
    }
    if (stock_on_hand !== undefined && (Object.keys(updates).length || removedVariantIds?.length)) {
      throw new AdminInputError("stock_on_hand", "Save stock adjustments separately from product details.");
    }
    if (expected_stock_on_hand !== undefined && stock_on_hand === undefined) {
      throw new AdminInputError("expected_stock_on_hand", "Supply a stock count to use a stock snapshot.");
    }
    const existingProduct = await db.products.findById(id);
    if (!existingProduct) return notFoundProblem("Product not found.", { instance: req.nextUrl.pathname });

    if (updates.retail_price !== undefined || updates.sale_price !== undefined) {
      const retail = updates.retail_price ?? existingProduct.retail_price;
      const sale = updates.sale_price !== undefined ? updates.sale_price : existingProduct.sale_price;
      checkSalePrice(retail, sale);
    }
    await preparePrebuiltListing(updates, existingProduct);
    const slot = productSlot(updates);
    if (slot !== undefined) updates.pc_builder_slot = slot;
    if (updates.variations) {
      const previous = new Map(existingProduct.variations?.map(variant => [variant.id, variant.stockCount]));
      updates.variations = updates.variations.map(variant => ({
        ...variant, productId: id, stockCount: previous.get(variant.id) ?? 0,
      }));
    }
    if (stock_on_hand !== undefined) {
      if (!hasPermission(perm.user!.role, "inventory:adjust")) {
        return forbiddenProblem("Inventory adjustment permission required.", { instance: req.nextUrl.pathname });
      }
      await adjustStock({
        productId: id, newStockOnHand: stockQuantity(stock_on_hand, "stock_on_hand"),
        expectedStock: expected_stock_on_hand === undefined ? undefined : stockQuantity(expected_stock_on_hand, "expected_stock_on_hand"),
        requestKey: stockRequestKey(req), reasonCode: "MANUAL_AUDIT",
      }, perm.user!, req);
    }
    const updatedProduct = Object.keys(updates).length || removedVariantIds?.length
      ? await writeCatalog("product", "update", id, updates, perm.user!, req, { variantPriceIds, removedVariantIds })
      : existingProduct;
    if (!updatedProduct) return notFoundProblem("Product not found.", { instance: req.nextUrl.pathname });

    const currentInv = await db.inventory.getByProductAndStore(id, FLAGSHIP_STORE_ID);

    // Invalidate ISR cache paths & tags
    safeRevalidate("product", {
      productId: id,
      productSlug: updatedProduct?.slug,
      categorySlug: updatedProduct?.category_slug,
    });

    const [saved] = await db.products.withVariantAvailability([updatedProduct], { includeUnlisted: true });
    return NextResponse.json({
      success: true,
      message: "Product elements updated successfully.",
      product: {
        ...saved,
        stock_on_hand: currentInv?.stock_on_hand ?? 0,
        stock_reserved: currentInv ? currentInv.stock_reserved : 0,
        stock_available: currentInv ? Math.max(0, currentInv.stock_on_hand - currentInv.stock_reserved) : 0,
      },
    });
  } catch (error: any) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance: req.nextUrl.pathname });
    const adjustmentFailure = stockAdjustmentFailure(error, req);
    if (adjustmentFailure) return adjustmentFailure;
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

// DELETE: Delete product (requires products:delete permission)
async function handleDELETE(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "products:delete");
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
      return badRequestProblem("Product ID is required.", {
        instance: req.nextUrl.pathname,
      });
    }

    const existingProduct = await writeCatalog("product", "delete", id, {}, perm.user!, req);
    if (!existingProduct) {
      return notFoundProblem(`Product with ID '${id}' was not found.`, {
        instance: req.nextUrl.pathname,
      });
    }

    // Invalidate ISR cache paths & tags
    safeRevalidate("product", {
      productId: id,
      productSlug: existingProduct?.slug,
      categorySlug: existingProduct?.category_slug,
    });

    return NextResponse.json({
      success: true,
      message: `Product '${id}' successfully removed.`,
    });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return internalServerErrorProblem("Service temporarily unavailable. Please retry.", { instance: req.nextUrl.pathname });
  }
}

export const GET = withApiProtection(withAccess(handleGET));
export const POST = withApiProtection(withAccess(handlePOST));
export const PUT = withApiProtection(withAccess(handlePUT));
export const DELETE = withApiProtection(withAccess(handleDELETE));
