"use client";

import { FinancialSummary } from "@/components/orders/FinancialSummary";
import { getOrderShippingMethod } from "@/lib/shipping/orderCourier";
import React from "react";
import Image from "next/image";
import {
  X,
  Package,
  Truck,
  User,
  MapPin,
  Phone,
  Mail,
  Calendar,
  CheckCircle2,
  Clock,
  AlertCircle,
  Copy,
  ExternalLink,
  ChevronRight,
  ShieldCheck,
  Send,
  ArrowRight,
  Check,
} from "lucide-react";
import { formatRupiah } from "@/lib/utils/currency";
import {
  getOrderWorkflowStages,
  getWorkflowStageIndex,
  getStaffOrderStep,
  canDispatchOrder,
} from "@/lib/utils/orderWorkflow";
import { getStatusBadge } from "./FluxOverviewTab";
import { OrderShipmentHistory } from "./OrderShipmentHistory";
import { getInsuranceHandoff, INSURANCE_HANDOFF_LABELS, type InsuranceHandoff } from "@/lib/shipping/insuranceHandoff";
import { OrderReturnsPanel } from "./OrderReturnsPanel";
import { OrderSerialsPanel } from "./OrderSerialsPanel";
import { RevertOrderButton } from "./RevertOrderButton";

interface FluxOrderDrawerProps {
  order: any | null;
  onClose: () => void;
  onOpenDispatchModal: (order: any) => void;
  onUpdateStatus: (orderId: string, status: string, expectedStatus: string) => void;
  onSimulateWebhook?: (orderId: string, status: string) => void;
  canManageReturns?: boolean;
  canRevert?: boolean;
  onReverted?: () => void;
  canInspectReturns?: boolean;
  canReadReturns?: boolean;
  canDispatch?: boolean;
  onRefundStatus?: (orderId: string, status: string, handoff?: InsuranceHandoff | null) => void;
}

export function FluxOrderDrawer({
  order,
  onClose,
  onOpenDispatchModal,
  onUpdateStatus,
  onSimulateWebhook,
  canManageReturns,
  canRevert,
  onReverted,
  canInspectReturns,
  canReadReturns,
  canDispatch,
  onRefundStatus,
}: FluxOrderDrawerProps) {
  if (!order) return null;

  const totalAmount = Number(order.total ?? order.total_amount ?? order.totalPrice) || 0;
  const items = order.items || order.order_items || [];
  const status = (order.status || "pending").toLowerCase();
  const address = order.shipping_address || {};
  const customerName =
    order.customer_name || address.full_name || order.user?.name || "Customer";
  const badgeInfo = getStatusBadge(order.status);
  const handoff = getInsuranceHandoff(order.courier_info);
  const currentStageIndex = getWorkflowStageIndex(order.status, order.fulfillment_type);
  const workflowStages = getOrderWorkflowStages(order.fulfillment_type);
  const nextStep = getStaffOrderStep(order);
  const isCollection = order.fulfillment_type === "click_and_collect";
  const tracking = order.courier_info?.waybill_id || order.waybill_id || order.courier_info?.tracking_id || order.tracking_number;

  const copyToClipboard = (text: string) => {
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(text);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-sm transition-opacity flux-animate-fade"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Drawer Body */}
      <div className="relative w-full max-w-xl h-full bg-[#12141A] border-l border-white/10 shadow-2xl flex flex-col z-10 text-slate-100 flux-animate-slide-right">
        {/* Header */}
        <div className="p-5 border-b border-white/10 flex items-center justify-between gap-4 bg-[#0E1015]">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white">
                #{String(order.id).slice(-10)}
              </span>
              <span
                className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border uppercase tracking-wider ${badgeInfo.classes}`}
              >
                {badgeInfo.label}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Placed on{" "}
              {new Date(order.created_at || order.createdAt || Date.now()).toLocaleDateString(
                "en-US",
                {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                }
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/5 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
            aria-label="Close Order Details Drawer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6 scrollbar-thin scrollbar-thumb-white/10">
          {/* Fulfillment Workflow Stepper */}
          <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-3">
            {!order.paid_at && ["order_received", "pending_payment"].includes(order.status) && (
              <p className="text-sm text-amber-300">Awaiting payment confirmation. Fulfillment actions become available once payment is confirmed.</p>
            )}
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#37baf2]" />
                <span>Fulfillment Stage</span>
              </span>
              {nextStep && (
                <button
                  type="button"
                  onClick={() => onUpdateStatus(order.id, nextStep.nextStatus, order.status)}
                  className="text-xs font-bold text-[#37baf2] hover:text-white inline-flex items-center gap-1 transition-colors min-h-[44px] px-2.5 rounded-lg hover:bg-white/5"
                >
                  <span>Advance: {nextStep.nextActionLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Stepper Track */}
            <div className="pt-1">
              <div className={`grid gap-1 ${order.fulfillment_type === "click_and_collect" ? "grid-cols-5" : "grid-cols-7"}`}>
                {workflowStages.map((stage, idx) => {
                  const isCompleted = idx < currentStageIndex;
                  const isCurrent = idx === currentStageIndex;
                  return (
                    <div key={stage.key} aria-current={isCurrent ? "step" : undefined} className="flex flex-col items-center py-1">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold transition-all border ${
                          isCurrent
                            ? "bg-[#37baf2] text-[#0A0B0E] border-[#37baf2] shadow-md shadow-[#37baf2]/30 scale-105"
                            : isCompleted
                            ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                            : "bg-white/5 text-slate-400 border-white/10 group-hover/step:border-white/30"
                        }`}
                      >
                        {isCompleted ? <Check className="w-3.5 h-3.5" /> : idx + 1}
                      </div>
                      <span
                        className={`text-[9px] font-semibold mt-1.5 text-center leading-tight line-clamp-2 px-0.5 ${
                          isCurrent
                            ? "text-[#37baf2] font-bold"
                            : isCompleted
                            ? "text-slate-300"
                            : "text-slate-400"
                        }`}
                      >
                        {stage.shortLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Customer & Delivery Destination Card */}
          <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-300 uppercase tracking-wider">
              <span className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-[#37baf2]" />
                <span>Customer Profile</span>
              </span>
              <span className="text-[11px] text-slate-400 font-normal">
                {order.customer_email || order.user?.email || "No email"}
              </span>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-white text-sm">{customerName}</div>
              <div className="text-slate-300 flex items-center gap-2">
                <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>{order.customer_phone || address.phone || "No phone provided"}</span>
              </div>
              <div className="text-slate-300 flex items-start gap-2 pt-1">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span className="leading-relaxed">
                  {address.address_line1 || address.street || "Jakarta, Indonesia"}
                  {address.city ? `, ${address.city}` : ""}
                  {address.postal_code ? ` ${address.postal_code}` : ""}
                </span>
              </div>
            </div>
          </div>

          {/* Courier & Tracking Details */}
          <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-300 uppercase tracking-wider">
              <span className="flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5 text-emerald-400" />
                <span>{isCollection ? "Collection" : "Logistics & Courier"}</span>
              </span>
            </div>

            <div className="flex items-center justify-between text-xs">
              <div className="font-semibold text-white">{getOrderShippingMethod(order)}</div>

              {!isCollection && <div>
                <div className="text-slate-400 text-[11px]">Tracking Number</div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-white font-semibold">
                    {tracking || "Not assigned"}
                  </span>
                  {tracking && (
                    <button
                      type="button"
                      onClick={() => copyToClipboard(tracking)}
                      className="p-1 rounded text-slate-400 hover:text-white"
                      title="Copy Waybill"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>}
            </div>
          </div>

          {/* Line Items List */}
          <div className="space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Ordered Hardware Items ({items.length})
            </div>

            <div className="divide-y divide-white/5 rounded-xl border border-white/5 bg-white/[0.02] overflow-hidden">
              {items.map((item: any, idx: number) => {
                const itemName =
                  item.name ||
                  item.product_name ||
                  item.product?.name ||
                  item.products?.name ||
                  "Hardware Component";
                const itemQty = item.quantity || item.qty || 1;
                const itemPrice = Number(item.price) || Number(item.unit_price) || 0;

                const itemImg =
                  item.image ||
                  (Array.isArray(item.images) && item.images[0]) ||
                  item.image_url ||
                  (Array.isArray(item.product?.images) && item.product.images[0]) ||
                  "";

                return (
                  <div key={idx} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-white/5 border border-white/10 relative overflow-hidden shrink-0 flex items-center justify-center">
                        {itemImg ? (
                          <Image
                            src={itemImg}
                            alt={itemName}
                            fill
                            className="object-cover"
                            sizes="40px"
                          />
                        ) : (
                          <Package className="w-5 h-5 text-slate-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">{itemName}</div>
                        <div className="text-[11px] text-slate-400">
                          Qty: {itemQty} × {formatRupiah(itemPrice)}
                        </div>
                      </div>
                    </div>

                    <div className="text-right font-bold text-white shrink-0">
                      {formatRupiah(itemPrice * itemQty)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <OrderSerialsPanel key={"serials-"+order.id} orderId={order.id} orderStatus={order.status} canEdit={Boolean(canDispatch)} />
          {order.fulfillment_type==="delivery" && <OrderShipmentHistory key={order.id} orderId={order.id} orderStatus={order.status} canDispatch={Boolean(canDispatch)} onChanged={(status, handoff) => onRefundStatus?.(order.id, status, handoff)} />}
          {canReadReturns && <OrderReturnsPanel key={order.id} order={order} canWrite={Boolean(canManageReturns)}
            canInspect={Boolean(canInspectReturns)} onChanged={status=>onRefundStatus?.(order.id,status)} />}
          <div className="p-4 rounded-xl bg-white/5 border border-white/5 text-slate-300"><FinancialSummary order={order}/></div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-white/10 bg-[#0E1015] flex flex-wrap items-center justify-between gap-2.5">
          <span className="text-xs text-slate-400">{handoff ? INSURANCE_HANDOFF_LABELS[handoff] : badgeInfo.label}</span>

          <div className="flex items-center gap-2 flex-wrap">
            {canRevert && onReverted && <RevertOrderButton order={order} onReverted={onReverted} />}
            {onSimulateWebhook && order.courier_info?.biteship_order_id && <div className="flex flex-wrap gap-2">{[["in_transit","Demo: in transit"],["delivered","Demo: delivered"],["failed","Demo: failed"]].map(([value,label])=><button type="button" key={value} onClick={()=>onSimulateWebhook(order.id,value)} className="min-h-[44px] rounded-lg px-3 text-xs border border-cyan-700 text-cyan-300">{label}</button>)}</div>}
            {nextStep && (
              <button
                type="button"
                onClick={() => onUpdateStatus(order.id, nextStep.nextStatus, order.status)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#37baf2] hover:bg-[#52c6f5] text-[#0A0B0E] text-xs font-bold inline-flex items-center gap-1.5 shadow-md shadow-[#37baf2]/20 transition-all active:scale-95"
              >
                <span>{nextStep.nextActionLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            {(order.paid_at && order.fulfillment_type==="delivery" && !handoff && canDispatchOrder(order.status)) && (
              <button
                type="button"
                onClick={() => {
                  onOpenDispatchModal(order);
                  onClose();
                }}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold inline-flex items-center gap-2 border border-white/10 transition-all active:scale-95"
              >
                <Truck className="w-4 h-4 text-[#37baf2]" />
                <span>Find Courier</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
export default FluxOrderDrawer;
