import { NextRequest, NextResponse } from "next/server";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { customerProfile } from "@/lib/auth/customer";
import { AuthError } from "@/lib/auth/errors";
import { authResponse, checkOrigin, readSession } from "@/lib/auth/session";
import { normalizeBasket, normalizePromoCode, priceBasket } from "@/lib/checkout/catalog";
import { CheckoutError } from "@/lib/checkout/errors";
import { allocateIdr } from "@/lib/checkout/financials";
import { pricePromotion } from "@/lib/checkout/pricing";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";

export const POST = withApiProtection(async (request: NextRequest) => {
  try {
    checkOrigin(request);
    const body = await request.json().catch(() => null);
    const code = normalizePromoCode(body?.code);
    const selection = normalizeBasket(body);
    const session = await readSession(request, "customer");
    const customerId = session ? (await customerProfile(request)).id : null;
    const basket = await priceBasket({ ...selection, address: null });
    const { discount, promotion, weights } = await pricePromotion(basket, code, customerId, 0);
    if (promotion?.discount_type === "free_shipping") {
      throw new CheckoutError("Apply this shipping discount after choosing a courier at checkout.", 409);
    }
    const allocations = allocateIdr(discount, weights);
    return NextResponse.json({
      success: true, code, amount: discount, subtotal: basket.subtotal, assemblyFee: basket.assemblyFee,
      discountType: promotion?.discount_type, description: promotion?.title,
      lines: basket.lines.slice(0, selection.items.length).map((line, index) => {
        const beforeDiscount = line.unit_price! * line.quantity!;
        return { beforeDiscount, discount: allocations[index], gross: beforeDiscount - allocations[index] };
      }),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AuthError) return authResponse(error);
    if (error instanceof CheckoutError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    const failure = databaseFailureResponse(error);
    if (failure) return failure;
    safeFailure();
    return NextResponse.json({ success: false, error: "Could not check the discount code. Please try again." }, { status: 503 });
  }
});
