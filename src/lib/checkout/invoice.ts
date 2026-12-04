import "server-only";
import { db } from "@/lib/db";
import { assertFinancialSnapshot } from "./financials";
import type { InvoiceDownloadData } from "@/lib/utils/invoiceDownload";
import type { OrderItem } from "@/lib/db/types";
import type { PolicyDocument } from "@/lib/storefront/types";
import { customerFinancialSnapshot, customerShippingAddress } from "@/lib/api/customerOrder";
import { getOrderShippingMethod } from "@/lib/shipping/orderCourier";
import { CheckoutError } from "./errors";

function savedWarranty(items: OrderItem[]): InvoiceDownloadData["warrantyTerms"] {
 const receipt = items.find(item => item.checkout_metadata?.policyReceipt?.accepted === true)?.checkout_metadata?.policyReceipt;
 const document: PolicyDocument | undefined = receipt?.snapshot?.documents?.warranty?.en;
 if (!receipt || typeof receipt.version !== "string" || !["connected", "demo"].includes(receipt.environment) ||
     typeof document?.title !== "string" || !Array.isArray(document.sections) || !document.sections.length ||
     !document.sections.every(section => typeof section?.heading === "string" && typeof section.text === "string")) return undefined;
 return {
  document,
  version: receipt.version,
  effectiveDate: typeof receipt.snapshot.effectiveDate === "string" ? receipt.snapshot.effectiveDate : null,
  demo: receipt.environment === "demo",
 };
}

export async function orderInvoiceDocument(orderId:string, { includePrintDetails = false } = {}):Promise<InvoiceDownloadData>{
 const {order,items}=await db.orders.getOrderWithItems(orderId);
 if(!order)throw new CheckoutError("Order not found.",404);
 const f=order.financial_snapshot;if(f)assertFinancialSnapshot(f);
 const variants = new Map(items.map(item => [item.checkout_metadata?.financial_line_index, item.variant_title_snapshot]));
 const invoiceItems = f ? f.lines.map(line => ({
  id:`${order.id}-${line.index}`, name:line.name, sku:line.sku||undefined, variant:variants.get(line.index)||undefined,
  price:line.unitPrice, quantity:line.quantity,
 })) : await Promise.all(items.map(async item => {
  const product = includePrintDetails && item.product_id && (!item.product_title_snapshot || !item.sku_snapshot)
    ? await db.products.findById(item.product_id) : null;
  return {id:item.id, name:item.product_title_snapshot||product?.name||"Historical order item",
   sku:item.sku_snapshot||product?.sku||undefined, variant:item.variant_title_snapshot||undefined, price:item.unit_price, quantity:item.quantity};
 }));
 return {orderId:order.id,orderNumber:order.order_number,status:order.status,paidAt:order.paid_at,paymentId:order.payment_reference||undefined,paymentChannel:order.payment_method||undefined,createdAt:order.created_at,
 pickupCode:order.paid_at && order.fulfillment_type==="click_and_collect" && order.status==="ready_for_pickup" ? order.pickup_code : undefined,
 customer:{name:order.customer_name,email:order.customer_email,phone:order.customer_phone},fulfillmentMethod:order.fulfillment_type,shippingAddress:customerShippingAddress(order.shipping_address)||undefined,
 deliveryService:order.fulfillment_type==="delivery"?getOrderShippingMethod(order):undefined,items:invoiceItems,
 ...(includePrintDetails ? { warrantyTerms:savedWarranty(items) } : {}),
 financialSnapshot:customerFinancialSnapshot(f),subtotal:order.subtotal,assemblyFee:order.assembly_fee,discountAmount:order.discount_amount||0,shippingFee:order.shipping_fee,grandTotal:order.total};
}
