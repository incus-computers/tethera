import "server-only";
import { db } from "@/lib/db";
import { declaredValue } from "@/lib/shipping/packages";
import { biteship } from "@/lib/shipping/biteship";
import type { ShippingRateOption } from "@/lib/shipping/types";
import { buildFinancialSnapshot } from "./financials";
import { promotionCustomerUsage } from "./promotionClaims";
import { commercialTaxPolicy } from "@/lib/tax/policy";
import { CheckoutInput, priceBasket, money, integer } from "./catalog";
import { CheckoutError } from "./errors";
import { scalarFields } from "@/lib/api/publicFields";

type PricedBasket = Awaited<ReturnType<typeof priceBasket>>;

export async function pricePromotion(basket: PricedBasket, code: string | null, customerId: string | null, deliveryFee: number) {
  const weights = Array<number>(basket.lines.length + 1).fill(0);
  if (!code) return { discount: 0, promotion: null, weights };

  const result = await db.promotions.validatePromotion(code, { subtotal: basket.subtotal, shippingFee: deliveryFee, items: basket.eligibleItems });
  const promotion = result.promotion;
  if (!result.valid || !promotion) throw new CheckoutError(result.message || "Promotion is not valid.", 409);
  if (promotion.max_uses_per_user != null) {
    if (!customerId || customerId.startsWith("guest:")) throw new CheckoutError("Sign in to use this customer-limited promotion.", 409);
    if (await promotionCustomerUsage(promotion, customerId) >= promotion.max_uses_per_user) {
      throw new CheckoutError("Promotion usage limit reached for this customer.", 409);
    }
  }

  const discount = integer(result.discountAmount, "promotion amount", 0, basket.subtotal + deliveryFee);
  if (promotion.discount_type === "free_shipping") {
    if (deliveryFee <= 0) {
      throw new CheckoutError("Free shipping promotions apply only to delivery orders with a shipping fee.", 409);
    }
    weights[weights.length - 1] = deliveryFee;
  } else {
    if (discount >= basket.subtotal) {
      throw new CheckoutError("Your order must include a paid item. Add another item or use a different discount code.", 409);
    }
    basket.eligibleItems.forEach((item, i) => { weights[item.lineIndex] = result.eligibleLineAmounts?.[i] || 0; });
  }
  if (discount > weights.reduce((sum, weight) => sum + weight, 0)) {
    throw new CheckoutError("Promotion exceeds its eligible amount.", 409);
  }
  return { discount, promotion, weights };
}

export async function priceCheckout(input: CheckoutInput) {
  const basket = await priceBasket(input);
  const store = await db.stores.getFlagshipStore();
  if (!store.is_active || (input.fulfillmentType === "click_and_collect" && !store.is_click_and_collect)) throw new CheckoutError("This fulfillment option is unavailable.",409);
  let rate: ShippingRateOption | null = null, shippingFee = 0, insuranceFee = 0;
  if (input.address) {
    if (basket.subtotal === 0) throw new CheckoutError("A positive goods value is required to insure a delivery.",409);
    let rates;
    try { rates = await biteship.getRates({ requireLive: true, insuranceValue:declaredValue(basket.packages), destination: { ...input.address, address: input.address.street }, items: basket.packages, totalWeightGrams: basket.packages.reduce((n,p)=>n+p.weightGrams*(p.quantity||1),0) }); }
    catch { throw new CheckoutError("Courier quotes are temporarily unavailable. Retry or choose collection.",503); }
    rate = rates.find(r => r.isAvailable && r.courierId === input.rate!.courierId && r.serviceCode === input.rate!.serviceCode) ?? null;
    if (!rate || rate.insuranceFee == null) throw new CheckoutError("The selected courier service is unavailable with full-value insurance. Choose another service.",409);
    shippingFee = money(rate.price, "courier price");
    if (!shippingFee) throw new CheckoutError("Courier returned an invalid price.",503);
    insuranceFee = money(rate.insuranceFee, "shipping insurance");
  }
  const deliveryFee = shippingFee - insuranceFee;
  const { discount, promotion, weights } = await pricePromotion(basket, input.promoCode, input.customer.customerId, deliveryFee);
  const gross = integer(basket.subtotal + basket.assemblyFee + shippingFee, "order total");
  const total = integer(gross - discount, "discounted total", 1);
  // Allocate integer-rupiah discounts across merchandise/service/shipping, preserving the exact total.
  const financial=buildFinancialSnapshot({lines:basket.lines.map((line:any)=>({name:line.product_title_snapshot,sku:line.sku_snapshot,kind:line.product_id?"merchandise":"assembly",unitPrice:line.unit_price,quantity:line.quantity})),shippingFee,...(rate ? {insuranceFee} : {}),discount,discountWeights:weights,taxPolicy:commercialTaxPolicy()});
  basket.lines.forEach((line:any,i)=>{const f=financial.lines[i];line.discount_snapshot=f.discount;line.gross_total_snapshot=f.gross;line.tax_rate_snapshot=financial.taxPolicy.rateBps/10000;line.tax_amount_snapshot=f.tax;line.checkout_metadata={...line.checkout_metadata,financial_line_index:i};});
  return {...basket,rate,shippingFee,deliveryFee,insuranceFee,promotion,discount,total,dpp:financial.netAmount,taxAmount:financial.taxAmount,shippingTax:financial.shipping.tax,financial};
}
export function checkoutSummary(p: Awaited<ReturnType<typeof priceCheckout>>) {
  return { subtotal: p.subtotal, assemblyFee: p.assemblyFee, shippingFee: p.shippingFee, deliveryFee: p.deliveryFee, insuranceFee: p.insuranceFee, discountAmount: p.discount, discountType: p.promotion?.discount_type, total: p.total,
    tax: { dpp: p.dpp, taxAmount: p.taxAmount, taxRate: p.financial.taxPolicy.rateBps/10000 },
    lines: p.lines.map(line => ({
      ...scalarFields(line, ["product_id", "variant_id", "quantity", "unit_price", "is_custom_build",
        "product_title_snapshot", "sku_snapshot", "variant_title_snapshot", "discount_snapshot",
        "gross_total_snapshot", "tax_rate_snapshot", "tax_amount_snapshot"]),
      checkout_metadata: line.checkout_metadata ? scalarFields(line.checkout_metadata, ["build", "slot", "serviceId"]) : null,
    })),
    rate: p.rate, financialSnapshot: p.financial };
}
