"use client";
import { AdminThemeToggle } from "@/components/admin/AdminTheme";
import { RevertOrderButton } from "@/components/admin/RevertOrderButton";

import { OrderDispatchDialog } from "@/components/admin/OrderDispatchDialog";
import { OrderShipmentHistory } from "@/components/admin/OrderShipmentHistory";
import { getInsuranceHandoff, INSURANCE_HANDOFF_LABELS, INSURANCE_HANDOFF_MESSAGES } from "@/lib/shipping/insuranceHandoff";
import { OrderSerialsPanel } from "@/components/admin/OrderSerialsPanel";
import { OrderReturnsPanel } from "@/components/admin/OrderReturnsPanel";
import { FinancialSummary } from "@/components/orders/FinancialSummary";
import { getOrderShippingMethod } from "@/lib/shipping/orderCourier";
import React, { useState, useEffect, useMemo, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  AlertCircle,
  Truck,
  Package,
  User,
  MapPin,
  Phone,
  Mail,
  Copy,
  ExternalLink,
  RotateCcw,
  Printer,
  ShieldCheck,
  Send,
  ArrowRight,
  Check,
  CreditCard,
  MessageSquare,
  Lock,
  ChevronRight,
  Save,
  AlertTriangle,
} from "lucide-react";
import { useAdminStore } from "@/lib/store/useAdminStore";
import { formatRupiah } from "@/lib/utils/currency";
import {
  getOrderWorkflowStages,
  getWorkflowStageIndex,
  canCancelAwaitingPayment,
  canDispatchOrder,
  getStaffOrderStep,
  pickupReadyConfirmation,
} from "@/lib/utils/orderWorkflow";
import { getStatusBadge } from "@/components/admin/FluxOverviewTab";

export default function ExclusiveOrderPage() {
  const params = useParams();
  const router = useRouter();
  const orderId = String(params?.id || "");

  const {
    user,
    token,
    isAuthenticated,
    login,
    initSession,
  } = useAdminStore();

  const [order, setOrder] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showDispatch, setShowDispatch] = useState(false);
  const [demoShipping, setDemoShipping] = useState(false);
  const [shipmentVersion, setShipmentVersion] = useState(0);

  // Editable fields
  const [internalNotes, setInternalNotes] = useState("");
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [pickupCode, setPickupCode] = useState("");
  const [pickupError, setPickupError] = useState("");

  // Cancellation modal
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("Out of stock in warehouse");
  const [customCancelReason, setCustomCancelReason] = useState("");
  const [isCancelling, setIsCancelling] = useState(false);

  // Login form if unauthenticated
  const [loginId, setLoginId] = useState("");
  const [loginPass, setLoginPass] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Initialize session on mount
  useEffect(() => {
    initSession();
  }, [initSession]);

  useEffect(() => {
    fetch("/api/auth/environment").then(response => response.json())
      .then(environment => setDemoShipping(environment.demo === true)).catch(() => {});
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  }, []);

  const copyToClipboard = (text: string, fieldName: string) => {
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedField(fieldName);
      showToast(`Copied ${fieldName} to clipboard`);
      setTimeout(() => setCopiedField(null), 2000);
    }
  };

  // Fetch Order Details
  const fetchOrder = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    try {
      const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetch(`/api/admin/orders/${orderId}`, { headers });
      const data = await res.json();

      if (res.ok && data.success && data.order) {
        setOrder(data.order);
        setInternalNotes(data.order.notes || "");
      } else {
        // Try fallback to list endpoint with query parameter
        const fallbackRes = await fetch(`/api/admin/orders?id=${orderId}`, { headers });
        const fallbackData = await fallbackRes.json();
        if (fallbackRes.ok && fallbackData.success && fallbackData.order) {
          setOrder(fallbackData.order);
          setInternalNotes(fallbackData.order.notes || "");
        } else {
          setError(data.error || fallbackData.error || "Order not found");
        }
      }
    } catch (err: any) {
      setError(err.message || "Failed to load order data");
    } finally {
      setLoading(false);
    }
  }, [orderId, token]);

  useEffect(() => {
    fetchOrder();
  }, [fetchOrder]);

  // Handle stage transition
  const handleUpdateStatus = async (nextStatus: string, code?: string) => {
    if (!orderId || !order || isUpdatingStatus) return;
    if (nextStatus === "ready_for_pickup" && !window.confirm(pickupReadyConfirmation)) return;
    setPickupError("");
    setIsUpdatingStatus(true);
    try {
      const headers: HeadersInit = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      const res = await fetch(`/api/admin/orders/${orderId}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ nextStatus, expectedStatus: order.status, pickupCode: code }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        setOrder((prev: any) => ({ ...prev, ...data.order }));
        setPickupCode("");
        showToast(data.message || `Order transitioned to ${nextStatus}`);
      } else {
        if (nextStatus === "collected") setPickupError(data.error || "Could not verify the pickup code.");
        else alert(data.error || "Failed to update order status");
        if (res.status === 409 && data.code !== "SERIALS_REQUIRED") void fetchOrder();
      }
    } catch (err: any) {
      if (nextStatus === "collected") setPickupError(err.message || "Could not verify the pickup code.");
      else alert(err.message || "Error updating status");
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  // Handle Save Internal Notes
  const handleSaveNotes = async () => {
    if (!orderId) return;
    setIsSavingNotes(true);
    try {
      const headers: HeadersInit = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      const res = await fetch(`/api/admin/orders/${orderId}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ notes: internalNotes }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        showToast("Internal notes updated successfully.");
      } else {
        alert(data.error || "Failed to save notes");
      }
    } catch (err: any) {
      alert(err.message || "Error saving notes");
    } finally {
      setIsSavingNotes(false);
    }
  };

  // Handle Confirm Order Cancellation / Rejection
  const handleConfirmCancel = async () => {
    if (!orderId) return;
    setIsCancelling(true);
    try {
      const finalReason =
        cancelReason === "Other" && customCancelReason.trim()
          ? customCancelReason.trim()
          : cancelReason;

      const headers: HeadersInit = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      const res = await fetch(`/api/admin/orders/${orderId}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          nextStatus: "cancelled",
          expectedStatus: order.status,
          notes: `Cancellation reason: ${finalReason}`,
        }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        setOrder((prev: any) => ({
          ...prev,
          ...data.order,
        }));
        setShowCancelModal(false);
        showToast("Order cancelled and inventory released.");
      } else {
        alert(data.error || "Failed to cancel order");
        if (res.status === 409) { setShowCancelModal(false); void fetchOrder(); }
      }
    } catch (err: any) {
      alert(err.message || "Error cancelling order");
    } finally {
      setIsCancelling(false);
    }
  };

  // Handle Login if unauthenticated
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError(null);
    const res = await login(loginId, loginPass);
    setLoginLoading(false);
    if (res.success) {
      fetchOrder();
    } else {
      setLoginError(res.error || "Authentication failed");
    }
  };

  // Derived properties
  const statusBadge = order ? getStatusBadge(order.status) : null;
  const handoff = getInsuranceHandoff(order?.courier_info);
  const currentStageIndex = order ? getWorkflowStageIndex(order.status, order.fulfillment_type) : 0;
  const canWriteOrders = user?.role === "SUPER_ADMIN" || user?.role === "FULFILLMENT_OPERATOR";
  const nextStep = order && canWriteOrders ? getStaffOrderStep(order) : null;
  const canDispatch = canWriteOrders && order?.paid_at && order.fulfillment_type === "delivery" && !handoff && canDispatchOrder(order.status);
  const totalVal = order
    ? Number(order.total ?? order.total_amount ?? order.totalPrice) || 0
    : 0;
  const items = order ? order.items || order.order_items || [] : [];
  const address = order ? order.shipping_address || {} : {};
  const customerName = order
    ? order.customer_name || address.full_name || order.user?.name || "Customer"
    : "Customer";
  const customerPhone = order
    ? order.customer_phone || address.phone || order.user?.phone || ""
    : "";
  const waUrl = customerPhone
    ? `https://wa.me/${customerPhone.replace(/[^0-9]/g, "")}`
    : null;
  const fullAddressString = [
    address.street,
    address.unit,
    address.subdistrict,
    address.city,
    address.province,
    address.postalCode || address.postal_code,
    address.country || "Indonesia",
  ]
    .filter(Boolean)
    .join(", ");

  // Unauthenticated view
  if (!isAuthenticated && !loading) {
    return (
      <div className="min-h-screen bg-[#0A0B0E] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#12141A] border border-white/10 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-full bg-[#37baf2]/10 border border-[#37baf2]/20 flex items-center justify-center mx-auto text-[#37baf2]">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-black text-white">Administrator Clearance Required</h1>
            <p className="text-xs text-slate-400">
              Please sign in with administrator credentials to manage Order #{orderId}.
            </p>
          </div>

          {loginError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Admin Username or Email
              </label>
              <input
                type="text"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="admin"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-white text-xs focus:outline-none focus:ring-1 focus:ring-[#37baf2]"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Passcode
              </label>
              <input
                type="password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                placeholder="••••••••"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-white text-xs focus:outline-none focus:ring-1 focus:ring-[#37baf2]"
                required
              />
            </div>
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full min-h-[44px] rounded-xl bg-[#37baf2] hover:bg-[#52c6f5] text-[#0A0B0E] font-bold text-xs shadow-md shadow-[#37baf2]/20 transition-all flex items-center justify-center gap-2 flux-interactive-btn"
            >
              {loginLoading ? (
                <span>Verifying credentials...</span>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Authenticate Session</span>
                </>
              )}
            </button>
          </form>

          <div className="text-center pt-2 border-t border-white/5">
            <Link
              href="/admin"
              className="text-xs text-slate-400 hover:text-white transition-colors min-h-[44px] inline-flex items-center"
            >
              Return to Admin Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Loading state
  if (loading) {
    return (
      <div className="min-h-screen bg-[#0A0B0E] text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-4">
          <div className="w-10 h-10 border-2 border-[#37baf2] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-semibold text-slate-300">
            Loading exclusive order management workspace for #{orderId}...
          </p>
        </div>
      </div>
    );
  }

  // Error / Not found state
  if (error || !order) {
    return (
      <div className="min-h-screen bg-[#0A0B0E] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#12141A] border border-white/10 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5 text-center">
          <div className="w-12 h-12 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mx-auto text-rose-400">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-base font-black text-white">Order Not Found</h1>
            <p className="text-xs text-slate-400 mt-1">
              Could not retrieve order details for ID: <span className="text-white font-bold">{orderId}</span>
            </p>
            {error && (
              <p className="text-[11px] text-rose-400 mt-2 bg-rose-500/10 rounded p-2">
                {error}
              </p>
            )}
          </div>
          <div className="flex items-center justify-center gap-3 pt-2">
            <Link
              href="/admin?tab=orders"
              className="min-h-[44px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white inline-flex items-center gap-2 flux-interactive-btn"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Orders Tab</span>
            </Link>
            <button
              type="button"
              onClick={fetchOrder}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#37baf2] hover:bg-[#52c6f5] text-[#0A0B0E] font-bold text-xs inline-flex items-center gap-2 flux-interactive-btn"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry Load</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0B0E] text-slate-100 antialiased pb-20">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-[#161B22] border border-[#37baf2]/40 text-white text-xs font-semibold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2.5 flux-animate-fade flux-animate-slide-up">
          <CheckCircle2 className="w-4 h-4 text-[#37baf2]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Main Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
        {/* Navigation Breadcrumb Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Link
              href="/admin?tab=orders"
              className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 text-slate-200 hover:text-white inline-flex items-center gap-2 font-semibold transition-all flux-interactive-btn"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to All Orders</span>
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-slate-300">Order Management</span>
            <span aria-hidden="true">/</span>
            <span aria-current="page" className="text-white font-bold">#{order.order_number || order.id}</span>
          </div>

          <div className="flex items-center gap-2">
            <AdminThemeToggle />
            <a
              href={`/api/admin/orders/${encodeURIComponent(order.id)}/invoice`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 hover:text-white inline-flex items-center gap-1.5 transition-colors flux-interactive-btn"
              title="Open printable invoice"
            >
              <Printer className="w-3.5 h-3.5 text-slate-400" />
              <span>Print Invoice</span>
            </a>
            <button
              type="button"
              onClick={fetchOrder}
              className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 hover:text-white inline-flex items-center gap-1.5 transition-colors flux-interactive-btn"
              title="Refresh order state"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
              <span>Refresh</span>
            </button>
            {canWriteOrders && canCancelAwaitingPayment(order) && (
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors flux-interactive-btn"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Cancel Order</span>
              </button>
            )}
          </div>
        </div>

        {/* Top Order Hero Card */}
        <div className="admin-gradient-panel admin-order-workflow rounded-2xl border border-white/10 p-5 sm:p-6 shadow-xl space-y-4 flux-card-hover flux-animate-slide-up">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/5 pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-3">
                <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                  Order #{order.order_number || order.id}
                </h1>
                <button
                  type="button"
                  onClick={() => copyToClipboard(String(order.id), "Order ID")}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors min-h-[44px] min-w-[44px] inline-flex items-center justify-center"
                  title="Copy Full ID"
                  aria-label="Copy Full ID"
                >
                  <Copy className="w-4 h-4" />
                </button>
                {statusBadge && (
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${statusBadge.classes}`}
                  >
                    <span className={`w-2 h-2 rounded-full ${statusBadge.dotColor}`} />
                    <span>{handoff ? INSURANCE_HANDOFF_LABELS[handoff] : statusBadge.label}</span>
                  </span>
                )}
              </div>
              {handoff && <p role="alert" className="admin-delivery-instructions mt-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-2 text-sm text-amber-300">{INSURANCE_HANDOFF_MESSAGES[handoff]}</p>}
              <p className="text-xs text-slate-400">
                Created on{" "}
                {new Date(order.created_at || order.createdAt || Date.now()).toLocaleDateString(
                  "en-US",
                  {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  }
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="text-right">
                <div className="text-[11px] text-slate-400 font-medium">Grand Total</div>
                <div className="text-xl sm:text-2xl font-black text-[#37baf2]">
                  {formatRupiah(totalVal)}
                </div>
              </div>

              {user?.role === "SUPER_ADMIN" && <RevertOrderButton order={order} onReverted={() => { void fetchOrder(); }} />}
              {canDispatch && (
                <button type="button" onClick={() => setShowDispatch(true)}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#37baf2] px-4 text-sm font-semibold text-[#0A0B0E] hover:bg-[#52c6f5]">
                  <Truck className="h-4 w-4" /> Find Courier &amp; Dispatch
                </button>
              )}
              {nextStep && nextStep.nextStatus !== "collected" && (
                <button
                  type="button"
                  onClick={() => handleUpdateStatus(nextStep.nextStatus)}
                  disabled={isUpdatingStatus}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#37baf2] hover:bg-[#52c6f5] text-[#0A0B0E] font-black text-xs inline-flex items-center gap-2 shadow-lg shadow-[#37baf2]/20 transition-all active:scale-95 flux-interactive-btn"
                >
                  {isUpdatingStatus ? (
                    <span>Transitioning...</span>
                  ) : (
                    <>
                      <span>Advance to: {nextStep.nextActionLabel}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Interactive Fulfillment Workflow Stepper */}
          <div className="pt-2 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold uppercase tracking-wider text-slate-300">
                Fulfillment Workflow Pipeline
              </span>
            </div>

            {/* Stepper Node Bar */}
            <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 ${order.fulfillment_type === "click_and_collect" ? "lg:grid-cols-5" : "lg:grid-cols-7"}`}>
              {getOrderWorkflowStages(order.fulfillment_type).map((stg, idx) => {
                const isPassed = currentStageIndex > idx && order.status !== "cancelled";
                const isCurrent = currentStageIndex === idx && order.status !== "cancelled";
                const isPending = currentStageIndex < idx || order.status === "cancelled";

                return (
                  <div
                    key={stg.key}
                    aria-current={isCurrent ? "step" : undefined}
                    data-workflow-state={isCurrent ? "current" : isPassed ? "passed" : "pending"}
                    className={`admin-workflow-step p-3 rounded-xl border text-xs ${
                      isCurrent
                        ? "bg-[#37baf2]/10 border-[#37baf2] shadow-md shadow-[#37baf2]/10"
                        : isPassed
                        ? "bg-emerald-500/10 border-emerald-500/20 text-slate-300"
                        : "bg-white/[0.02] border-white/5 text-slate-400 opacity-60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1.5">
                      <span className="text-[10px] font-bold text-slate-500">0{idx + 1}</span>
                      {isPassed ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : isCurrent ? (
                        <span className="w-2 h-2 rounded-full bg-[#37baf2] animate-ping" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-slate-600" />
                      )}
                    </div>
                    <div
                      className={`font-bold truncate text-[11px] ${
                        isCurrent ? "text-white" : isPassed ? "text-emerald-300" : "text-slate-400"
                      }`}
                    >
                      {stg.label}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Main Content 2-Column Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Column (2 Cols on lg): Items, Financials & Payment */}
          <div className="lg:col-span-2 space-y-6">
            {/* Ordered Items Breakdown */}
            <div className="bg-[#12141A] rounded-2xl border border-white/10 p-5 sm:p-6 shadow-xl space-y-4 flux-card-hover">
              <div className="flex items-center justify-between border-b border-white/5 pb-4">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#37baf2]" />
                  <h2 className="text-sm font-bold text-white tracking-tight uppercase">
                    Ordered Hardware Components ({items.length})
                  </h2>
                </div>
                <span className="text-xs text-slate-400">
                  Total items: {items.reduce((sum: number, it: any) => sum + (it.quantity || it.qty || 1), 0)}
                </span>
              </div>

              {items.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No line items attached to this order record.
                </div>
              ) : (
                <div className="divide-y divide-white/5">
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
                    const itemBrand = item.brand || item.product?.brand || "";
                    const itemSku = item.sku || item.product?.sku || "";

                    return (
                      <div
                        key={idx}
                        className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-12 h-12 rounded-xl bg-white/5 border border-white/10 relative overflow-hidden shrink-0 flex items-center justify-center">
                            {itemImg ? (
                              <Image
                                src={itemImg}
                                alt={itemName}
                                fill
                                className="object-cover"
                                sizes="48px"
                              />
                            ) : (
                              <Package className="w-6 h-6 text-slate-500" />
                            )}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-bold text-white text-sm truncate">{itemName}</div>
                            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
                              {itemBrand && <span className="text-[#37baf2] font-semibold">{itemBrand}</span>}
                              {itemSku && <span>SKU: {itemSku}</span>}
                              <span>•</span>
                              <span>Unit: {formatRupiah(itemPrice)}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-6 shrink-0">
                          <div className="text-slate-400 text-xs">
                            Qty: <span className="text-white font-bold">{itemQty}</span>
                          </div>
                          <div className="text-right font-black text-white text-sm">
                            {formatRupiah(itemPrice * itemQty)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Financial Summary & Breakdown */}
            <div className="bg-[#12141A] rounded-2xl border border-white/10 p-5 sm:p-6 shadow-xl space-y-4 flux-card-hover">
              <div className="flex items-center gap-2 border-b border-white/5 pb-4">
                <CreditCard className="w-4 h-4 text-purple-400" />
                <h2 className="text-sm font-bold text-white tracking-tight uppercase">
                  Financial Breakdown &amp; Transaction Details
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <FinancialSummary order={order}/>

                {/* Gateway Details */}
                <div className="bg-white/[0.02] border border-white/5 rounded-xl p-4 space-y-2 text-xs">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Payment Gateway Info
                  </div>
                  <div className="flex items-center justify-between text-slate-300">
                    <span>Payment Channel:</span>
                    <span className="font-bold text-white">{order.payment_method || "Midtrans Online"}</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-300">
                    <span>Gateway Reference:</span>
                    <span className="font-semibold text-slate-200">
                      {order.payment_reference || "N/A"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-300">
                    <span>Fulfillment:</span>
                    <span className="font-semibold text-white text-right">
                      {getOrderShippingMethod(order)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-300">
                    <span>Payment Settlement:</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                      Settled / Paid
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column (1 Col on lg): Customer, Logistics, Internal Notes */}
          <div className="space-y-6">
            {/* Customer Profile Card */}
            <div className="bg-[#12141A] rounded-2xl border border-white/10 p-5 shadow-xl space-y-4 flux-card-hover">
              <div className="flex items-center gap-2 border-b border-white/5 pb-3">
                <User className="w-4 h-4 text-[#37baf2]" />
                <h2 className="text-sm font-bold text-white tracking-tight uppercase">
                  Customer Profile
                </h2>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="font-bold text-white text-sm">{customerName}</div>
                  <div className="text-slate-400 text-[11px]">
                    Customer ID: {order.customer_id || "Guest"}
                  </div>
                </div>

                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center gap-2 text-slate-300">
                    <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <a
                      href={`mailto:${order.customer_email || order.user?.email || ""}`}
                      className="hover:text-[#37baf2] truncate transition-colors"
                    >
                      {order.customer_email || order.user?.email || "No email on record"}
                    </a>
                  </div>

                  {customerPhone && (
                    <div className="flex items-center gap-2 text-slate-300">
                      <Phone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <a
                        href={`tel:${customerPhone}`}
                        className="hover:text-[#37baf2] transition-colors"
                      >
                        {customerPhone}
                      </a>
                    </div>
                  )}
                </div>

                {waUrl && (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-400 font-bold text-xs inline-flex items-center justify-center gap-2 transition-colors flux-interactive-btn"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Message Customer on WhatsApp</span>
                  </a>
                )}

                {/* Delivery Address */}
                <div className="pt-3 border-t border-white/5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-slate-400 text-[11px] font-semibold">
                    <MapPin className="w-3.5 h-3.5 text-slate-500" />
                    <span>Shipping Address</span>
                  </div>
                  <div className="text-slate-300 text-[11px] leading-relaxed bg-white/[0.02] rounded-xl p-3 border border-white/5">
                    {fullAddressString || "No delivery address registered."}
                  </div>
                  {address.deliveryNotes && (
                    <div className="admin-delivery-instructions p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300/90 text-[11px]">
                      <span className="font-bold">Instructions: </span>
                      {address.deliveryNotes}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <OrderSerialsPanel key={order.id} orderId={order.id} orderStatus={order.status} canEdit={canWriteOrders} />

            {(canWriteOrders || user?.role === "SUPPORT_AGENT") &&
              <OrderReturnsPanel key={`returns-${order.id}`} order={order} canWrite={user?.role === "SUPER_ADMIN"} canInspect={canWriteOrders}
                onChanged={status => setOrder((current: any) => ({ ...current, status }))} />}

            {order.fulfillment_type === "delivery" && (
              <OrderShipmentHistory key={`${order.id}-${shipmentVersion}`} orderId={order.id} orderStatus={order.status} canDispatch={canWriteOrders}
                onChanged={(status, insurance_handoff) => setOrder((current: any) => ({
                  ...current, status, courier_info: { ...current.courier_info, insurance_handoff },
                }))} />
            )}

            {nextStep?.nextStatus === "collected" && (
              <form id="pickup-handoff" onSubmit={event => { event.preventDefault(); void handleUpdateStatus("collected", pickupCode); }}
                className="bg-[#12141A] rounded-2xl border border-white/10 p-5 space-y-3 scroll-mt-24">
                <h2 className="text-sm font-bold text-white">Confirm Pickup</h2>
                <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                  <p className="text-xs text-slate-300">Order pickup code</p>
                  <p className="mt-1 font-mono text-2xl font-semibold tracking-[0.25em] text-white">
                    {/^\d{4}$/.test(order.pickup_code ?? "") ? order.pickup_code : "Unavailable"}
                  </p>
                </div>
                <label className="block text-xs text-slate-300">
                  Customer pickup code
                  <input type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pickupCode}
                    onChange={event => { setPickupCode(event.target.value.replace(/\D/g, "")); setPickupError(""); }}
                    className="mt-2 w-full min-h-[44px] rounded-xl border border-white/10 bg-white/5 px-3 text-white" />
                </label>
                {pickupError && <p role="alert" className="text-xs text-rose-300">{pickupError}</p>}
                <button type="submit" disabled={isUpdatingStatus || pickupCode.length !== 4}
                  className="min-h-[44px] rounded-xl bg-[#37baf2] px-4 text-xs font-bold text-[#0A0B0E] disabled:opacity-40">
                  {isUpdatingStatus ? "Verifying?" : "Verify Code and Confirm Pickup"}
                </button>
              </form>
            )}

            {/* Internal Admin Notes Card */}
            <div className="bg-[#12141A] rounded-2xl border border-white/10 p-5 shadow-xl space-y-3 flux-card-hover">
              <div className="flex items-center justify-between border-b border-white/5 pb-3">
                <h2 className="text-sm font-bold text-white tracking-tight uppercase">
                  Internal Warehouse Notes
                </h2>
                <span className="text-[10px] text-slate-400">Admin only</span>
              </div>

              <textarea
                value={internalNotes}
                onChange={(e) => setInternalNotes(e.target.value)}
                rows={3}
                placeholder="Log internal assembly notes, inspection checklist, or customer special requests..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white text-xs placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-[#37baf2] resize-none"
              />

              <button
                type="button"
                onClick={handleSaveNotes}
                disabled={isSavingNotes}
                className="w-full min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-bold text-xs inline-flex items-center justify-center gap-2 transition-colors flux-interactive-btn"
              >
                <Save className="w-3.5 h-3.5 text-[#37baf2]" />
                <span>{isSavingNotes ? "Saving Notes..." : "Save Internal Notes"}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {showDispatch && (
        <OrderDispatchDialog order={order} demo={demoShipping} authToken={token} onClose={() => setShowDispatch(false)}
          onBooked={result => {
            if (!result.insuranceReview) showToast(result.message);
            setOrder((current: any) => ({ ...current, ...result.order }));
            setShipmentVersion(version => version + 1);
          }} />
      )}

      {/* Cancellation Modal */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm flux-animate-fade">
          <div className="bg-[#12141A] border border-white/10 rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl flux-animate-scale-up">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="w-10 h-10 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Cancel Order #{order.order_number || order.id}?</h3>
                <p className="text-xs text-slate-400">
                  This action marks the order as cancelled and releases any reserved warehouse inventory.
                </p>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Cancellation Reason
                </label>
                <select
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full min-h-[44px] bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:ring-1 focus:ring-rose-400"
                >
                  <option value="Out of stock in warehouse" className="bg-[#12141A] text-white">
                    Out of stock in warehouse
                  </option>
                  <option value="Customer requested cancellation" className="bg-[#12141A] text-white">
                    Customer requested cancellation
                  </option>
                  <option value="Payment verification failed" className="bg-[#12141A] text-white">
                    Payment verification failed
                  </option>
                  <option value="Delivery address unreachable" className="bg-[#12141A] text-white">
                    Delivery address unreachable
                  </option>
                  <option value="Other" className="bg-[#12141A] text-white">
                    Other (Specify below)
                  </option>
                </select>
              </div>

              {cancelReason === "Other" && (
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Specific Reason
                  </label>
                  <input
                    type="text"
                    value={customCancelReason}
                    onChange={(e) => setCustomCancelReason(e.target.value)}
                    placeholder="Enter reason..."
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-white text-xs focus:outline-none focus:ring-1 focus:ring-rose-400"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/5">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 font-bold text-xs flux-interactive-btn"
              >
                Keep Order
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={isCancelling}
                className="min-h-[44px] px-4 py-2 admin-filled-action rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold text-xs inline-flex items-center gap-2 shadow-lg shadow-rose-500/20 flux-interactive-btn"
              >
                {isCancelling ? "Cancelling..." : "Confirm Cancellation"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
