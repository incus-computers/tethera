"use client";
import { AdminThemeToggle } from "@/components/admin/AdminTheme";

import { OrderDispatchDialog } from "@/components/admin/OrderDispatchDialog";
import { OrderShipmentHistory } from "@/components/admin/OrderShipmentHistory";
import { getInsuranceHandoff, INSURANCE_HANDOFF_LABELS, INSURANCE_HANDOFF_MESSAGES } from "@/lib/shipping/insuranceHandoff";
import { OrderSerialsPanel } from "@/components/admin/OrderSerialsPanel";
import { AdminOrderRefundPanel } from "@/components/admin/AdminOrderRefundPanel";
import { FinancialSummary } from "@/components/orders/FinancialSummary";
import { getOrderShippingMethod } from "@/lib/shipping/orderCourier";
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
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
  ChevronDown,
  ChevronRight,
  Save,
  AlertTriangle,
  MoreHorizontal,
  PauseCircle,
  PlayCircle,
  Banknote,
  Undo2,
  XCircle,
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

  // Overflow menu (...), Hold modal, Revert, and collapsible Refund section
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement | null>(null);
  const [isReverting, setIsReverting] = useState(false);
  const [showHoldModal, setShowHoldModal] = useState(false);
  const [holdReason, setHoldReason] = useState("Awaiting customer confirmation");
  const [customHoldReason, setCustomHoldReason] = useState("");
  const [isSavingHold, setIsSavingHold] = useState(false);
  const [showRefundPanel, setShowRefundPanel] = useState(false);

  useEffect(() => {
    if (!showActionsMenu) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setShowActionsMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowActionsMenu(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showActionsMenu]);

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

  // Handle Revert Last Workflow Advance (pipeline back step)
  const handleRevertStatus = async () => {
    if (!orderId || !order || isReverting) return;
    setShowActionsMenu(false);
    if (!window.confirm("Revert the last workflow advance? Any notifications already sent will remain delivered.")) {
      return;
    }
    setIsReverting(true);
    try {
      const headers: HeadersInit = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(order.id)}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ revert: true, expectedStatus: order.status }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await fetchOrder();
        showToast("Order reverted to previous workflow stage.");
      } else {
        alert(data.error || "Could not revert this order.");
      }
    } catch (err: any) {
      alert(err?.message || "Could not revert this order.");
    } finally {
      setIsReverting(false);
    }
  };

  // Parse hold state from internal notes ([ON HOLD] <reason>)
  const holdMatch = useMemo(() => {
    const text = String(order?.notes || "");
    const match = text.match(/^\[ON HOLD\]\s*(.+)$/m);
    return match ? match[1].trim() : null;
  }, [order?.notes]);

  const handleToggleHold = async (release: boolean) => {
    if (!orderId || !order || isSavingHold) return;
    setIsSavingHold(true);
    try {
      const existing = String(order.notes || "")
        .replace(/^\[ON HOLD\].*(\r?\n)?/m, "")
        .trim();
      const finalReason =
        holdReason === "Other" && customHoldReason.trim()
          ? customHoldReason.trim()
          : holdReason;
      const nextNotes = release
        ? existing
        : [`[ON HOLD] ${finalReason}`, existing].filter(Boolean).join("\n");

      const headers: HeadersInit = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(order.id)}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ notes: nextNotes }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOrder((prev: any) => ({ ...prev, notes: nextNotes }));
        setInternalNotes(nextNotes);
        setShowHoldModal(false);
        setShowActionsMenu(false);
        showToast(release ? "Order hold released." : `Order placed on hold: ${finalReason}`);
      } else {
        alert(data.error || "Could not update order hold status.");
      }
    } catch (err: any) {
      alert(err?.message || "Error updating order hold status.");
    } finally {
      setIsSavingHold(false);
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

      {/* Main Unified Workspace */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        <div className="bg-[#12141A] rounded-2xl border border-white/10 shadow-xl overflow-hidden divide-y divide-white/5 flux-animate-fade flux-animate-slide-up">
          {/* Navigation Breadcrumb Bar */}
          <div className="px-5 sm:px-6 py-3.5 bg-white/[0.015] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Link
                href="/admin?tab=orders"
                className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 hover:text-white inline-flex items-center gap-2 font-semibold transition-all flux-interactive-btn"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to All Orders</span>
              </Link>
              <span aria-hidden="true">/</span>
              <span className="text-slate-300">Order Management</span>
              <span aria-hidden="true">/</span>
              <span aria-current="page" className="text-white font-bold">#{order.order_number || order.id}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
            </div>
          </div>

          {/* Order Header & Compact Horizontal Fulfillment Pipeline */}
          <div className="admin-order-workflow p-5 sm:p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/5 pb-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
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
                  {holdMatch && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border bg-amber-500/15 text-amber-300 border-amber-500/30">
                      <PauseCircle className="w-3.5 h-3.5" />
                      <span>On Hold</span>
                    </span>
                  )}
                </div>
                {holdMatch && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-amber-300">
                    <span>
                      <strong>Hold reason:</strong> {holdMatch}
                    </span>
                    {canWriteOrders && (
                      <button
                        type="button"
                        disabled={isSavingHold}
                        onClick={() => void handleToggleHold(true)}
                        className="underline font-semibold text-amber-200 hover:text-white cursor-pointer"
                      >
                        Release Hold
                      </button>
                    )}
                  </div>
                )}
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

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="text-right mr-1">
                  <div className="text-[11px] text-slate-400 font-medium">Grand Total</div>
                  <div className="text-xl sm:text-2xl font-black text-[#37baf2]">
                    {formatRupiah(totalVal)}
                  </div>
                </div>

                {canDispatch && (
                  <button
                    type="button"
                    disabled={Boolean(holdMatch)}
                    onClick={() => setShowDispatch(true)}
                    title={holdMatch ? "Release order hold before dispatching" : undefined}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#37baf2] px-4 text-sm font-semibold text-[#0A0B0E] hover:bg-[#52c6f5] disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Truck className="h-4 w-4" /> Find Courier &amp; Dispatch
                  </button>
                )}
                {nextStep && nextStep.nextStatus !== "collected" && (
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(nextStep.nextStatus)}
                    disabled={isUpdatingStatus || Boolean(holdMatch)}
                    title={holdMatch ? "Release order hold before advancing workflow" : undefined}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#37baf2] hover:bg-[#52c6f5] text-[#0A0B0E] font-black text-xs inline-flex items-center gap-2 shadow-lg shadow-[#37baf2]/20 transition-all active:scale-95 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed flux-interactive-btn"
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

                {/* Overflow Actions Menu (...) for Revert, Hold, Cancel */}
                {canWriteOrders && (
                  <div ref={actionsMenuRef} className="relative">
                    <button
                      type="button"
                      aria-label="More order actions"
                      aria-expanded={showActionsMenu}
                      aria-haspopup="menu"
                      onClick={() => setShowActionsMenu((prev) => !prev)}
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>

                    {showActionsMenu && (
                      <div
                        role="menu"
                        className="absolute right-0 mt-2 w-64 rounded-xl border border-white/15 bg-[#161922] shadow-2xl py-1.5 z-40 text-xs flux-animate-fade"
                      >
                        {/* Revert Last Step */}
                        {(() => {
                          const canRevertNow =
                            user?.role === "SUPER_ADMIN" &&
                            ["finding_stock", "testing_bench", "ready_for_pickup", "ready_for_dispatch"].includes(
                              order.status
                            );
                          return (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={!canRevertNow || isReverting}
                              onClick={() => void handleRevertStatus()}
                              className="w-full min-h-[44px] px-3.5 py-2 text-left flex items-start gap-2.5 hover:bg-white/5 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed transition-colors"
                            >
                              <Undo2 className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                              <div>
                                <div className="font-semibold text-white">
                                  {isReverting ? "Reverting..." : "Revert Last Step"}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {canRevertNow
                                    ? "Move pipeline back to previous stage"
                                    : user?.role !== "SUPER_ADMIN"
                                    ? "Super Admin only"
                                    : "No reversible advance at this stage"}
                                </div>
                              </div>
                            </button>
                          );
                        })()}

                        {/* Hold / Release Hold */}
                        {!["cancelled", "refunded", "finished", "completed", "collected"].includes(order.status) && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={isSavingHold}
                            onClick={() => {
                              if (holdMatch) {
                                void handleToggleHold(true);
                              } else {
                                setShowActionsMenu(false);
                                setShowHoldModal(true);
                              }
                            }}
                            className="w-full min-h-[44px] px-3.5 py-2 text-left flex items-start gap-2.5 hover:bg-white/5 disabled:opacity-45 cursor-pointer transition-colors"
                          >
                            {holdMatch ? (
                              <PlayCircle className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                            ) : (
                              <PauseCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                            )}
                            <div>
                              <div className="font-semibold text-white">
                                {holdMatch ? "Release Order Hold" : "Hold Order"}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {holdMatch
                                  ? "Resume normal fulfillment advances"
                                  : "Pause fulfillment with a hold reason"}
                              </div>
                            </div>
                          </button>
                        )}

                        <div className="my-1 border-t border-white/10" />

                        {/* Cancel Order */}
                        {(() => {
                          const canCancelNow = canCancelAwaitingPayment(order);
                          return (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={!canCancelNow}
                              onClick={() => {
                                setShowActionsMenu(false);
                                setShowCancelModal(true);
                              }}
                              className="w-full min-h-[44px] px-3.5 py-2 text-left flex items-start gap-2.5 hover:bg-rose-500/10 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed transition-colors"
                            >
                              <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                              <div>
                                <div className="font-semibold text-rose-300">Cancel Order</div>
                                <div className="text-[10px] text-slate-400">
                                  {canCancelNow
                                    ? "Cancel unpaid order & release stock"
                                    : order.status === "cancelled"
                                    ? "Order is already cancelled"
                                    : "Paid orders use Returns & Refunds"}
                                </div>
                              </div>
                            </button>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Full-Width Horizontal Fulfillment Stepper Bar */}
            <div className="overflow-x-auto pt-1 pb-1">
              {(() => {
                const stages = getOrderWorkflowStages(order.fulfillment_type);
                return (
                  <div className="min-w-[640px] space-y-4">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Fulfillment Workflow Pipeline
                    </div>
                    <div className="relative flex items-start justify-between">
                      {stages.map((stg, idx) => {
                        const isPassed = currentStageIndex > idx && order.status !== "cancelled";
                        const isCurrent = currentStageIndex === idx && order.status !== "cancelled";
                        const isLast = idx === stages.length - 1;

                        return (
                          <div
                            key={stg.key}
                            aria-current={isCurrent ? "step" : undefined}
                            data-workflow-state={isCurrent ? "current" : isPassed ? "passed" : "pending"}
                            className="admin-workflow-step relative flex-1 flex flex-col items-center text-center"
                          >
                            {/* Connector line to the right of this node */}
                            {!isLast && (
                              <div
                                aria-hidden="true"
                                className={`absolute top-[34px] left-1/2 w-full h-[2px] ${
                                  isPassed ? "bg-emerald-400/75" : "bg-white/10"
                                }`}
                              />
                            )}

                            {/* Step Number (01..07) */}
                            <span
                              className={`text-[11px] font-semibold mb-2 ${
                                isCurrent ? "text-slate-200" : isPassed ? "text-slate-300" : "text-slate-500"
                              }`}
                            >
                              {String(idx + 1).padStart(2, "0")}
                            </span>

                            {/* Step Circle Node */}
                            <div className="relative z-10 flex items-center justify-center w-6 h-6">
                              {isPassed ? (
                                <span className="w-6 h-6 rounded-full bg-emerald-400 text-[#0A0B0E] inline-flex items-center justify-center shadow-sm shadow-emerald-400/30">
                                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                                </span>
                              ) : isCurrent ? (
                                <span className="w-6 h-6 rounded-full border-2 border-[#37baf2] bg-[#0F131A] inline-flex items-center justify-center shadow-[0_0_12px_rgba(55,186,242,0.5)]">
                                  <span className="w-2.5 h-2.5 rounded-full bg-[#37baf2]" />
                                </span>
                              ) : (
                                <span className="w-5 h-5 rounded-full bg-slate-600/70 border border-white/10 inline-block" />
                              )}
                            </div>

                            {/* Stage Label */}
                            <span
                              className={`mt-2.5 text-xs px-1 leading-tight ${
                                isCurrent
                                  ? "font-bold text-white"
                                  : isPassed
                                  ? "font-medium text-slate-300"
                                  : "font-medium text-slate-400"
                              }`}
                            >
                              {stg.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {address.deliveryNotes && (
                      <div className="admin-delivery-instructions flex items-center gap-2.5 rounded-xl border border-amber-500/20 border-l-4 border-l-amber-400 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          <strong className="text-amber-300">Customer note:</strong> {address.deliveryNotes}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Main Content 2-Column Split */}
          <div className="grid grid-cols-1 lg:grid-cols-3 lg:divide-x divide-white/5">
            {/* Left Column (2 Cols on lg): Items, Financials & Refunds */}
            <div className="lg:col-span-2 divide-y divide-white/5">
              {/* Ordered Items Breakdown */}
              <section className="p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between">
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
                          className="py-4 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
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
              </section>

              {/* Financial Summary & Breakdown */}
              <section className="p-5 sm:p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#37baf2]" />
                  <h2 className="text-sm font-bold text-white tracking-tight uppercase">
                    Financial Breakdown &amp; Transaction Details
                  </h2>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <FinancialSummary order={order}/>

                  {/* Gateway Details (flat rows, no nested container) */}
                  <div className="md:border-l md:border-white/5 md:pl-6 space-y-2.5 text-xs">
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
                      {order.status === "refunded" ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                          Refunded
                        </span>
                      ) : order.status === "cancelled" ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-500/15 text-red-400 border border-red-500/30">
                          Cancelled
                        </span>
                      ) : order.paid_at ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                          Settled / Paid
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-zinc-500/15 text-zinc-300 border border-zinc-500/30">
                          Unpaid / Pending
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {(user?.role === "SUPER_ADMIN" || user?.role === "SUPPORT_AGENT" || user?.role === "FULFILLMENT_OPERATOR") && (
                <section>
                  <button
                    type="button"
                    aria-expanded={showRefundPanel}
                    onClick={() => setShowRefundPanel((prev) => !prev)}
                    className="w-full min-h-[56px] px-5 sm:px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2.5">
                      <Banknote className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-sm font-bold text-white tracking-tight uppercase">
                        Returns, Disputes &amp; Refunds
                      </span>
                      {(order.refund_status === "refunded" || order.refund_status === "partially_refunded") && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 capitalize">
                          {String(order.refund_status).replace(/_/g, " ")}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span className="hidden sm:inline">
                        {showRefundPanel ? "Hide" : "Manage returns & refunds"}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-200 ${
                          showRefundPanel ? "rotate-180 text-[#37baf2]" : ""
                        }`}
                      />
                    </div>
                  </button>

                  {showRefundPanel && (
                    <div className="px-5 sm:px-6 pb-6 pt-4 border-t border-white/5 flux-animate-fade flux-animate-slide-up">
                      <AdminOrderRefundPanel
                        order={order}
                        userRole={user?.role}
                        embedded
                        hideTitle
                        onRefundRecorded={fetchOrder}
                      />
                    </div>
                  )}
                </section>
              )}
            </div>

            {/* Right Column (1 Col on lg): Customer, Logistics, Internal Notes */}
            <div className="divide-y divide-white/5 border-t lg:border-t-0 border-white/5">
              {/* Customer Profile */}
              <section className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <User className="w-4 h-4 text-[#37baf2]" />
                    <h2 className="text-sm font-bold text-white tracking-tight uppercase">
                      Customer Profile
                    </h2>
                  </div>
                  {(order.customer_id || order.user_id) && (
                    <Link
                      href={`/admin?tab=crm&customer=${encodeURIComponent(String(order.customer_id || order.user_id))}`}
                      className="text-[11px] font-semibold text-[#37baf2] hover:underline inline-flex items-center gap-1"
                    >
                      <span>View Profile</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  )}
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

                  {/* Delivery Address (flat, no nested box) */}
                  <div className="pt-3 border-t border-white/5 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-slate-400 text-[11px] font-semibold">
                      <MapPin className="w-3.5 h-3.5 text-slate-500" />
                      <span>Shipping Address</span>
                    </div>
                    <div className="text-slate-200 text-xs leading-relaxed">
                      {fullAddressString || "No delivery address registered."}
                    </div>
                    {address.deliveryNotes && (
                      <div className="admin-delivery-instructions pt-1 text-amber-300/90 text-[11px]">
                        <span className="font-bold">Instructions: </span>
                        {address.deliveryNotes}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              <OrderSerialsPanel key={order.id} orderId={order.id} orderStatus={order.status} canEdit={canWriteOrders} embedded />

              {order.fulfillment_type === "delivery" && (
                <OrderShipmentHistory
                  key={`${order.id}-${shipmentVersion}`}
                  orderId={order.id}
                  orderStatus={order.status}
                  canDispatch={canWriteOrders}
                  embedded
                  onChanged={(status, insurance_handoff) =>
                    setOrder((current: any) => ({
                      ...current,
                      status,
                      courier_info: { ...current.courier_info, insurance_handoff },
                    }))
                  }
                />
              )}

              {nextStep?.nextStatus === "collected" && (
                <form
                  id="pickup-handoff"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleUpdateStatus("collected", pickupCode);
                  }}
                  className="p-5 space-y-3 scroll-mt-24"
                >
                  <h2 className="text-sm font-bold text-white">Confirm Pickup</h2>
                  <div className="space-y-1">
                    <p className="text-xs text-slate-400">Order pickup code</p>
                    <p className="text-2xl font-bold tracking-[0.25em] text-white">
                      {/^\d{4}$/.test(order.pickup_code ?? "") ? order.pickup_code : "Unavailable"}
                    </p>
                  </div>
                  <label className="block text-xs text-slate-300">
                    Customer pickup code
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={4}
                      value={pickupCode}
                      onChange={(event) => {
                        setPickupCode(event.target.value.replace(/\D/g, ""));
                        setPickupError("");
                      }}
                      className="mt-2 w-full min-h-[44px] rounded-xl border border-white/10 bg-white/5 px-3 text-white"
                    />
                  </label>
                  {pickupError && (
                    <p role="alert" className="text-xs text-rose-300">
                      {pickupError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={isUpdatingStatus || pickupCode.length !== 4}
                    className="min-h-[44px] rounded-xl bg-[#37baf2] px-4 text-xs font-bold text-[#0A0B0E] disabled:opacity-40"
                  >
                    {isUpdatingStatus ? "Verifying..." : "Verify Code and Confirm Pickup"}
                  </button>
                </form>
              )}

              {/* Internal Admin Notes */}
              <section className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-white tracking-tight uppercase">
                    Internal Warehouse Notes
                  </h2>
                  <span className="text-[10px] text-slate-400">
                    {canWriteOrders ? "Admin only" : "Read only"}
                  </span>
                </div>

                {canWriteOrders ? (
                  <>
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
                  </>
                ) : (
                  <p className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">
                    {internalNotes.trim() || "No internal warehouse notes recorded."}
                  </p>
                )}
              </section>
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

      {/* Hold Order Modal */}
      {showHoldModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm flux-animate-fade">
          <div className="bg-[#12141A] border border-white/10 rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl flux-animate-scale-up">
            <div className="flex items-center gap-3 text-amber-400">
              <div className="w-10 h-10 rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                <PauseCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Hold Order #{order.order_number || order.id}?</h3>
                <p className="text-xs text-slate-400">
                  Pauses fulfillment advances until the hold is released.
                </p>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Hold Reason
                </label>
                <select
                  value={holdReason}
                  onChange={(e) => setHoldReason(e.target.value)}
                  className="w-full min-h-[44px] bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:ring-1 focus:ring-amber-400"
                >
                  <option value="Awaiting customer confirmation" className="bg-[#12141A] text-white">
                    Awaiting customer confirmation
                  </option>
                  <option value="Stock or serial verification" className="bg-[#12141A] text-white">
                    Stock or serial verification
                  </option>
                  <option value="Payment or fraud review" className="bg-[#12141A] text-white">
                    Payment or fraud review
                  </option>
                  <option value="Custom build adjustment requested" className="bg-[#12141A] text-white">
                    Custom build adjustment requested
                  </option>
                  <option value="Other" className="bg-[#12141A] text-white">
                    Other (Specify below)
                  </option>
                </select>
              </div>

              {holdReason === "Other" && (
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">
                    Specific Hold Reason
                  </label>
                  <input
                    type="text"
                    value={customHoldReason}
                    onChange={(e) => setCustomHoldReason(e.target.value)}
                    placeholder="Enter hold reason..."
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-white text-xs focus:outline-none focus:ring-1 focus:ring-amber-400"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/5">
              <button
                type="button"
                onClick={() => setShowHoldModal(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingHold || (holdReason === "Other" && !customHoldReason.trim())}
                onClick={() => void handleToggleHold(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0A0B0E] font-bold text-xs inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {isSavingHold ? "Saving..." : "Place Order on Hold"}
              </button>
            </div>
          </div>
        </div>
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
