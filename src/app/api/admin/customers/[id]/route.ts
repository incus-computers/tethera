import { withApiProtection } from "@/lib/operations/apiProtection";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { db, type Order, type OrderItem, type Product } from "@/lib/db";
import { safeFailure } from "@/lib/operations/telemetry";
import { staffOrderView } from "@/lib/orders/staffChange";
import { warrantyExpiry } from "@/lib/orders/warranty";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const EXCLUDED_WARRANTY_STATUSES = new Set(["cancelled", "refunded", "rejected"]);

function hasPurchasedProduct(item: OrderItem) {
  return Boolean(item.product_id) || Object.hasOwn(item.checkout_metadata ?? {}, "warrantyMonths");
}

function recordedWarrantyMonths(item: OrderItem, product: Product | null): number | null {
  const metadata = item.checkout_metadata;
  const raw = metadata && Object.hasOwn(metadata, "warrantyMonths")
    ? metadata.warrantyMonths
    : product?.warranty_months;
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 10000 ? raw : null;
}

function buildWarrantyStatus(order: Order, months: number | null) {
  const refundStatus = (order as Order & { refund_status?: string | null }).refund_status;
  if (EXCLUDED_WARRANTY_STATUSES.has(order.status) || refundStatus === "refunded") {
    return { status: "cancelled_or_refunded" as const, expiresAt: null as string | null, daysRemaining: null as number | null };
  }
  if (!order.paid_at || !Number.isFinite(Date.parse(order.paid_at))) {
    return { status: "awaiting_payment" as const, expiresAt: null as string | null, daysRemaining: null as number | null };
  }
  if (months === null) {
    return { status: "no_warranty" as const, expiresAt: null as string | null, daysRemaining: null as number | null };
  }
  const expiresAt = warrantyExpiry(order.paid_at, months);
  const diffMs = Date.parse(expiresAt) - Date.now();
  const daysRemaining = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  return {
    status: diffMs > 0 ? ("active" as const) : ("expired" as const),
    expiresAt,
    daysRemaining,
  };
}

async function handleGET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> | { id: string } }
) {
  try {
    const perm = await requireAdminPermission(req, "customers:read");
    if (!perm.authorized) {
      return NextResponse.json({ success: false, error: perm.error }, { status: perm.status || 403 });
    }

    const resolvedParams = await params;
    const customerId = String(resolvedParams.id || "").trim();
    if (!customerId || customerId.length > 200) {
      return NextResponse.json({ success: false, error: "Customer ID is required." }, { status: 400 });
    }

    const profile = await db.customers.findById(customerId);
    const orders = await db.orders.findMany(
      { customer_id: customerId },
      { orderBy: "created_at", orderDirection: "desc", limit: 200 }
    );

    if (!profile && orders.length === 0) {
      return NextResponse.json({ success: false, error: "Customer not found." }, { status: 404 });
    }

    const latestOrder = orders[0];
    const latestAddr = latestOrder?.shipping_address;
    const customer = profile
      ? {
          id: profile.id,
          full_name: profile.full_name,
          email: profile.email,
          phone: profile.phone,
          address_line1: profile.address_line1,
          address_line2: profile.address_line2,
          subdistrict: profile.subdistrict,
          city: profile.city,
          province: profile.province,
          postal_code: profile.postal_code,
          country: profile.country,
          customer_segment: profile.customer_segment,
          crm_status: profile.crm_status,
          marketing_opt_in: profile.marketing_opt_in,
          tags: profile.tags || [],
          created_at: profile.created_at,
          is_registered: true,
        }
      : {
          id: customerId,
          full_name: latestOrder?.customer_name || "Customer",
          email: latestOrder?.customer_email || "",
          phone: latestOrder?.customer_phone || "",
          address_line1: latestAddr?.street || "",
          address_line2: latestAddr?.unit || null,
          subdistrict: latestAddr?.subdistrict || "",
          city: latestAddr?.city || "",
          province: latestAddr?.province || "",
          postal_code: latestAddr?.postalCode || "",
          country: latestAddr?.country || "Indonesia",
          customer_segment: "general",
          crm_status: "customer",
          marketing_opt_in: false,
          tags: [],
          created_at: latestOrder?.created_at || new Date().toISOString(),
          is_registered: false,
        };

    const productCache = new Map<string, Promise<Product | null>>();
    const getProduct = (id: string) => {
      if (!productCache.has(id)) {
        productCache.set(id, db.products.findById(id));
      }
      return productCache.get(id)!;
    };

    const warranties: Array<{
      id: string;
      orderId: string;
      orderNumber: string;
      orderStatus: string;
      purchasedAt: string | null;
      itemName: string;
      sku: string | null;
      variant: string | null;
      quantity: number;
      warrantyMonths: number | null;
      status: "active" | "expired" | "cancelled_or_refunded" | "awaiting_payment" | "no_warranty";
      expiresAt: string | null;
      daysRemaining: number | null;
      claims: Array<{
        id: string;
        rmaNumber: string;
        status: string;
        reason: string;
        requestedAt: string | null;
      }>;
    }> = [];

    const enrichedOrders = await Promise.all(
      orders.map(async (order) => {
        const [{ items }, claims] = await Promise.all([
          db.orders.getOrderWithItems(order.id),
          db.rma.getReturnRequests({ orderId: order.id }),
        ]);

        const enrichedItems = await Promise.all(
          items.map(async (item) => {
            const product = item.product_id ? await getProduct(item.product_id) : null;
            const months = hasPurchasedProduct(item) ? recordedWarrantyMonths(item, product) : null;
            const coverage = hasPurchasedProduct(item) ? buildWarrantyStatus(order, months) : null;
            const itemName =
              item.product_title_snapshot ||
              product?.name ||
              item.sku_snapshot ||
              (item.is_custom_build ? "Custom PC Build" : "Order item");
            const sku = item.sku_snapshot || product?.sku || null;

            if (hasPurchasedProduct(item) && coverage) {
              const matchingClaims = claims
                .filter((c) => !c.warranty_order_item_id || c.warranty_order_item_id === item.id)
                .map((c) => ({
                  id: c.id,
                  rmaNumber: c.rma_number,
                  status: c.status,
                  reason: c.reason,
                  requestedAt: c.requested_at ?? null,
                }));

              warranties.push({
                id: item.id,
                orderId: order.id,
                orderNumber: order.order_number || order.id,
                orderStatus: order.status,
                purchasedAt: order.paid_at ?? order.created_at ?? null,
                itemName,
                sku,
                variant: item.variant_title_snapshot ?? null,
                quantity: item.quantity,
                warrantyMonths: months,
                status: coverage.status,
                expiresAt: coverage.expiresAt,
                daysRemaining: coverage.daysRemaining,
                claims: matchingClaims,
              });
            }

            return {
              ...item,
              item_name: itemName,
              item_sku: sku,
              warranty_months: months,
              warranty_status: coverage?.status ?? null,
              warranty_expires_at: coverage?.expiresAt ?? null,
              warranty_days_remaining: coverage?.daysRemaining ?? null,
            };
          })
        );

        const openClaims = claims.filter((c) => !["rejected", "completed"].includes(c.status));
        return {
          ...staffOrderView(order),
          items: enrichedItems,
          claims: claims.map((c) => ({
            id: c.id,
            rma_number: c.rma_number,
            status: c.status,
            reason: c.reason,
            requested_at: c.requested_at ?? null,
          })),
          open_claims_count: openClaims.length,
        };
      })
    );

    // Sort warranties: active first (soonest expiry first), then awaiting payment, expired, cancelled
    const warrantyRank: Record<string, number> = {
      active: 0,
      awaiting_payment: 1,
      no_warranty: 2,
      expired: 3,
      cancelled_or_refunded: 4,
    };
    warranties.sort((a, b) => {
      const rankDiff = (warrantyRank[a.status] ?? 9) - (warrantyRank[b.status] ?? 9);
      if (rankDiff !== 0) return rankDiff;
      if (a.expiresAt && b.expiresAt) return Date.parse(a.expiresAt) - Date.parse(b.expiresAt);
      return Date.parse(b.purchasedAt || "") - Date.parse(a.purchasedAt || "");
    });

    const totalSpent = orders
      .filter((o) => Boolean(o.paid_at) && !EXCLUDED_WARRANTY_STATUSES.has(o.status))
      .reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const activeWarrantiesCount = warranties.filter((w) => w.status === "active").length;
    const openDisputesCount = enrichedOrders.reduce((sum, o) => sum + o.open_claims_count, 0);

    return NextResponse.json({
      success: true,
      customer,
      orders: enrichedOrders,
      warranties,
      summary: {
        totalOrders: orders.length,
        totalSpent,
        activeWarrantiesCount,
        totalWarrantyItems: warranties.length,
        openDisputesCount,
      },
    });
  } catch (error: any) {
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, error: "Service temporarily unavailable. Please retry." },
      { status: 500 }
    );
  }
}

export const GET = withApiProtection(withAccess(handleGET));
