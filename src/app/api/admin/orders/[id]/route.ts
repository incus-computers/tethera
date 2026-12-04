import { withApiProtection } from "@/lib/operations/apiProtection";
import { handleStaffOrderChange, staffOrderView } from "@/lib/orders/staffChange";
import { safeFailure } from "@/lib/operations/telemetry";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hasPermission, requireAdminPermission } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function handleGET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> | { id: string } }
) {
  try {
    const perm = await requireAdminPermission(req, "orders:read");
    if (!perm.authorized) {
      return NextResponse.json({ success: false, error: perm.error }, { status: perm.status || 401 });
    }

    const resolvedParams = await params;
    const orderId = resolvedParams.id;

    if (!orderId) {
      return NextResponse.json({ success: false, error: "Order ID is required" }, { status: 400 });
    }

    const order = await db.orders.findById(orderId);
    if (!order) {
      return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
    }

    const { items } = await db.orders.getOrderWithItems(order.id);
    const enrichedItems = await Promise.all(
      items.map(async (it) => {
        const product = it.product_id ? await db.products.findById(it.product_id) : null;
        return {
          ...it,
          product: product
            ? {
                id: product.id,
                name: product.name,
                sku: product.sku,
                brand: product.brand,
                images: product.images,
                retail_price: product.retail_price,
              }
            : null,
        };
      })
    );

    return NextResponse.json({
      success: true,
      order: {
        ...staffOrderView(order),
        ...(perm.user && hasPermission(perm.user.role, "orders:write") && order.paid_at &&
          order.fulfillment_type === "click_and_collect" ? { pickup_code: order.pickup_code } : {}),
        items: enrichedItems,
      },
    });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json({ success: false, error: "Service temporarily unavailable. Please retry." }, { status: 500 });
  }
}

async function handleWrite(req: NextRequest, { params }: { params: Promise<{ id: string }> | { id: string } }) {
  return handleStaffOrderChange(req, (await params).id);
}

export const GET = withApiProtection(withAccess(handleGET));
export const PUT = withApiProtection(withAccess(handleWrite));
export const PATCH = withApiProtection(withAccess(handleWrite));
