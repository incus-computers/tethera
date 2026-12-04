import type { CustomBuild, Order, OrderItem, Product } from "@/lib/db/types";
import type { FinancialSnapshot } from "@/lib/checkout/financials";
import { scalarFields, stringList } from "./publicFields";

const addressFields = ["street", "unit", "subdistrict", "city", "province", "postalCode", "country", "label", "deliveryNotes"] as const;
const courierFields = ["provider", "courier_company", "service_name", "service_code", "waybill_id", "tracking_id", "status", "estimated_arrival"] as const;

export function customerShippingAddress<T extends Order["shipping_address"]>(value: T): T {
  return (value == null ? value : scalarFields(value, addressFields)) as T;
}

type OrderProduct = Pick<Product, "id" | "name" | "sku" | "brand" | "images" | "retail_price" | "pc_builder_slot">;
type EnrichedItem = OrderItem & { product?: OrderProduct | null; customBuild?: Pick<CustomBuild, "id" | "build_name"> | null };

export function customerOrderSummary(order: Order & { items: EnrichedItem[] }) {
  return {
    id: order.id, order_number: order.order_number, customer_id: order.customer_id, fulfillment_type: order.fulfillment_type,
    pickup_store_id: order.pickup_store_id,
    pickup_code: order.paid_at && order.fulfillment_type === "click_and_collect" ? order.pickup_code ?? null : null,
    shipping_address: customerShippingAddress(order.shipping_address),
    courier_info: order.courier_info == null ? order.courier_info : scalarFields(order.courier_info, courierFields),
    subtotal: order.subtotal, shipping_fee: order.shipping_fee, assembly_fee: order.assembly_fee,
    discount_amount: order.discount_amount, promo_code: order.promo_code, total: order.total,
    tax_amount: order.tax_amount, tax_rate: order.tax_rate, dpp_amount: order.dpp_amount,
    status: order.status, payment_method: order.payment_method, created_at: order.created_at, paid_at: order.paid_at,
    items: order.items.map(item => ({
      id: item.id, order_id: item.order_id, product_id: item.product_id, variant_id: item.variant_id,
      quantity: item.quantity, unit_price: item.unit_price, is_custom_build: item.is_custom_build,
      product_title_snapshot: item.product_title_snapshot, sku_snapshot: item.sku_snapshot, variant_title_snapshot: item.variant_title_snapshot,
      discount_snapshot: item.discount_snapshot, gross_total_snapshot: item.gross_total_snapshot, tax_amount_snapshot: item.tax_amount_snapshot,
      product: item.product ? {
        id: item.product.id, name: item.product.name, sku: item.product.sku, brand: item.product.brand,
        images: stringList(item.product.images), retail_price: item.product.retail_price, pc_builder_slot: item.product.pc_builder_slot,
      } : null,
      customBuild: item.customBuild ? { id: item.customBuild.id, build_name: item.customBuild.build_name } : null,
    })),
  };
}

export function customerFinancialSnapshot(snapshot: FinancialSnapshot | null | undefined) {
  if (!snapshot) return snapshot;
  const { version, currency, taxPolicy, shipping, merchandiseSubtotal, assemblyFee, shippingFee, discountAmount,
    total, netAmount, taxAmount } = snapshot;
  return {
    version, currency, taxPolicy: { code: taxPolicy.code, rateBps: taxPolicy.rateBps, mode: taxPolicy.mode },
    lines: snapshot.lines.map(({ index, name, sku, kind, unitPrice, quantity, beforeDiscount, discount, gross, net, tax }) => ({
      index, name: typeof name === "string" ? name : "Order item", sku: typeof sku === "string" ? sku : null,
      kind, unitPrice, quantity, beforeDiscount, discount, gross, net, tax,
    })),
    shipping: { beforeDiscount: shipping.beforeDiscount, ...(shipping.insuranceFee !== undefined ? { insuranceFee: shipping.insuranceFee } : {}), discount: shipping.discount, gross: shipping.gross, net: shipping.net, tax: shipping.tax },
    merchandiseSubtotal, assemblyFee, shippingFee, discountAmount, total, netAmount, taxAmount,
  };
}
