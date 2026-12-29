import "server-only";
import { auditActorId, auditIdentity, staffRpcCall, type AuditActor } from "@/lib/admin/audit";
import { randomUUID,createHash } from "crypto";
import { db,BaseRepository,Order,type FulfillmentItemRow } from "@/lib/db";
import { getServerSupabase } from "@/lib/db/client";
import { DatabaseError } from "@/lib/db/errors";
import { demoTransaction } from "@/lib/inventory/demoTransaction";
import { isDemoMode } from "@/lib/runtime/environment";
import { allocateDemoFulfillmentItem, OrderSerialError, shipmentSerialsRequired } from "@/lib/orders/serials";
import { TETHERA_WAREHOUSE_ORIGIN, isPlaceholderOriginContact } from "./biteship";
import { shippingConfig,ShippingError,shippingRequest,shipmentEvidence,retrieveShipment } from "./gateway";
import { declaredValue } from "./packages";
import { getCheckoutCourier } from "./orderCourier";
import { getInsuranceHandoff, shipmentInsuranceHandoff } from "./insuranceHandoff";
export type ShippingOperation={id:string;order_id:string;fulfillment_id:string;reference_id:string;provider_id?:string|null;request_key?:string|null;fingerprint?:string|null;environment:string;request:any;state:"creating"|"booked"|"review";shipment_status?:string|null;progress:number;evidence?:any;updated_at:string};
export const shippingOperations=new BaseRepository<ShippingOperation>("shipping_operations");
const events=new BaseRepository<any>("shipping_events"),costs=new BaseRepository<any>("shipping_carrier_costs");
const allocations = new BaseRepository<FulfillmentItemRow>("fulfillment_items");
async function rpc(name:string,args:Record<string,unknown>,actor?:AuditActor){
 const client=getServerSupabase();if(!client)throw new ShippingError("Persistent dispatch storage required.");
 try{const {data,error}=await client.rpc(...staffRpcCall(name,args,actor));if(error?.code==="PT409"&&error.message===shipmentSerialsRequired)throw new OrderSerialError(shipmentSerialsRequired);if(error)throw new DatabaseError(name,"shipping_operations",error.code);if(!data)throw new DatabaseError(name,"shipping_operations");return data;}catch(e){if(e instanceof DatabaseError||e instanceof OrderSerialError)throw e;throw new DatabaseError(name,"shipping_operations");}
}
function number(value:any,label:string,min=1,max=100000){if(typeof value!=="number"||!Number.isSafeInteger(value)||value<min||value>max)throw new ShippingError(`Invalid ${label}.`,409);return value;}
export function shippingSnapshot(order:Order){const info=order.courier_info as any;return {shipping_address:order.shipping_address??null,customer_name:order.customer_name,customer_email:order.customer_email,customer_phone:order.customer_phone,quote_items:info?.quote_items??null,quote_origin:info?.quote_origin??null,courier_company:info?.courier_company??null,service_code:info?.service_code??null};}
export async function dispatchPayload(order:Order,options:any={}){
 const info=order.courier_info as any,address=order.shipping_address;
 if(!address?.street || !address.city || !/^\d{5}$/.test(address.postalCode) || !order.customer_name || !order.customer_phone)throw new ShippingError("Complete saved delivery details are required.",409);
 const demo=isDemoMode();
 const selection=getCheckoutCourier(info);
 if(!selection)throw new ShippingError("This order needs a saved checkout courier and service before dispatch.",409);
 const {company,service}=selection;
 if((options.courierProvider!==undefined && options.courierProvider!==company) || (options.serviceCode!==undefined && options.serviceCode!==service))throw new ShippingError("Dispatch must use the courier and service selected at checkout.",409);
 if(!demo && ["gojek","grab"].includes(company))throw new ShippingError("The saved courier requires verified pickup and delivery coordinates. Review this order before booking.",409);
 if(!demo && options.deliveryType && options.deliveryType!=="now")throw new ShippingError("Scheduled dispatch is not supported by this booking workflow.",409);
 let items=info?.quote_items,origin=info?.quote_origin;
 if(demo && (!Array.isArray(items)||!items.length)){
  const details=await db.orders.getOrderWithItems(order.id);
  items=details.items.filter(i=>i.product_id).map(i=>({id:i.product_id,name:i.product_title_snapshot||"Demo component",price:i.unit_price,quantity:i.quantity,weightGrams:1500,dimensionsCm:{length:30,width:25,height:15}}));
 }
 if(demo && !origin)origin=TETHERA_WAREHOUSE_ORIGIN;
 if(!origin || !origin.contactName || !origin.contactPhone || !origin.address || !/^\d{5}$/.test(String(origin.postalCode)))throw new ShippingError("The saved shipping origin is missing. Reconciliation is required.",409);
 if(!demo && isPlaceholderOriginContact(origin.contactPhone, origin.contactEmail))throw new ShippingError("Warehouse dispatch origin uses a placeholder contact. Configure DISPATCH_ORIGIN_JSON before booking.",503);
 if(!Array.isArray(items)||!items.length||items.length>100)throw new ShippingError("The verified package manifest is missing.",409);
 if(demo && options.deliveryType==="scheduled" && (!/^\d{4}-\d{2}-\d{2}$/.test(options.deliveryDate||"") || !/^([01]\d|2[0-3]):[0-5]\d$/.test(options.deliveryTime||"")))throw new ShippingError("Valid demo pickup date and time required.",400);
 const packed=items.map((i:any)=>({name:String(i.name||"").slice(0,200),value:number(i.price,"declared value",0,9999999999),quantity:number(i.quantity??1,"package quantity",1,100),weight:number(i.weightGrams,"package weight"),length:number(i.dimensionsCm?.length,"package length",1,300),width:number(i.dimensionsCm?.width,"package width",1,300),height:number(i.dimensionsCm?.height,"package height",1,300)}));
 const insurance=declaredValue(packed.map(item=>({price:item.value,quantity:item.quantity})));
 if(!demo && (insurance!==order.subtotal || info?.quote_insurance?.value!==insurance || !Number.isSafeInteger(info.quote_insurance.fee) || info.quote_insurance.fee<0))throw new ShippingError("The saved courier quote must cover the full value of the goods before booking.",409);
 if(!demo && options.packingConfirmed!==true)throw new ShippingError("Confirm that the parcel has been measured and packed before booking.",409);
 return {_snapshot:shippingSnapshot(order),_packing:{confirmed:options.packingConfirmed===true,handling:"fragile"},courier_insurance:insurance,origin_contact_name:origin.contactName,origin_contact_phone:origin.contactPhone,origin_address:origin.address,origin_postal_code:Number(origin.postalCode),origin_collection_method:"pickup",
  destination_contact_name:order.customer_name,destination_contact_phone:order.customer_phone,destination_contact_email:order.customer_email,destination_address:[address.street,address.unit,address.subdistrict,address.city,address.province].filter(Boolean).join(", "),destination_postal_code:Number(address.postalCode),destination_note:address.deliveryNotes||"",
  courier_company:company,courier_type:service.startsWith(company+"-")?service.slice(company.length+1):service,delivery_type:demo&&options.deliveryType==="scheduled"?"scheduled":"now",...(demo&&options.deliveryType==="scheduled"?{delivery_date:options.deliveryDate,delivery_time:options.deliveryTime}:{}),items:packed};
}
export async function prepareDispatch(orderId:string,options:any,actor:AuditActor){
 const order=await db.orders.findById(orderId);if(!order)throw new ShippingError("Order not found.",404);
 const payload=await dispatchPayload(order,options),environment=isDemoMode()?"demo":shippingConfig().mode;
 if(!isDemoMode() && process.env.BITESHIP_ORIGIN_CONFIRMED!=="true")throw new ShippingError("Warehouse origin must be confirmed before booking.");
 if(!isDemoMode())return rpc("prepare_shipping_dispatch",{p_order_id:orderId,p_request:payload,p_environment:environment,p_actor:auditActorId(actor)},actor);
 return demoTransaction(async()=>{
  const fresh=await db.orders.findById(orderId),prior=await shippingOperations.findOne({order_id:orderId});
  if(prior?.request_key)throw new ShippingError("Use the individual parcel operations for this order.",409);
  if(prior){const {reference_id:_,...previous}=prior.request;if(JSON.stringify(previous)!==JSON.stringify(payload))throw new ShippingError("Dispatch request conflicts with the existing operation.",409);return {success:true,may_create:false,operation:prior};}
  if(!fresh?.paid_at || fresh.fulfillment_type!=="delivery" || !["ready_for_dispatch","finding_courier","courier_failed","courier_rejected"].includes(fresh.status))throw new ShippingError("Order must be paid and delivery-ready before dispatch.",409);
  if((await new BaseRepository<any>("payment_attempts").findMany({order_id:orderId,state:"review"})).length)throw new ShippingError("Payment requires reconciliation before shipping.",409);
  if((await new BaseRepository<any>("refund_operations").findMany({order_id:orderId})).length || (await new BaseRepository<any>("return_receipts").findMany({order_id:orderId})).length)throw new ShippingError("Refunded or returned goods need fulfillment review before any new shipment.",409);
  if(JSON.stringify(shippingSnapshot(fresh))!==JSON.stringify(payload._snapshot))throw new ShippingError("Shipping details changed before booking.",409);
  if((await db.fulfillments.findMany({order_id:orderId})).length || fresh.courier_info?.biteship_order_id)throw new ShippingError("Existing shipment requires reconciliation.",409);
  const physical=(await db.orders.getOrderWithItems(orderId)).items.filter(i=>i.product_id);if(!physical.length)throw new ShippingError("No physical order items.",409);
  const id=randomUUID(),fulfillment=await db.fulfillments.create({id:randomUUID(),order_id:orderId,fulfillment_number:"FUL-"+id,carrier:payload.courier_company,service_code:payload.courier_type,status:"processing",dispatched_by:auditActorId(actor)});
  for(const line of physical)await allocateDemoFulfillmentItem({fulfillment_id:fulfillment.id,order_item_id:line.id,quantity:line.quantity},line);
  const operation=await shippingOperations.create({id,order_id:orderId,fulfillment_id:fulfillment.id,reference_id:"SHIP-"+id,environment,request:{...payload,reference_id:"SHIP-"+id},state:"creating",progress:-1,updated_at:new Date().toISOString()});
  await db.auditLogs.log({...auditIdentity(actor,"FULFILLMENT_OPERATOR"),action:"DISPATCH_PREPARED",entity_type:"shipping_operation",entity_id:id,after_state:{order_id:orderId,status:operation.state}});
  return {success:true,may_create:true,operation};
 });
}
const closedShippingOrders = ["cancelled", "refunded", "partially_refunded", "collected", "finished", "completed", "delivered"];
const terminalCarrierStatuses = ["delivered", "cancelled", "rejected", "failed", "returned"];

export async function applyShipment(operation: ShippingOperation, evidence: any) {
  if (!isDemoMode()) return rpc("apply_shipping_evidence", { p_operation_id: operation.id, p_evidence: evidence });
  return demoTransaction(async () => {
    const fresh = (await shippingOperations.findById(operation.id))!;
    const order = (await db.orders.findById(fresh.order_id))!;
    if (evidence.reference_id !== fresh.reference_id || !evidence.provider_id ||
      (fresh.provider_id && evidence.provider_id !== fresh.provider_id)) {
      throw new ShippingError("Shipment identity mismatch.", 409);
    }
    const ranks: Record<string, number> = {
      confirmed: 0, scheduled: 0, allocated: 1, picking_up: 2, picked: 3, in_transit: 4, dropping_off: 5,
      delivered: 6, cancelled: 7, rejected: 7, failed: 7, returned: 7,
    };
    const rank = Object.hasOwn(ranks, evidence.status) ? ranks[evidence.status] : undefined;
    if (rank === undefined) throw new ShippingError("Unsupported shipment status.", 409);
    const key = createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
    if (await events.findOne({ operation_id: fresh.id, event_key: key })) return { success: true, replayed: true, operation: fresh, order };
    const now = new Date().toISOString();
    await events.create({ operation_id: fresh.id, event_key: key, evidence, created_at: now });
    if (evidence.carrier_cost != null && !await costs.findOne({ operation_id: fresh.id, carrier_cost: evidence.carrier_cost })) {
      await costs.create({ operation_id: fresh.id, carrier_cost: evidence.carrier_cost, created_at: now });
    }

    const terminal = terminalCarrierStatuses.includes(fresh.shipment_status ?? "");
    if (rank < fresh.progress || (terminal && evidence.status !== fresh.shipment_status)) {
      return { success: true, replayed: false, operation: fresh, order };
    }
    const blockedOrder = !order.paid_at || closedShippingOrders.includes(order.status);
    if (blockedOrder && !terminal) {
      const updated = await shippingOperations.update(fresh.id, { state: "review", provider_id: evidence.provider_id, evidence, updated_at: now });
      return { success: true, review: true, operation: updated, order };
    }

    const fulfillment = (await db.fulfillments.findById(fresh.fulfillment_id))!;
    const packageSnapshot = fulfillment.package_snapshot;
    const expected = fresh.request.courier_insurance ?? null;
    const confirmed = evidence.insured_value ?? packageSnapshot?.insurance_confirmed ?? null;
    const shippedAt = fulfillment.shipped_at ?? (rank >= 3 && rank <= 6 ? now : null);
    const pickedUp = Boolean(shippedAt) || ["shipped", "in_transit", "delivered"].includes(fulfillment.status);
    const handoff = shipmentInsuranceHandoff(evidence.status, pickedUp, expected, confirmed);
    const updated = await shippingOperations.update(fresh.id, {
      state: rank === 7 || handoff || blockedOrder ? "review" : "booked", provider_id: evidence.provider_id,
      evidence, progress: rank, shipment_status: evidence.status, updated_at: now,
    });
    await db.fulfillments.update(fresh.fulfillment_id, {
      waybill_id: evidence.waybill_id ?? fulfillment.waybill_id ?? null,
      tracking_url: evidence.tracking_url ?? fulfillment.tracking_url ?? null,
      status: rank === 6 ? "delivered" : rank === 7 ? "failed" : rank >= 3 ? "shipped" : "processing",
      shipped_at: shippedAt,
      delivered_at: fulfillment.delivered_at ?? (rank === 6 ? now : null),
      package_snapshot: {
        ...packageSnapshot, insurance_requested: expected, insurance_confirmed: confirmed,
        insurance_fee: evidence.insurance_fee ?? packageSnapshot?.insurance_fee ?? null,
        insurance_status: expected > 0 && expected === confirmed ? "confirmed" : "review",
        insurance_handoff: handoff,
        insurance_incident_at: packageSnapshot?.insurance_incident_at ?? (handoff === "pickup_review" ? now : null),
      },
      updated_at: now,
    });
    const courier = {
      ...order.courier_info, provider: "biteship" as const, biteship_order_id: evidence.provider_id,
      status: evidence.status, dispatched_at: order.courier_info?.dispatched_at ?? (!handoff ? shippedAt ?? undefined : undefined),
      ...Object.fromEntries(["waybill_id", "tracking_id", "tracking_url", "driver_name", "driver_phone", "vehicle_plate"]
        .filter(key => evidence[key] != null).map(key => [key, evidence[key]])),
    } as NonNullable<Order["courier_info"]>;
    const changed = await updateDemoShippingProgress(order, courier);
    return { success: true, replayed: false, operation: updated, order: changed };
  });
}

async function updateDemoShippingProgress(order: Order, courier: NonNullable<Order["courier_info"]>) {
  const shipments = await db.fulfillments.findMany({ order_id: order.id });
  const handoffs = shipments.map(fulfillment => getInsuranceHandoff(fulfillment.package_snapshot));
  courier.insurance_handoff = handoffs.includes("pickup_review") ? "pickup_review" : handoffs.includes("hold") ? "hold" : null;
  if (!order.paid_at || closedShippingOrders.includes(order.status)) return db.orders.updateStage(order.id, order.status, courier);
  if (courier.insurance_handoff) return db.orders.updateStage(order.id, "finding_courier", courier);

  const shipped = ["shipped", "in_transit", "delivered"];
  const rows = await allocations.findMany();
  const lines = (await db.orders.getOrderWithItems(order.id)).items.filter(line => line.product_id);
  const covers = (statuses: string[]) => {
    const matching = new Set(shipments.filter(fulfillment => statuses.includes(fulfillment.status)).map(fulfillment => fulfillment.id));
    return lines.length > 0 && lines.every(line => rows
      .filter(row => row.order_item_id === line.id && matching.has(row.fulfillment_id))
      .reduce((sum, row) => sum + row.quantity, 0) >= line.quantity);
  };
  const status = covers(["delivered"]) ? "delivery_arrived"
    : shipments.some(fulfillment => ["failed", "cancelled"].includes(fulfillment.status)) ? "courier_failed"
    : covers(shipped) ? "on_delivery"
    : shipments.some(fulfillment => shipped.includes(fulfillment.status)) ? "partially_fulfilled"
    : "finding_courier";
  return db.orders.updateStage(order.id, status, courier);
}

export async function reconcileShipment(operation:ShippingOperation,providerId?:string){
 if(!isDemoMode()&&operation.environment!==shippingConfig().mode)throw new ShippingError("Shipping environment mismatch.",409);
 const id=operation.provider_id||providerId;
 if(!id)throw new ShippingError("Dispatch outcome is unknown. Find its provider order ID before retrying; no second booking was sent.",409);
 if(isDemoMode()){if(!operation.evidence)throw new ShippingError("Demo operation has no provider evidence.",409);return applyShipment(operation,operation.evidence);}
 return applyShipment(operation,await retrieveShipment(id,operation.reference_id));
}
export async function dispatchOrder(orderId:string,options:any,actor:AuditActor){
 const prepared=await prepareDispatch(orderId,options,actor);if(!prepared.success)throw new ShippingError(prepared.error||"Dispatch is not eligible.",409);
 const operation=prepared.operation as ShippingOperation;
 if(!prepared.may_create)return reconcileShipment(operation,options.biteshipOrderId);
 return bookPreparedShipment(operation);
}
export async function bookPreparedShipment(operation:ShippingOperation){
 const items=operation.request.items;
 if(!Array.isArray(items)||operation.request.courier_insurance!==declaredValue(items.map(item=>({price:item.value,quantity:item.quantity}))))throw new ShippingError("Full-value insurance is required before a courier can be booked.",409);
 if(isDemoMode())return applyShipment(operation,shipmentEvidence({success:true,id:"demo-"+operation.id,reference_id:operation.reference_id,status:"allocated",courier:{waybill_id:"DEMO-"+operation.id,tracking_id:"DEMO-TRACK-"+operation.id,insurance:{amount:operation.request.courier_insurance,fee:operation.request._quote?.insuranceFee??Math.ceil(operation.request.courier_insurance*0.005)}},price:operation.request._quote?.price??0},operation.reference_id));
 const providerRequest=Object.fromEntries(Object.entries(operation.request).filter(([key])=>!key.startsWith("_")));
 const evidence=shipmentEvidence(await shippingRequest("/orders",providerRequest),operation.reference_id);
 return applyShipment(operation,evidence);
}
export async function reconcileShipping(limit = 50) {
  const client = getServerSupabase();
  if (!client) return [];
  shippingConfig();
  const { data, error } = await client.rpc("shipping_reconciliation_candidates", { p_limit: limit });
  if (error) throw new DatabaseError("reconcileShipping", "shipping_operations", error.code);

  const results: { id: string; success: boolean; state?: ShippingOperation["state"] }[] = [];
  for (const operation of (data ?? []) as ShippingOperation[]) {
    try {
      const result = await reconcileShipment(operation);
      results.push({ id: operation.id, success: true, state: result.operation?.state });
    } catch {
      results.push({ id: operation.id, success: false });
    }
    const touched = await client.from("shipping_operations").update({ updated_at: new Date().toISOString() }).eq("id", operation.id);
    if (touched.error) throw new DatabaseError("shippingCheckpoint", "shipping_operations", touched.error.code);
  }
  return results;
}
