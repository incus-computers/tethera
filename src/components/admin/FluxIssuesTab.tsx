"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import { formatRupiah } from "@/lib/utils/currency";
import { getStatusBadge } from "./FluxOverviewTab";
import { AdminOrderRefundPanel } from "./AdminOrderRefundPanel";
import { formatClaimReasonLabel, getClaimStatusBadge } from "@/lib/refunds/reasonLabels";

export interface AdminRmaSummary {
  id: string;
  rma_number: string;
  order_id: string;
  status: string;
  reason: string;
  customer_notes?: string | null;
  admin_notes?: string | null;
  requested_at?: string;
}

export interface AdminRefundOpSummary {
  id: string;
  order_id: string;
  amount: number;
  state: string;
  reason: string;
  provider_refund_id?: string | null;
  evidence?: Record<string, any> | null;
  updated_at?: string;
}

interface FluxIssuesTabProps {
  orders: any[];
  returnRequests: AdminRmaSummary[];
  refundOperations: AdminRefundOpSummary[];
  paymentReviewOrderIds?: string[];
  loading: boolean;
  error: string | null;
  userRole?: string | null;
  onRefresh: () => void | Promise<void>;
  onOpenCustomer?: (customerId: string) => void;
}

type IssueFilter = "all" | "disputes" | "resolved" | "refunds" | "holds";

export function extractManualHoldReason(notes?: string | null): string | null {
  const text = String(notes || "");
  const match = text.match(/^\[ON HOLD\]\s*(.+)$/m);
  return match ? match[1].trim() : null;
}

export function isOrderProblem(
  order: any,
  rmasByOrder: Map<string, AdminRmaSummary[]>,
  opsByOrder: Map<string, AdminRefundOpSummary[]>,
  paymentReviewOrderIds?: Set<string>
): boolean {
  const status = String(order.status || "").toLowerCase();
  const refundStatus = String(order.refund_status || "none").toLowerCase();
  const rmas = rmasByOrder.get(order.id) || [];
  const ops = opsByOrder.get(order.id) || [];
  const hasManualHold = Boolean(extractManualHoldReason(order.notes));
  const hasPaymentReview = Boolean(paymentReviewOrderIds?.has(order.id));
  return (
    rmas.length > 0 ||
    ops.length > 0 ||
    hasManualHold ||
    hasPaymentReview ||
    refundStatus === "partially_refunded" ||
    refundStatus === "refunded" ||
    status === "refunded" ||
    status === "partially_refunded" ||
    status === "courier_failed"
  );
}

export function FluxIssuesTab({
  orders,
  returnRequests,
  refundOperations,
  paymentReviewOrderIds = [],
  loading,
  error,
  userRole,
  onRefresh,
  onOpenCustomer,
}: FluxIssuesTabProps) {
  const [filter, setFilter] = useState<IssueFilter>("all");
  const [search, setSearch] = useState("");
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);

  // Manual return case creation from Issues & Refunds
  const canCreateReturnCase = userRole === "SUPER_ADMIN" || userRole === "SUPPORT_AGENT";
  const [showCreateCase, setShowCreateCase] = useState(false);
  const [newCaseOrderId, setNewCaseOrderId] = useState("");
  const [newCaseReason, setNewCaseReason] = useState("defective");
  const [newCaseNotes, setNewCaseNotes] = useState("");
  const [creatingCase, setCreatingCase] = useState(false);
  const [createCaseError, setCreateCaseError] = useState<string | null>(null);

  const eligibleOrdersForReturn = useMemo(
    () => orders.filter((o) => Boolean(o.paid_at) && String(o.status || "").toLowerCase() !== "cancelled"),
    [orders]
  );

  const handleCreateReturnCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCaseOrderId) {
      setCreateCaseError("Select a paid order for the return case.");
      return;
    }
    setCreatingCase(true);
    setCreateCaseError(null);
    try {
      const res = await fetch("/api/admin/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_return",
          orderId: newCaseOrderId,
          reason: newCaseReason,
          customerNotes: newCaseNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not create return case.");
      }
      const createdOrderId = newCaseOrderId;
      setShowCreateCase(false);
      setNewCaseOrderId("");
      setNewCaseReason("defective");
      setNewCaseNotes("");
      await onRefresh();
      setExpandedOrderId(createdOrderId);
    } catch (err: any) {
      setCreateCaseError(err?.message || "Failed to create return case.");
    } finally {
      setCreatingCase(false);
    }
  };

  const rmasByOrder = useMemo(() => {
    const map = new Map<string, AdminRmaSummary[]>();
    for (const rma of returnRequests) {
      const list = map.get(rma.order_id) || [];
      list.push(rma);
      map.set(rma.order_id, list);
    }
    return map;
  }, [returnRequests]);

  const opsByOrder = useMemo(() => {
    const map = new Map<string, AdminRefundOpSummary[]>();
    for (const op of refundOperations) {
      const list = map.get(op.order_id) || [];
      list.push(op);
      map.set(op.order_id, list);
    }
    return map;
  }, [refundOperations]);

  const paymentReviewSet = useMemo(
    () => new Set(paymentReviewOrderIds),
    [paymentReviewOrderIds]
  );

  const issueRows = useMemo(() => {
    return orders
      .filter((order) => isOrderProblem(order, rmasByOrder, opsByOrder, paymentReviewSet))
      .map((order) => {
        const rmas = rmasByOrder.get(order.id) || [];
        const ops = opsByOrder.get(order.id) || [];
        const openRmas = rmas.filter((r) => !["rejected", "completed"].includes(r.status));
        const unresolvedOps = ops.filter((op) => op.state !== "completed");
        const completedRefundTotal = ops
          .filter((op) => op.state === "completed")
          .reduce((sum, op) => sum + Number(op.amount || 0), 0);
        const status = String(order.status || "").toLowerCase();
        const refundStatus = String(order.refund_status || "none").toLowerCase();
        const isFullyRefunded = status === "refunded" || refundStatus === "refunded";
        const manualHoldReason = extractManualHoldReason(order.notes);
        const hasPaymentReview = paymentReviewSet.has(order.id);
        const hasOpenDispute = openRmas.length > 0 && !isFullyRefunded;
        const hasHold =
          status === "courier_failed" ||
          unresolvedOps.length > 0 ||
          Boolean(manualHoldReason) ||
          hasPaymentReview;
        const hasResolvedDispute =
          (rmas.length > 0 && !hasOpenDispute) || (isFullyRefunded && !hasHold);
        const hasRefund =
          ops.length > 0 ||
          refundStatus === "partially_refunded" ||
          refundStatus === "refunded" ||
          status === "refunded" ||
          status === "partially_refunded";

        return {
          order,
          rmas,
          openRmas,
          ops,
          unresolvedOps,
          completedRefundTotal,
          manualHoldReason,
          hasPaymentReview,
          hasOpenDispute,
          hasResolvedDispute,
          hasRefund,
          hasHold,
        };
      })
      .sort((a, b) => {
        const urgentA = (a.hasOpenDispute ? 2 : 0) + (a.hasHold ? 2 : 0);
        const urgentB = (b.hasOpenDispute ? 2 : 0) + (b.hasHold ? 2 : 0);
        if (urgentB !== urgentA) return urgentB - urgentA;
        return (
          new Date(b.order.updated_at || b.order.created_at || 0).getTime() -
          new Date(a.order.updated_at || a.order.created_at || 0).getTime()
        );
      });
  }, [orders, rmasByOrder, opsByOrder, paymentReviewSet]);

  const counts = useMemo(
    () => ({
      all: issueRows.length,
      disputes: issueRows.filter((r) => r.hasOpenDispute).length,
      resolved: issueRows.filter((r) => r.hasResolvedDispute).length,
      refunds: issueRows.filter((r) => r.hasRefund).length,
      holds: issueRows.filter((r) => r.hasHold).length,
    }),
    [issueRows]
  );

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issueRows.filter((row) => {
      if (filter === "disputes" && !row.hasOpenDispute) return false;
      if (filter === "resolved" && !row.hasResolvedDispute) return false;
      if (filter === "refunds" && !row.hasRefund) return false;
      if (filter === "holds" && !row.hasHold) return false;
      if (!q) return true;
      const num = String(row.order.order_number || row.order.id || "").toLowerCase();
      const name = String(row.order.customer_name || "").toLowerCase();
      const email = String(row.order.customer_email || "").toLowerCase();
      const rmaHit = row.rmas.some(
        (r) =>
          r.rma_number.toLowerCase().includes(q) ||
          r.reason.toLowerCase().includes(q)
      );
      return num.includes(q) || name.includes(q) || email.includes(q) || rmaHit;
    });
  }, [issueRows, filter, search]);

  return (
    <div className="space-y-6 flux-animate-fade flux-animate-slide-up">
      {/* Unified Filter & Search Container (matches Orders tab) */}
      <div className="bg-[#12141A] rounded-2xl border border-white/10 p-5 shadow-xl space-y-4">
        <div role="group" aria-label="Issue views" className="flex flex-wrap items-center gap-2 border-b border-white/5 pb-4">
          {[
            { id: "all" as IssueFilter, label: "All Problem Orders", count: counts.all },
            { id: "disputes" as IssueFilter, label: "Open Disputes / RMA", count: counts.disputes },
            { id: "resolved" as IssueFilter, label: "Resolved Disputes", count: counts.resolved },
            { id: "refunds" as IssueFilter, label: "Refunds & Payouts", count: counts.refunds },
            { id: "holds" as IssueFilter, label: "Delivery / Payment Holds", count: counts.holds },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`min-h-[44px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-all cursor-pointer ${
                filter === tab.id
                  ? "bg-[#37baf2] text-[#0A0B0E] font-bold shadow-md shadow-[#37baf2]/20"
                  : "bg-white/5 hover:bg-white/10 text-slate-300 border border-white/5"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                  filter === tab.id ? "bg-[#0A0B0E]/20 text-[#0A0B0E]" : "bg-white/10 text-slate-400"
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            {canCreateReturnCase && (
              <button
                type="button"
                onClick={() => {
                  setCreateCaseError(null);
                  setShowCreateCase((prev) => !prev);
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#37baf2] hover:brightness-110 px-3.5 py-1.5 text-xs font-bold text-[#0A0B0E] transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showCreateCase ? "Close Form" : "Create Return Case"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/10 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Inline Manual Return Case Creation Form */}
        {showCreateCase && canCreateReturnCase && (
          <form onSubmit={handleCreateReturnCase} className="pb-4 border-b border-white/5 space-y-3 text-xs flux-animate-fade flux-animate-slide-up">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
              Open Return / Dispute Case Manually
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="text-slate-300 font-semibold">Paid Order *</span>
                <select
                  required
                  value={newCaseOrderId}
                  onChange={(e) => setNewCaseOrderId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-[#37baf2]"
                >
                  <option value="" className="bg-[#12141A]">Select an order...</option>
                  {eligibleOrdersForReturn.map((ord) => (
                    <option key={ord.id} value={ord.id} className="bg-[#12141A]">
                      #{ord.order_number || ord.id} · {ord.customer_name || "Customer"} · {formatRupiah(Number(ord.total) || 0)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-300 font-semibold">Claim Reason *</span>
                <select
                  value={newCaseReason}
                  onChange={(e) => setNewCaseReason(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-[#37baf2]"
                >
                  <option value="defective" className="bg-[#12141A]">Product Fault / Defective</option>
                  <option value="wrong_item" className="bg-[#12141A]">Incorrect Item Received</option>
                  <option value="damaged" className="bg-[#12141A]">Damaged in Transit / Needs Assessment</option>
                  <option value="refund_request" className="bg-[#12141A]">Refund / Order Cancellation Request</option>
                  <option value="other" className="bg-[#12141A]">Other Reason</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-300 font-semibold">Customer Explanation / Staff Notes</span>
                <input
                  type="text"
                  maxLength={2000}
                  value={newCaseNotes}
                  onChange={(e) => setNewCaseNotes(e.target.value)}
                  placeholder="Summary of what the customer reported..."
                  className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-[#37baf2]"
                />
              </label>
            </div>
            {createCaseError && (
              <p role="alert" className="text-rose-300 text-xs">{createCaseError}</p>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={creatingCase || !newCaseOrderId}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#37baf2] hover:brightness-110 text-[#0A0B0E] font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{creatingCase ? "Creating..." : "Create Return Case"}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCreateCase(false)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 font-semibold text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Order ID, customer, email, or RMA..."
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#37baf2]"
          />
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Unified Merged Table Container (matches Orders tab) */}
      <div className="bg-[#12141A] rounded-2xl border border-white/10 shadow-xl overflow-clip">
        {loading && visibleRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            Loading problem orders, disputes, and refund records...
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <AlertTriangle className="w-8 h-8 text-emerald-400 mx-auto opacity-70" />
            <p className="text-sm font-bold text-white">No matching problem orders</p>
            <p className="text-xs text-slate-400">
              Orders with RMA/warranty disputes, payment holds, courier failures, or recorded refunds appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto lg:overflow-x-visible">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/5 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-white/[0.015]">
                  <th className="py-3.5 pl-4 pr-2 w-12" aria-label="Expand" />
                  <th className="py-3.5 px-4">Order ID &amp; Date</th>
                  <th className="py-3.5 px-4">Customer Details</th>
                  <th className="py-3.5 px-4">Order Status</th>
                  <th className="py-3.5 px-4">Claim Status &amp; Reason</th>
                  <th className="py-3.5 px-4">Payment Channel</th>
                  <th className="py-3.5 px-4">Total &amp; Refunded</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {visibleRows.map(({ order, rmas, openRmas, unresolvedOps, completedRefundTotal, manualHoldReason, hasPaymentReview }) => {
                  const isExpanded = expandedOrderId === order.id;
                  const total = Number(order.total ?? 0);
                  const statusBadge = getStatusBadge(order.status);
                  const primaryRma = openRmas[0] || rmas[0];
                  const createdStr = order.created_at
                    ? new Date(order.created_at).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })
                    : "";

                  return (
                    <React.Fragment key={order.id}>
                      <tr
                        onClick={() => setExpandedOrderId(isExpanded ? null : order.id)}
                        className={`transition-colors cursor-pointer ${
                          isExpanded ? "bg-white/[0.03]" : "hover:bg-white/[0.02]"
                        }`}
                      >
                        {/* Expand Chevron */}
                        <td className="py-4 pl-4 pr-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedOrderId(isExpanded ? null : order.id);
                            }}
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? "Collapse refund panel" : "Expand refund panel"}
                            className="w-8 h-8 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 inline-flex items-center justify-center transition-colors min-h-[44px] min-w-[44px]"
                          >
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                isExpanded ? "rotate-180 text-[#37baf2]" : ""
                              }`}
                            />
                          </button>
                        </td>

                        {/* Order ID & Date */}
                        <td className="py-4 px-4 whitespace-nowrap">
                          <div className="space-y-1 max-w-[200px]">
                            <div className="text-xs font-bold text-white">
                              #{order.order_number || order.id}
                            </div>
                            {primaryRma && (
                              <div className="text-[11px] text-slate-300 truncate flex items-center gap-1.5" title={primaryRma.rma_number}>
                                <span className="truncate">{primaryRma.rma_number}</span>
                                {rmas.length > 1 && (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-bold shrink-0">
                                    +{rmas.length - 1}
                                  </span>
                                )}
                              </div>
                            )}
                            {createdStr && (
                              <div className="text-[11px] text-slate-400">{createdStr}</div>
                            )}
                          </div>
                        </td>

                        {/* Customer Details */}
                        <td className="py-4 px-4">
                          {(order.customer_id || order.user_id) && onOpenCustomer ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenCustomer(String(order.customer_id || order.user_id));
                              }}
                              className="group block text-left max-w-[200px] min-h-[44px] py-0.5 space-y-0.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] cursor-pointer"
                            >
                              <div className="text-xs font-semibold text-white group-hover:text-[#37baf2] group-hover:underline truncate transition-colors">
                                {order.customer_name || "Customer"}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">
                                {order.customer_email || "No email"}
                              </div>
                            </button>
                          ) : (
                            <div className="space-y-0.5 max-w-[200px]">
                              <div className="text-xs font-semibold text-white truncate">
                                {order.customer_name || "Customer"}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">
                                {order.customer_email || "No email"}
                              </div>
                            </div>
                          )}
                        </td>

                        {/* Order Status */}
                        <td className="py-4 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${statusBadge.classes}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${statusBadge.dotColor}`} />
                            <span>{statusBadge.label}</span>
                          </span>
                        </td>

                        {/* Claim Status & Reason */}
                        <td className="py-4 px-4 align-middle">
                          <div className="flex flex-col items-start gap-1.5 max-w-[240px]">
                            {hasPaymentReview && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap bg-red-500/15 text-red-300 border-red-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                                <span>Payment Review Hold</span>
                              </span>
                            )}
                            {manualHoldReason && (
                              <span
                                title={manualHoldReason}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap bg-amber-500/15 text-amber-300 border-amber-500/30 max-w-full"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                                <span className="truncate">On Hold: {manualHoldReason}</span>
                              </span>
                            )}
                            {primaryRma ? (() => {
                              const claimBadge = getClaimStatusBadge(primaryRma.status, primaryRma as any);
                              return (
                                <>
                                  <span
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap ${claimBadge.classes}`}
                                  >
                                    <span className={`w-1.5 h-1.5 rounded-full ${claimBadge.dotColor}`} />
                                    <span>{claimBadge.label}</span>
                                  </span>
                                  <div
                                    className="text-xs text-slate-200 truncate w-full"
                                    title={formatClaimReasonLabel(primaryRma.reason)}
                                  >
                                    {formatClaimReasonLabel(primaryRma.reason)}
                                  </div>
                                </>
                              );
                            })() : !hasPaymentReview && !manualHoldReason ? (
                              <span className="text-xs text-slate-500">No open claim</span>
                            ) : null}
                          </div>
                        </td>

                        {/* Payment Channel */}
                        <td className="py-4 px-4 whitespace-nowrap">
                          <div className="text-xs font-semibold text-white">
                            {order.payment_method || "Midtrans Online"}
                          </div>
                        </td>

                        {/* Total & Refunded */}
                        <td className="py-4 px-4 whitespace-nowrap">
                          <div className="space-y-0.5">
                            <div className="text-xs font-bold text-white">{formatRupiah(total)}</div>
                            <div className="text-[11px] text-slate-400">
                              Refunded:{" "}
                              <span
                                className={
                                  completedRefundTotal > 0
                                    ? "text-emerald-400 font-semibold"
                                    : "text-slate-300"
                                }
                              >
                                {formatRupiah(completedRefundTotal)}
                              </span>
                              {unresolvedOps.length > 0 ? ` (${unresolvedOps.length} pending)` : ""}
                            </div>
                          </div>
                        </td>

                        {/* Actions */}
                        <td className="py-4 px-4 whitespace-nowrap text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedOrderId(isExpanded ? null : order.id);
                              }}
                              aria-expanded={isExpanded}
                              className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer border ${
                                isExpanded
                                  ? "bg-[#37baf2]/15 border-[#37baf2]/40 text-[#37baf2]"
                                  : "bg-white/5 hover:bg-white/10 border-white/10 text-white"
                              }`}
                            >
                              <span>{isExpanded ? "Hide Refund" : "Manage Refund"}</span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                  isExpanded ? "rotate-180" : ""
                                }`}
                              />
                            </button>

                            <Link
                              href={`/admin/orders/${order.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <span>Detail</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Link>
                          </div>
                        </td>
                      </tr>

                      {/* Inline Expanded Detail Pane (matches Orders tab animation) */}
                      {isExpanded && (
                        <tr className="bg-[#0B0D12] border-b border-white/10">
                          <td colSpan={8} className="p-0">
                            <div className="p-4 sm:p-6 flux-animate-fade flux-animate-slide-up">
                              <AdminOrderRefundPanel
                                order={order}
                                userRole={userRole}
                                embedded
                                onRefundRecorded={onRefresh}
                              />
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
