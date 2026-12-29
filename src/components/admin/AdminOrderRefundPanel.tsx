"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  Barcode,
  CheckCircle2,
  ExternalLink,
  Landmark,
  MessageSquare,
  Package,
  PackageCheck,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Undo2,
  Upload,
  Video,
  X,
  XCircle,
} from "lucide-react";
import { formatRupiah } from "@/lib/utils/currency";
import { isVideoEvidenceUrl, RMA_MEDIA_ACCEPT } from "@/lib/media/policy";
import { CLAIM_FAILED_PREFIX, formatClaimReasonLabel, getClaimStatusBadge, isClaimFailedRma } from "@/lib/refunds/reasonLabels";
import {
  ClaimSerialVerification,
  RefundOrderBreakdown,
  RmaNonRefundCompletionForm,
  computeIncludedPpn,
  type OrderFinancialsSummary,
  type OrderItemSummary,
  type OutboundSerialLine,
} from "./RefundOrderBreakdown";

const API_REFUNDABLE_CHANNELS = new Set([
  "credit_card",
  "gopay",
  "shopeepay",
  "dana",
  "ovo",
  "qris",
  "kredivo",
  "akulaku",
]);

function parseRupiahDigits(value: string): string {
  return value.replace(/\D/g, "").replace(/^0+/, "");
}

function formatRupiahDigits(digits: string): string {
  if (!digits) return "";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function isManualOnlyPaymentMethod(paymentMethod?: string | null): boolean {
  const normalized = String(paymentMethod || "").trim().toLowerCase();
  if (!normalized) return false;
  if (API_REFUNDABLE_CHANNELS.has(normalized)) return false;
  if (
    normalized.includes("va") ||
    normalized.includes("virtual") ||
    normalized.includes("bank") ||
    normalized.includes("echannel") ||
    normalized.includes("permata") ||
    normalized.includes("cstore") ||
    normalized.includes("indomaret") ||
    normalized.includes("alfamart") ||
    normalized.includes("transfer")
  ) {
    return true;
  }
  return false;
}

type NextActionOption =
  | "unit_exchange"
  | "warranty_repair"
  | "return_refund"
  | "direct_refund"
  | "clarify"
  | "reject";

interface RefundOperationRow {
  id: string;
  order_id: string;
  amount: number;
  reason: string;
  return_request_id?: string | null;
  actor: string;
  state: string;
  provider_refund_id?: string | null;
  evidence?: Record<string, any> | null;
  created_at?: string;
  updated_at?: string;
}

interface ReturnRequestSummary {
  id: string;
  rma_number: string;
  status: string;
  reason: string;
  customer_notes?: string | null;
  admin_notes?: string | null;
  requested_at?: string;
  resolved_at?: string | null;
  photos?: string[] | null;
  resolution_type?: "return_required" | "refund_only" | null;
  resolution_outcome?: "refund" | "exchange" | "repair" | null;
  return_handoff_method?: "in_person" | "courier" | null;
  return_courier?: string | null;
  return_tracking_number?: string | null;
  return_handoff_selected_at?: string | null;
  return_deadline_at?: string | null;
}

function formatAdminReturnDeadline(deadlineIso?: string | null): { text: string; urgent: boolean; expired: boolean } | null {
  if (!deadlineIso) return null;
  const targetMs = Date.parse(deadlineIso);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - Date.now();
  const dueStr = new Date(targetMs).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  if (diffMs <= 0) {
    return { text: `Return window expired (was due ${dueStr})`, urgent: true, expired: true };
  }
  const totalHours = Math.ceil(diffMs / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const remaining = days > 0 ? `${days}d ${hours}h left` : `${Math.max(1, hours)}h left`;
  return {
    text: `${remaining} · Due ${dueStr}`,
    urgent: days <= 3,
    expired: false,
  };
}

interface ClaimMessageRow {
  id: string;
  rma_id: string;
  order_id: string;
  sender_role: "customer" | "staff";
  sender_name: string;
  message: string;
  attachments?: string[];
  created_at: string;
}

interface AdminOrderRefundPanelProps {
  order: {
    id: string;
    order_number?: string;
    total: number;
    status: string;
    refund_status?: string | null;
    paid_at?: string | null;
    payment_method?: string | null;
  };
  userRole?: string | null;
  embedded?: boolean;
  hideTitle?: boolean;
  onRefundRecorded?: () => void | Promise<void>;
}

function getOutcomeLabel(outcome?: "refund" | "exchange" | "repair" | null): string {
  if (outcome === "exchange") return "Unit Exchange (New S/N)";
  if (outcome === "repair") return "Warranty Repair";
  return "Monetary Refund";
}

function resolveEffectiveOutcome(rma: ReturnRequestSummary): "refund" | "exchange" | "repair" {
  if (rma.resolution_outcome === "exchange" || rma.resolution_outcome === "repair" || rma.resolution_outcome === "refund") {
    return rma.resolution_outcome;
  }
  const notes = String(rma.admin_notes || "").toLowerCase();
  if (notes.includes("unit exchange")) return "exchange";
  if (notes.includes("warranty repair")) return "repair";
  return "refund";
}

export function AdminOrderRefundPanel({
  order,
  userRole,
  embedded = false,
  hideTitle = false,
  onRefundRecorded,
}: AdminOrderRefundPanelProps) {
  const isSuperAdmin = userRole === "SUPER_ADMIN";
  const canWriteRefunds = userRole === "SUPER_ADMIN" || userRole === "SUPPORT_AGENT";
  const manualOnly = useMemo(
    () => isManualOnlyPaymentMethod(order.payment_method),
    [order.payment_method]
  );

  const [mode, setMode] = useState<"midtrans" | "manual">(manualOnly ? "manual" : "midtrans");
  const [operations, setOperations] = useState<RefundOperationRow[]>([]);
  const [returnRequests, setReturnRequests] = useState<ReturnRequestSummary[]>([]);
  const [claimMessages, setClaimMessages] = useState<ClaimMessageRow[]>([]);
  const [orderItems, setOrderItems] = useState<OrderItemSummary[]>([]);
  const [orderFinancials, setOrderFinancials] = useState<OrderFinancialsSummary | null>(null);
  const [outboundSerials, setOutboundSerials] = useState<OutboundSerialLine[]>([]);
  const [activeRmaId, setActiveRmaId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Stage 1 Next-Action selector
  const [selectedNextAction, setSelectedNextAction] = useState<NextActionOption>("unit_exchange");
  const [actionExplanation, setActionExplanation] = useState("");
  const [reviewingRmaId, setReviewingRmaId] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSuccess, setReviewSuccess] = useState<string | null>(null);

  // Stage 2 manual close as Claim Failed (uncooperative / fraudulent / no return)
  const [closingFailRmaId, setClosingFailRmaId] = useState<string | null>(null);
  const [closeFailReason, setCloseFailReason] = useState("");

  // Stage 3 resolution override & Stage 4 goodwill refund toggle
  const [overrideOutcome, setOverrideOutcome] = useState<"refund" | "exchange" | "repair" | null>(null);
  const [showGoodwillRefund, setShowGoodwillRefund] = useState(false);

  // Chat state (with attachments)
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
  const [chatAttachments, setChatAttachments] = useState<Record<string, string[]>>({});
  const [uploadingChatRmaId, setUploadingChatRmaId] = useState<string | null>(null);
  const [sendingChatRmaId, setSendingChatRmaId] = useState<string | null>(null);

  // Refund form state
  const [amountInput, setAmountInput] = useState("");
  const [reason, setReason] = useState("");
  const [returnRequestId, setReturnRequestId] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountHolder, setAccountHolder] = useState("");
  const [transferReference, setTransferReference] = useState("");
  const [transferredAt, setTransferredAt] = useState("");
  const [proofImageUrl, setProofImageUrl] = useState("");
  const [operatorNotes, setOperatorNotes] = useState("");
  const [confirmedTransfer, setConfirmedTransfer] = useState(false);
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  // Manual return case creation state
  const [showCreateCase, setShowCreateCase] = useState(false);
  const [newCaseReason, setNewCaseReason] = useState("defective");
  const [newCaseNotes, setNewCaseNotes] = useState("");
  const [creatingCase, setCreatingCase] = useState(false);
  const [createCaseError, setCreateCaseError] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-refund`
  );
  const hasInitializedAmountRef = useRef(false);

  useEffect(() => {
    hasInitializedAmountRef.current = false;
    setActiveRmaId(null);
    setOverrideOutcome(null);
    setShowGoodwillRefund(false);
    setSelectedNextAction("unit_exchange");
    setActionExplanation("");
  }, [order.id]);

  useEffect(() => {
    setMode(manualOnly ? "manual" : "midtrans");
  }, [manualOnly]);

  const loadRefundData = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true;
    if (!silent) {
      setLoading(true);
      setLoadError(null);
    }
    try {
      const res = await fetch(`/api/admin/rma?orderId=${encodeURIComponent(order.id)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Unable to load refund records.");
      }
      const nextRmas: ReturnRequestSummary[] = Array.isArray(data.returnRequests) ? data.returnRequests : [];
      setOperations(Array.isArray(data.operations) ? data.operations : []);
      setReturnRequests(nextRmas);
      setClaimMessages(Array.isArray(data.messages) ? data.messages : []);
      setOrderItems(Array.isArray(data.orderItems) ? data.orderItems : []);
      setOrderFinancials(data.orderFinancials ?? null);
      setOutboundSerials(Array.isArray(data.outboundSerials) ? data.outboundSerials : []);
      setActiveRmaId((prev) => {
        if (prev && nextRmas.some((r) => r.id === prev)) return prev;
        const open = nextRmas.find((r) => !["completed", "rejected"].includes(r.status));
        return (open || nextRmas[0])?.id ?? null;
      });
    } catch (err: any) {
      if (!silent) {
        setLoadError(err?.message || "Failed to load refund records.");
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [order.id]);

  useEffect(() => {
    void loadRefundData();
  }, [loadRefundData]);

  // Keep admin workbench synced with customer replies and return handoff updates
  useEffect(() => {
    if (typeof window === "undefined") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadRefundData({ silent: true });
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadRefundData]);

  const completedRefunded = useMemo(
    () =>
      operations
        .filter((op) => op.state === "completed")
        .reduce((sum, op) => sum + Number(op.amount || 0), 0),
    [operations]
  );
  const remainingRefundable = Math.max(0, Number(order.total || 0) - completedRefunded);
  const hasUnresolvedOp = operations.some((op) => op.state !== "completed");

  const activeRma = useMemo(
    () => returnRequests.find((r) => r.id === activeRmaId) || returnRequests[0] || null,
    [returnRequests, activeRmaId]
  );

  // Only open, approved/inspected RMAs whose outcome is refund are eligible to link automatically
  const eligibleRefundReturns = useMemo(
    () =>
      returnRequests.filter((r) => {
        if (["requested", "rejected", "completed"].includes(r.status)) return false;
        if (r.resolution_type === "return_required") {
          return r.status === "inspected";
        }
        return r.status === "approved" || r.status === "inspected";
      }),
    [returnRequests]
  );

  useEffect(() => {
    if (activeRma && eligibleRefundReturns.some((r) => r.id === activeRma.id)) {
      setReturnRequestId(activeRma.id);
      if (!reason.trim() && activeRma.reason) {
        setReason(formatClaimReasonLabel(activeRma.reason));
      }
    } else if (!returnRequestId && eligibleRefundReturns.length === 1) {
      setReturnRequestId(eligibleRefundReturns[0].id);
    }
  }, [activeRma, eligibleRefundReturns, returnRequestId, reason]);

  useEffect(() => {
    if (!hasInitializedAmountRef.current && !loading && remainingRefundable > 0) {
      hasInitializedAmountRef.current = true;
      setAmountInput(String(remainingRefundable));
    }
  }, [loading, remainingRefundable]);

  const serialsByLineId = useMemo(() => {
    const map = new Map<string, OutboundSerialLine>();
    for (const line of outboundSerials) map.set(line.id, line);
    return map;
  }, [outboundSerials]);

  const orderTaxSplit = useMemo(() => {
    const total = orderFinancials?.total ?? Number(order.total || 0);
    const rate = orderFinancials?.tax_rate ?? 0.11;
    const taxMode = orderFinancials?.tax_mode ?? "inclusive";
    if (orderFinancials && orderFinancials.tax_amount > 0 && orderFinancials.dpp_amount > 0) {
      return {
        gross: total,
        dpp: orderFinancials.dpp_amount,
        ppn: orderFinancials.tax_amount,
        ratePercent: Math.round(rate * 1000) / 10,
      };
    }
    return computeIncludedPpn(total, rate, taxMode);
  }, [orderFinancials, order.total]);

  const handleUploadChatAttachment = async (rmaId: string, file: File) => {
    const existing = chatAttachments[rmaId] || [];
    if (existing.length >= 4) {
      setReviewError("You can attach up to 4 files per message.");
      return;
    }
    setUploadingChatRmaId(rmaId);
    setReviewError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/admin/upload", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok || !data.success || !data.url) {
        throw new Error(data.error || "Could not upload attachment.");
      }
      setChatAttachments((prev) => ({
        ...prev,
        [rmaId]: [...(prev[rmaId] || []), data.url],
      }));
    } catch (err: any) {
      setReviewError(err?.message || "Attachment upload failed.");
    } finally {
      setUploadingChatRmaId(null);
    }
  };

  const handleSendChatMessage = async (rmaId: string) => {
    const text = (chatDrafts[rmaId] || "").trim();
    const files = chatAttachments[rmaId] || [];
    if (!text && files.length === 0) return;
    setSendingChatRmaId(rmaId);
    setReviewError(null);
    try {
      const res = await fetch("/api/admin/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "post_message",
          rmaId,
          message: text,
          attachments: files,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Could not send message.");
      setChatDrafts((prev) => ({ ...prev, [rmaId]: "" }));
      setChatAttachments((prev) => ({ ...prev, [rmaId]: [] }));
      await loadRefundData();
    } catch (err: any) {
      setReviewError(err?.message || "Failed to send message.");
    } finally {
      setSendingChatRmaId(null);
    }
  };

  const handleReviewClaim = async (
    rmaId: string,
    targetStatus: "approved" | "requested" | "rejected" | "item_received" | "inspected",
    notes?: string,
    resolutionType?: "return_required" | "refund_only",
    resolutionOutcome?: "refund" | "exchange" | "repair"
  ) => {
    setReviewError(null);
    setReviewSuccess(null);
    if ((targetStatus === "requested" || targetStatus === "rejected") && (!notes || notes.trim().length < 5)) {
      setReviewError("Enter a clear explanation for the customer (at least 5 characters).");
      return;
    }
    setReviewingRmaId(rmaId);
    try {
      const formattedNotes =
        targetStatus === "requested"
          ? `Awaiting customer clarification: ${notes!.trim()}`
          : notes?.trim() || undefined;
      const res = await fetch("/api/admin/rma", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rmaId,
          status: targetStatus,
          adminNotes: formattedNotes,
          ...(resolutionType ? { resolutionType } : {}),
          ...(resolutionOutcome ? { resolutionOutcome } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not update claim status.");
      }
      if (targetStatus === "approved" && resolutionType === "return_required") {
        setReviewSuccess(
          `Return agreed (${getOutcomeLabel(resolutionOutcome)}). Waiting for customer to drop off or ship the item back.`
        );
      } else if (targetStatus === "approved") {
        setReviewSuccess("Direct refund approved. Refund controls are ready below.");
        setReturnRequestId(rmaId);
      } else if (targetStatus === "item_received") {
        setReviewSuccess("Returned item marked as received at store. Complete bench inspection next.");
      } else if (targetStatus === "inspected") {
        setReviewSuccess("Bench inspection passed. Complete the agreed resolution below.");
        setReturnRequestId(rmaId);
      } else if (targetStatus === "requested") {
        setReviewSuccess("Clarification sent. Ticket remains open for the customer to reply.");
      } else {
        setReviewSuccess("Claim permanently rejected and closed.");
      }
      setActionExplanation("");
      setOverrideOutcome(null);
      await loadRefundData();
      await onRefundRecorded?.();
    } catch (err: any) {
      setReviewError(err?.message || "Failed to update claim.");
    } finally {
      setReviewingRmaId(null);
    }
  };

  const handleRevertRma = async (rmaId: string) => {
    setReviewError(null);
    setReviewSuccess(null);
    setReviewingRmaId(rmaId);
    try {
      const res = await fetch("/api/admin/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revert_rma", rmaId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not undo workflow step.");
      }
      setOverrideOutcome(null);
      setShowGoodwillRefund(false);
      setReviewSuccess(data.message || "Moved back to the previous workflow step.");
      await loadRefundData();
      await onRefundRecorded?.();
    } catch (err: any) {
      setReviewError(err?.message || "Failed to undo workflow step.");
    } finally {
      setReviewingRmaId(null);
    }
  };

  const handleConfirmNextAction = async (rma: ReturnRequestSummary) => {
    switch (selectedNextAction) {
      case "unit_exchange":
        await handleReviewClaim(
          rma.id,
          "approved",
          "Return agreed for Unit Exchange. Waiting for customer to return the original unit for bench verification.",
          "return_required",
          "exchange"
        );
        break;
      case "warranty_repair":
        await handleReviewClaim(
          rma.id,
          "approved",
          "Return agreed for Warranty Repair. Waiting for customer to drop off or ship the unit to our bench.",
          "return_required",
          "repair"
        );
        break;
      case "return_refund":
        await handleReviewClaim(
          rma.id,
          "approved",
          "Return agreed for Refund. Waiting for customer to return the item before payout.",
          "return_required",
          "refund"
        );
        break;
      case "direct_refund":
        await handleReviewClaim(
          rma.id,
          "approved",
          "Approved for direct refund without item return.",
          "refund_only",
          "refund"
        );
        break;
      case "clarify":
        await handleReviewClaim(rma.id, "requested", actionExplanation);
        break;
      case "reject":
        await handleReviewClaim(rma.id, "rejected", actionExplanation);
        break;
    }
  };

  const handleProofUpload = async (file: File) => {
    setIsUploadingProof(true);
    setSubmitError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/admin/upload", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok || !data.success || !data.url) {
        throw new Error(data.error || "Could not upload proof of transfer.");
      }
      setProofImageUrl(data.url);
    } catch (err: any) {
      setSubmitError(err?.message || "Proof upload failed.");
    } finally {
      setIsUploadingProof(false);
    }
  };

  const handleReconcile = async (operationId: string) => {
    setIsSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      const res = await fetch("/api/admin/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconcile", orderId: order.id, operationId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not reconcile refund operation.");
      }
      setSubmitSuccess(
        data.pending
          ? "Refund is still awaiting provider confirmation."
          : "Refund confirmed and reconciled."
      );
      await loadRefundData();
      await onRefundRecorded?.();
    } catch (err: any) {
      setSubmitError(err?.message || "Reconciliation failed.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitSuccess(null);

    const parsedAmount = amountInput ? Number(amountInput) : 0;
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
      setSubmitError("Enter a valid refund amount in Rupiah.");
      return;
    }
    if (parsedAmount > remainingRefundable) {
      setSubmitError(`Refund amount cannot exceed remaining balance (${formatRupiah(remainingRefundable)}).`);
      return;
    }
    if (!reason.trim()) {
      setSubmitError("Enter a refund reason.");
      return;
    }
    if (mode === "manual") {
      if (!isSuperAdmin) {
        setSubmitError("Only a Super Admin can record manual bank-transfer refunds.");
        return;
      }
      if (transferReference.trim().length < 3) {
        setSubmitError("Enter the bank transfer reference / receipt number (at least 3 characters).");
        return;
      }
      if (!confirmedTransfer) {
        setSubmitError("Confirm that funds have already been transferred from the business bank account.");
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const payload =
        mode === "manual"
          ? {
              action: "manual_refund",
              orderId: order.id,
              amount: parsedAmount,
              reason: reason.trim(),
              returnRequestId: returnRequestId || undefined,
              bankName: bankName.trim() || undefined,
              accountNumber: accountNumber.trim() || undefined,
              accountHolder: accountHolder.trim() || undefined,
              transferReference: transferReference.trim(),
              transferredAt: transferredAt ? new Date(transferredAt).toISOString() : undefined,
              proofImageUrl: proofImageUrl || undefined,
              operatorNotes: operatorNotes.trim() || undefined,
            }
          : {
              action: "refund",
              orderId: order.id,
              amount: parsedAmount,
              reason: reason.trim(),
              returnRequestId: returnRequestId || undefined,
            };

      const res = await fetch("/api/admin/rma", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKeyRef.current,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Refund could not be processed.");
      }

      idempotencyKeyRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-refund`;

      setSubmitSuccess(
        mode === "manual"
          ? `Manual bank-transfer refund of ${formatRupiah(parsedAmount)} recorded.`
          : `Midtrans API refund of ${formatRupiah(parsedAmount)} submitted.`
      );
      setReason("");
      setTransferReference("");
      setBankName("");
      setAccountNumber("");
      setAccountHolder("");
      setTransferredAt("");
      setProofImageUrl("");
      setOperatorNotes("");
      setConfirmedTransfer(false);
      setShowGoodwillRefund(false);
      hasInitializedAmountRef.current = false;
      setAmountInput("");
      await loadRefundData();
      await onRefundRecorded?.();
    } catch (err: any) {
      setSubmitError(err?.message || "Failed to record refund.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateReturnCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCaseReason.trim()) {
      setCreateCaseError("Select a reason for the return case.");
      return;
    }
    setCreatingCase(true);
    setCreateCaseError(null);
    setReviewError(null);
    setReviewSuccess(null);
    try {
      const res = await fetch("/api/admin/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_return",
          orderId: order.id,
          reason: newCaseReason,
          customerNotes: newCaseNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not create return case.");
      }
      setShowCreateCase(false);
      setNewCaseReason("defective");
      setNewCaseNotes("");
      setReviewSuccess(`Return case ${data.returnRequest?.rma_number || ""} created.`);
      await loadRefundData();
      if (data.returnRequest?.id) setActiveRmaId(data.returnRequest.id);
      await onRefundRecorded?.();
    } catch (err: any) {
      setCreateCaseError(err?.message || "Failed to create return case.");
    } finally {
      setCreatingCase(false);
    }
  };

  const canRefundOrder = Boolean(order.paid_at) && order.status !== "cancelled" && remainingRefundable > 0;
  const canCreateReturnCase = canWriteRefunds && Boolean(order.paid_at) && order.status !== "cancelled";
  const hasAnyCaseOrRefund = returnRequests.length > 0 || operations.length > 0;

  const renderRefundFormBlock = () => {
    if (!canRefundOrder || !canWriteRefunds) {
      return (
        <div className="rounded-xl border border-white/10 bg-black/30 p-3.5 text-xs text-slate-300">
          {remainingRefundable <= 0
            ? "This order has already been fully refunded."
            : "Refund actions require a paid, active order and refund permissions."}
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {orderItems.length > 0 && (
          <RefundOrderBreakdown
            orderId={order.id}
            orderItems={orderItems}
            orderFinancials={orderFinancials}
            outboundSerials={outboundSerials}
            remainingRefundable={remainingRefundable}
            showTopBorder={false}
            interactive={!hasUnresolvedOp}
            onApplyCalculatedAmount={(amount, suggestedReason) => {
              setAmountInput(String(amount));
              if (suggestedReason && !reason.trim()) {
                setReason(suggestedReason);
              }
            }}
          />
        )}

        <form onSubmit={handleSubmitRefund} className="space-y-4 pt-2 border-t border-white/10">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                Refund Channel Mode
              </span>
              {!manualOnly && isSuperAdmin && (
                <div className="inline-flex rounded-lg border border-white/10 bg-black/30 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setMode("midtrans")}
                    className={`min-h-[44px] px-3 rounded-md font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] ${
                      mode === "midtrans"
                        ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Midtrans API Refund
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("manual")}
                    className={`min-h-[44px] px-3 rounded-md font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] ${
                      mode === "manual"
                        ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Manual Bank Transfer Fallback
                  </button>
                </div>
              )}
            </div>

            {manualOnly ? (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 flex items-start gap-2.5">
                <Landmark className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <strong>Manual Bank Transfer Required:</strong> Payments via{" "}
                  <span className="font-semibold">{order.payment_method}</span> cannot be reversed through
                  Midtrans API. Transfer funds from your business account first, then record the details below.
                </div>
              </div>
            ) : mode === "manual" ? (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <strong>Super Admin Manual Fallback Active:</strong> Use for expired API refund windows, partial e-wallet refunds, or acquirer outages.
                </div>
              </div>
            ) : null}
          </div>

          {hasUnresolvedOp && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-200 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Reconcile the pending refund operation on the right before starting another refund.</span>
            </div>
          )}

          {mode === "manual" && !isSuperAdmin ? (
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-300">
              Only a <strong>Super Admin</strong> can record manual bank-transfer refunds.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-300 font-semibold">Refund Amount (IDR) *</span>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-semibold select-none">
                      Rp
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      placeholder="0"
                      value={formatRupiahDigits(amountInput)}
                      onChange={(e) => setAmountInput(parseRupiahDigits(e.target.value))}
                      className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-black/40 border border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-300 font-semibold">Linked Approved RMA (Optional)</span>
                  <select
                    value={returnRequestId}
                    onChange={(e) => setReturnRequestId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-emerald-400"
                  >
                    <option value="">None (direct order refund)</option>
                    {eligibleRefundReturns.map((rma) => (
                      <option key={rma.id} value={rma.id}>
                        {rma.rma_number} ({rma.status})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="text-slate-300 font-semibold">Refund Reason *</span>
                  <input
                    type="text"
                    required
                    maxLength={500}
                    placeholder="e.g., Customer returned defective RAM kit after bench inspection"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-emerald-400"
                  />
                </label>

                {mode === "manual" && (
                  <>
                    <label className="space-y-1">
                      <span className="text-slate-300 font-semibold">Destination Bank Name</span>
                      <input
                        type="text"
                        maxLength={80}
                        placeholder="e.g., BCA, Bank Mandiri, BNI"
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-emerald-400"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-300 font-semibold">Recipient Account Number</span>
                      <input
                        type="text"
                        maxLength={40}
                        placeholder="e.g., 5270123456"
                        value={accountNumber}
                        onChange={(e) => setAccountNumber(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-emerald-400"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-300 font-semibold">Recipient Account Holder Name</span>
                      <input
                        type="text"
                        maxLength={120}
                        placeholder="Matches verified customer name"
                        value={accountHolder}
                        onChange={(e) => setAccountHolder(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-emerald-400"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-300 font-semibold">Bank Transfer Reference / Receipt No *</span>
                      <input
                        type="text"
                        required
                        minLength={3}
                        maxLength={120}
                        placeholder="e.g., BIFAST-20261216-99812"
                        value={transferReference}
                        onChange={(e) => setTransferReference(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-emerald-400"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-300 font-semibold">Transfer Date &amp; Time</span>
                      <input
                        type="datetime-local"
                        value={transferredAt}
                        onChange={(e) => setTransferredAt(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-emerald-400"
                      />
                    </label>
                    <div className="space-y-1">
                      <span className="text-slate-300 font-semibold block">Proof of Transfer Receipt (Image)</span>
                      <div className="flex items-center gap-2">
                        <label className="min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold inline-flex items-center gap-2 cursor-pointer">
                          <Upload className="w-4 h-4" />
                          <span>{isUploadingProof ? "Uploading..." : proofImageUrl ? "Replace Receipt" : "Upload Receipt"}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            disabled={isUploadingProof}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void handleProofUpload(file);
                            }}
                          />
                        </label>
                        {proofImageUrl && (
                          <a
                            href={proofImageUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-emerald-400 hover:underline truncate max-w-[160px]"
                          >
                            Uploaded receipt
                          </a>
                        )}
                      </div>
                    </div>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-slate-300 font-semibold">Internal Finance / Operator Notes</span>
                      <textarea
                        rows={2}
                        maxLength={1000}
                        placeholder="Optional bank account source, approval ticket, or reconciliation notes..."
                        value={operatorNotes}
                        onChange={(e) => setOperatorNotes(e.target.value)}
                        className="w-full p-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-emerald-400"
                      />
                    </label>
                    <label className="sm:col-span-2 flex items-start gap-2.5 text-xs text-slate-200 bg-black/30 border border-white/10 rounded-xl p-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmedTransfer}
                        onChange={(e) => setConfirmedTransfer(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        I confirm I have already sent this bank transfer from our business account and verified the transfer reference above. Recording this refund does not automatically restock returned inventory.
                      </span>
                    </label>
                  </>
                )}
              </div>

              {submitError && (
                <div role="alert" className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-200">
                  {submitError}
                </div>
              )}
              {submitSuccess && (
                <div role="status" className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{submitSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || isUploadingProof || hasUnresolvedOp}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting
                  ? "Recording..."
                  : mode === "manual"
                  ? "Record Manual Bank-Transfer Refund"
                  : "Issue Midtrans API Refund"}
              </button>
            </>
          )}
        </form>
      </div>
    );
  };

  const renderProofGallery = (photos?: string[] | null, keyPrefix = "proof") => {
    if (!Array.isArray(photos) || photos.length === 0) return null;
    return (
      <div className="space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
          Customer Proof Attachments ({photos.length})
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {photos.map((photo, idx) => {
            const isVideo = isVideoEvidenceUrl(photo);
            return (
              <a
                key={`${keyPrefix}-${idx}`}
                href={photo}
                target="_blank"
                rel="noopener noreferrer"
                className="group block overflow-hidden rounded-xl border border-white/10 bg-black/30 hover:border-[#37baf2]/60 transition-colors"
              >
                {isVideo ? (
                  <div className="h-20 w-full flex flex-col items-center justify-center gap-1 bg-zinc-900/80 text-slate-200 group-hover:text-[#37baf2]">
                    <Video className="w-5 h-5 text-amber-400" />
                    <span className="text-[10px] font-bold">Play Video</span>
                  </div>
                ) : (
                  <img
                    src={photo}
                    alt={`Proof ${idx + 1}`}
                    className="h-20 w-full object-cover group-hover:scale-105 transition-transform"
                  />
                )}
                <div className="px-2 py-1 text-[10px] text-slate-300 flex items-center justify-between">
                  <span>{isVideo ? `Video ${idx + 1}` : `Photo ${idx + 1}`}</span>
                  <ExternalLink className="w-3 h-3 text-[#37baf2]" />
                </div>
              </a>
            );
          })}
        </div>
      </div>
    );
  };

  const renderLifecycleStepper = (rma: ReturnRequestSummary) => {
    const isDirect =
      rma.resolution_type === "refund_only" ||
      (rma.status === "approved" && rma.resolution_type !== "return_required");
    const isRejected = rma.status === "rejected";
    const isFailed = isClaimFailedRma(rma);
    const finalLabel = isRejected ? (isFailed ? "Claim Failed" : "Rejected") : "Resolved";

    const steps = isDirect
      ? [
          { key: "requested", label: "Claim Received" },
          { key: "approved", label: "Refund Approved" },
          { key: "resolved", label: finalLabel },
        ]
      : [
          { key: "requested", label: "Claim Received" },
          { key: "return_agreed", label: "Return Agreed" },
          { key: "inspected", label: "Bench Inspected" },
          { key: "resolved", label: finalLabel },
        ];

    const currentIdx = (() => {
      if (rma.status === "completed" || rma.status === "rejected") return steps.length - 1;
      if (isDirect) return rma.status === "requested" ? 0 : 1;
      if (rma.status === "requested") return 0;
      if (rma.status === "approved" || rma.status === "item_received") return 1;
      if (rma.status === "inspected") return 2;
      return 0;
    })();

    const isCompletedCase = rma.status === "completed";

    return (
      <div className="py-1" aria-label="RMA workflow progress">
        <div
          className="grid gap-2 text-center"
          style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
        >
          {steps.map((step, idx) => {
            const isRejectedStep = isRejected && idx === currentIdx;
            const isDone = isCompletedCase ? true : idx < currentIdx;
            const isCurrent = !isCompletedCase && idx === currentIdx;

            const lineBeforeColor =
              idx === 0
                ? "bg-transparent"
                : isRejectedStep
                ? "bg-red-500"
                : idx <= currentIdx || isCompletedCase
                ? "bg-emerald-500"
                : "bg-white/10";
            const lineAfterColor =
              idx === steps.length - 1
                ? "bg-transparent"
                : idx < currentIdx || isCompletedCase
                ? isRejected && idx + 1 === currentIdx
                  ? "bg-red-500"
                  : "bg-emerald-500"
                : "bg-white/10";
            const circleColor = isRejectedStep
              ? "bg-red-500 text-white ring-4 ring-red-500/20"
              : isDone
              ? "bg-emerald-500 text-zinc-950"
              : isCurrent
              ? "bg-[#37baf2] text-[#0A0B0E] ring-4 ring-[#37baf2]/20"
              : "bg-white/10 text-slate-400";

            return (
              <div key={step.key} className="space-y-1.5">
                <div className="flex items-center">
                  <div className={`w-full h-1 rounded-full transition-colors duration-300 ${lineBeforeColor}`} />
                  <div
                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px] font-bold transition-all duration-300 ${circleColor}`}
                  >
                    {isRejectedStep ? "✕" : isDone ? "✓" : idx + 1}
                  </div>
                  <div className={`w-full h-1 rounded-full transition-colors duration-300 ${lineAfterColor}`} />
                </div>
                <p
                  className={`text-[11px] leading-tight transition-colors duration-200 ${
                    isRejectedStep
                      ? "text-red-300 font-semibold"
                      : isCurrent
                      ? "text-white font-semibold"
                      : isDone
                      ? "text-slate-300"
                      : "text-slate-500"
                  }`}
                >
                  {step.label}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderActiveRmaStage = (rma: ReturnRequestSummary) => {
    const claimBadge = getClaimStatusBadge(rma.status, rma);
    const isClosed = rma.status === "completed" || rma.status === "rejected";
    const isClaimFailed = isClaimFailedRma(rma);
    const agreedOutcome = resolveEffectiveOutcome(rma);
    const activeStageOutcome = overrideOutcome || agreedOutcome;

    // STAGE 4: COMPLETED, CLAIM FAILED, OR REJECTED
    if (isClosed) {
      const isCompleted = rma.status === "completed";
      return (
        <div className="space-y-4">
          <div
            className={`rounded-xl border p-4 space-y-3 ${
              isCompleted
                ? "border-emerald-500/30 bg-emerald-500/15"
                : "border-red-500/30 bg-red-500/15"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-sm font-bold text-white flex items-center gap-2">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${isCompleted ? "text-emerald-300" : "text-red-300"}`}
                  />
                  <span>
                    {isCompleted
                      ? `Case Resolved: ${getOutcomeLabel(agreedOutcome)}`
                      : isClaimFailed
                      ? "Case Closed: Claim Failed"
                      : "Claim Permanently Rejected"}
                  </span>
                </div>
                <div className="text-xs text-slate-300">
                  {rma.rma_number}
                  {rma.resolved_at ? ` · Closed ${new Date(rma.resolved_at).toLocaleString("id-ID")}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {canWriteRefunds && (
                  <button
                    type="button"
                    disabled={reviewingRmaId === rma.id}
                    onClick={() => void handleRevertRma(rma.id)}
                    className="min-h-[44px] px-3 rounded-xl border border-white/15 bg-black/30 hover:bg-black/50 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{reviewingRmaId === rma.id ? "Undoing..." : "Undo"}</span>
                  </button>
                )}
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${claimBadge.classes}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${claimBadge.dotColor}`} />
                  <span>{claimBadge.label}</span>
                </span>
              </div>
            </div>

            {rma.admin_notes && (
              <div className="rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-slate-200 leading-relaxed">
                {rma.admin_notes}
              </div>
            )}
          </div>

          {/* Quiet collapsible archive for original claim details & proof */}
          <details className="rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-xs">
            <summary className="cursor-pointer font-semibold text-slate-300 hover:text-white">
              Original Claim Archive ({formatClaimReasonLabel(rma.reason)})
            </summary>
            <div className="pt-3 mt-2.5 border-t border-white/10 space-y-3">
              {rma.customer_notes && (
                <p className="text-slate-300 whitespace-pre-wrap leading-relaxed">{rma.customer_notes}</p>
              )}
              {renderProofGallery(rma.photos, `${rma.id}-archive`)}
            </div>
          </details>

          {/* Refund form stays hidden by default after non-refund completion */}
          {canRefundOrder && canWriteRefunds && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-400">
                  Refund controls are hidden because this case is closed.
                </span>
                <button
                  type="button"
                  onClick={() => setShowGoodwillRefund((prev) => !prev)}
                  className="text-slate-300 hover:text-white underline font-semibold cursor-pointer"
                >
                  {showGoodwillRefund ? "Hide separate refund form" : "Need a separate goodwill refund?"}
                </button>
              </div>
              {showGoodwillRefund && (
                <div className="rounded-xl border border-white/10 bg-black/30 p-4">
                  {renderRefundFormBlock()}
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    // STAGE 1: REQUESTED (NEW CLAIM - SINGLE NEXT-ACTION LIST)
    if (rma.status === "requested") {
      const needsExplanation = selectedNextAction === "clarify" || selectedNextAction === "reject";
      const nextActionOptions: Array<{
        id: NextActionOption;
        title: string;
        desc: string;
      }> = [
        {
          id: "unit_exchange",
          title: "Unit Exchange (Return Item First)",
          desc: "Moves to Return Agreed. Customer returns the unit first, then you inspect and record the new replacement S/N.",
        },
        {
          id: "warranty_repair",
          title: "Warranty Repair (Return Item First)",
          desc: "Moves to Return Agreed. Customer returns the unit for bench repair, then you close without monetary refund.",
        },
        {
          id: "return_refund",
          title: "Return & Refund (Return Item First)",
          desc: "Moves to Return Agreed. Customer returns the unit first; refund unlocks only after bench inspection passes.",
        },
        {
          id: "direct_refund",
          title: "Direct Refund (No Return Required)",
          desc: "Skips physical return and opens only the refund payout form and partial-refund calculator.",
        },
        {
          id: "clarify",
          title: "Request Clarification (Keep Ticket Open)",
          desc: "Send an explanation or ask for more photos/video while keeping this claim open.",
        },
        {
          id: "reject",
          title: "Permanently Reject & Close",
          desc: "Decline and close this claim with a recorded reason.",
        },
      ];

      return (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-white/10">
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Customer Claim · {rma.rma_number}
              </div>
              <div className="text-sm font-bold text-white">{formatClaimReasonLabel(rma.reason)}</div>
              {rma.requested_at && (
                <div className="text-[11px] text-slate-400">
                  Submitted {new Date(rma.requested_at).toLocaleString("id-ID")}
                </div>
              )}
            </div>
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${claimBadge.classes}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${claimBadge.dotColor}`} />
              <span>{claimBadge.label}</span>
            </span>
          </div>

          {rma.customer_notes && (
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Customer Explanation
              </div>
              <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">{rma.customer_notes}</p>
            </div>
          )}

          <ClaimSerialVerification customerNotes={rma.customer_notes} outboundSerials={outboundSerials} />

          {renderProofGallery(rma.photos, `${rma.id}-req`)}

          {rma.admin_notes && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/15 p-3 text-xs text-amber-200">
              <strong className="block text-[10px] uppercase tracking-wider mb-0.5">Previous Staff Note</strong>
              <span>{rma.admin_notes}</span>
            </div>
          )}

          {canWriteRefunds && (
            <div className="pt-3 border-t border-white/10 space-y-3">
              <div className="space-y-1.5">
                <label htmlFor={`next-action-select-${rma.id}`} className="block text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  Choose Next Action
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <select
                    id={`next-action-select-${rma.id}`}
                    value={selectedNextAction}
                    onChange={(e) => {
                      setSelectedNextAction(e.target.value as NextActionOption);
                      setReviewError(null);
                    }}
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-xs font-medium text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] focus:border-[#37baf2] cursor-pointer"
                  >
                    {nextActionOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.title}
                      </option>
                    ))}
                  </select>
                  {!needsExplanation && (
                    <button
                      type="button"
                      disabled={reviewingRmaId === rma.id}
                      onClick={() => void handleConfirmNextAction(rma)}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-[#37baf2] hover:brightness-110 text-[#0A0B0E] font-bold text-xs transition-colors disabled:opacity-50 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]"
                    >
                      {reviewingRmaId === rma.id ? "Updating..." : "Confirm Next Action"}
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {nextActionOptions.find((opt) => opt.id === selectedNextAction)?.desc}
                </p>
              </div>

              {needsExplanation && (
                <>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-white">
                      {selectedNextAction === "reject" ? "Rejection Reason (Required)" : "Clarification Message to Customer (Required)"}
                    </span>
                    <textarea
                      rows={3}
                      required
                      maxLength={1500}
                      placeholder="e.g., Please send a clear photo of the S/N sticker on the GPU backplate in Messages so we can verify the unit."
                      value={actionExplanation}
                      onChange={(e) => setActionExplanation(e.target.value)}
                      className="w-full p-3 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#37baf2]"
                    />
                  </label>

                  <button
                    type="button"
                    disabled={reviewingRmaId === rma.id}
                    onClick={() => void handleConfirmNextAction(rma)}
                    className={`min-h-[44px] px-4 py-2 rounded-xl font-bold text-xs transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] ${
                      selectedNextAction === "reject"
                        ? "bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200"
                        : "bg-[#37baf2] hover:brightness-110 text-[#0A0B0E]"
                    }`}
                  >
                    {reviewingRmaId === rma.id ? "Updating..." : "Confirm Next Action"}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      );
    }

    // STAGE 2: RETURN AGREED (WAITING FOR CUSTOMER RETURN -> RECEIVE -> INSPECT)
    if (rma.resolution_type === "return_required" && (rma.status === "approved" || rma.status === "item_received")) {
      return (
        <div className="space-y-4">
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/15 p-4 space-y-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                  Stage 2 · Return Agreed ({getOutcomeLabel(agreedOutcome)})
                </div>
                <div className="text-sm font-bold text-white">
                  {rma.status === "approved"
                    ? "Waiting for Customer to Return Product"
                    : "Item Received at Store · Ready for Bench Inspection"}
                </div>
              </div>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${claimBadge.classes}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${claimBadge.dotColor}`} />
                <span>{claimBadge.label}</span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-white/10 bg-black/30 p-3">
              <div className="space-y-0.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Agreed Resolution After Inspection
                </div>
                <div className="font-semibold text-white">{getOutcomeLabel(agreedOutcome)}</div>
              </div>
              <div className="space-y-0.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Customer Return Method
                </div>
                <div className="font-semibold text-white">
                  {rma.return_handoff_method === "in_person"
                    ? "Drop Off In Person at Store (Locked)"
                    : rma.return_handoff_method === "courier"
                    ? `Ship Back via Courier${rma.return_courier ? ` (${rma.return_courier})` : ""} (Locked)`
                    : "Waiting for customer selection"}
                </div>
                {rma.return_tracking_number && (
                  <div className="font-mono text-[11px] text-sky-300">
                    Waybill: {rma.return_tracking_number}
                  </div>
                )}
              </div>
              {rma.status === "approved" && (() => {
                const countdown = formatAdminReturnDeadline(rma.return_deadline_at);
                if (!countdown) return null;
                return (
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      14-Day Return Window
                    </div>
                    <div
                      className={`font-semibold ${
                        countdown.expired
                          ? "text-red-300"
                          : countdown.urgent
                          ? "text-amber-300"
                          : "text-emerald-300"
                      }`}
                    >
                      {countdown.text}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canWriteRefunds && rma.status === "approved" && (
                <button
                  type="button"
                  disabled={reviewingRmaId === rma.id}
                  onClick={() =>
                    void handleReviewClaim(
                      rma.id,
                      "item_received",
                      `Returned item physically received at store for ${getOutcomeLabel(agreedOutcome)}.`
                    )
                  }
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#37baf2] hover:brightness-110 text-[#0A0B0E] font-bold text-xs inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <PackageCheck className="w-4 h-4" />
                  <span>{reviewingRmaId === rma.id ? "Updating..." : "Confirm Item Received at Store"}</span>
                </button>
              )}

              {canWriteRefunds && rma.status === "item_received" && (
                <button
                  type="button"
                  disabled={reviewingRmaId === rma.id}
                  onClick={() =>
                    void handleReviewClaim(
                      rma.id,
                      "inspected",
                      `Bench inspection passed. Ready to complete ${getOutcomeLabel(agreedOutcome)}.`
                    )
                  }
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {reviewingRmaId === rma.id
                      ? "Updating..."
                      : `Mark Inspection Passed (Proceed to ${getOutcomeLabel(agreedOutcome)})`}
                  </span>
                </button>
              )}

              {canWriteRefunds && rma.status === "approved" && (
                <button
                  type="button"
                  disabled={reviewingRmaId === rma.id}
                  onClick={() => {
                    if (closingFailRmaId === rma.id) {
                      setClosingFailRmaId(null);
                      setCloseFailReason("");
                    } else {
                      setClosingFailRmaId(rma.id);
                      setCloseFailReason("");
                      setReviewError(null);
                    }
                  }}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 text-red-200 font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{closingFailRmaId === rma.id ? "Cancel Close" : "Close Case (Claim Failed)"}</span>
                </button>
              )}

              {canWriteRefunds && rma.status === "item_received" && (
                <button
                  type="button"
                  disabled={reviewingRmaId === rma.id}
                  onClick={() => {
                    if (closingFailRmaId === rma.id) {
                      setClosingFailRmaId(null);
                      setCloseFailReason("");
                    } else {
                      setClosingFailRmaId(rma.id);
                      setCloseFailReason("");
                      setReviewError(null);
                    }
                  }}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 text-red-200 font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{closingFailRmaId === rma.id ? "Cancel" : "Inspection Failed (Claim Failed)"}</span>
                </button>
              )}

              {canWriteRefunds && (
                <button
                  type="button"
                  disabled={reviewingRmaId === rma.id}
                  onClick={() => void handleRevertRma(rma.id)}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-white/15 bg-black/30 hover:bg-black/50 text-slate-200 hover:text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Undo Step</span>
                </button>
              )}
            </div>

            {canWriteRefunds && rma.status === "item_received" && closingFailRmaId === rma.id && (
              <div className="pt-3 border-t border-white/10 space-y-3 animate-panel-reveal">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-red-200">
                    Mark Bench Inspection Failed (Return Item to Customer)
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Closes this claim as Claim Failed with no refund or replacement. Use when bench testing finds no covered fault and the item is being returned to the customer.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    "No fault found on bench test; item functions normally and will be returned to customer.",
                    "Physical or user-induced damage not covered under warranty; item will be returned to customer.",
                    "Serial number mismatch or tampered unit; item will be returned to customer.",
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCloseFailReason(preset)}
                      className={`min-h-[44px] px-3 rounded-lg text-[11px] font-medium text-left transition-colors cursor-pointer ${
                        closeFailReason === preset
                          ? "bg-red-500/30 text-red-100 border border-red-400/50"
                          : "bg-black/30 hover:bg-black/50 text-slate-300 border border-white/10"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  maxLength={1200}
                  placeholder="Enter bench findings and return-to-customer shipping or pickup notes (required)..."
                  value={closeFailReason}
                  onChange={(e) => setCloseFailReason(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-red-400"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={reviewingRmaId === rma.id || closeFailReason.trim().length < 3}
                    onClick={async () => {
                      const trimmed = closeFailReason.trim();
                      if (trimmed.length < 3) return;
                      await handleReviewClaim(
                        rma.id,
                        "rejected",
                        `${CLAIM_FAILED_PREFIX} Bench inspection failed: ${trimmed}`
                      );
                      setClosingFailRmaId(null);
                      setCloseFailReason("");
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs disabled:opacity-50 cursor-pointer"
                  >
                    {reviewingRmaId === rma.id ? "Closing..." : "Confirm Inspection Failed"}
                  </button>
                  <button
                    type="button"
                    disabled={reviewingRmaId === rma.id}
                    onClick={() => {
                      setClosingFailRmaId(null);
                      setCloseFailReason("");
                    }}
                    className="min-h-[44px] px-3.5 rounded-xl bg-black/30 hover:bg-black/50 text-slate-300 font-semibold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {canWriteRefunds && rma.status === "approved" && closingFailRmaId === rma.id && (
              <div className="pt-3 border-t border-white/10 space-y-3 animate-panel-reveal">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-red-200">
                    Close Case Manually as Claim Failed
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Use this when the customer fails to return the item, becomes uncooperative, or submits a fraudulent claim.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    "Customer did not return the item",
                    "Uncooperative or unresponsive customer",
                    "Suspected fraudulent claim",
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCloseFailReason(preset)}
                      className={`min-h-[44px] px-3 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                        closeFailReason === preset
                          ? "bg-red-500/30 text-red-100 border border-red-400/50"
                          : "bg-black/30 hover:bg-black/50 text-slate-300 border border-white/10"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  maxLength={1200}
                  placeholder="Enter reason for closing this case as Claim Failed (required)..."
                  value={closeFailReason}
                  onChange={(e) => setCloseFailReason(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-red-400"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={reviewingRmaId === rma.id || closeFailReason.trim().length < 3}
                    onClick={async () => {
                      const trimmed = closeFailReason.trim();
                      if (trimmed.length < 3) return;
                      await handleReviewClaim(
                        rma.id,
                        "rejected",
                        `${CLAIM_FAILED_PREFIX} Closed manually by staff: ${trimmed}`
                      );
                      setClosingFailRmaId(null);
                      setCloseFailReason("");
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs disabled:opacity-50 cursor-pointer"
                  >
                    {reviewingRmaId === rma.id ? "Closing..." : "Confirm Close as Claim Failed"}
                  </button>
                  <button
                    type="button"
                    disabled={reviewingRmaId === rma.id}
                    onClick={() => {
                      setClosingFailRmaId(null);
                      setCloseFailReason("");
                    }}
                    className="min-h-[44px] px-3.5 rounded-xl bg-black/30 hover:bg-black/50 text-slate-300 font-semibold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          <details className="rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-xs">
            <summary className="cursor-pointer font-semibold text-slate-300 hover:text-white">
              View Original Claim &amp; Proof ({formatClaimReasonLabel(rma.reason)})
            </summary>
            <div className="pt-3 mt-2.5 border-t border-white/10 space-y-3">
              {rma.customer_notes && (
                <p className="text-slate-300 whitespace-pre-wrap leading-relaxed">{rma.customer_notes}</p>
              )}
              <ClaimSerialVerification customerNotes={rma.customer_notes} outboundSerials={outboundSerials} />
              {renderProofGallery(rma.photos, `${rma.id}-s2`)}
            </div>
          </details>
        </div>
      );
    }

    // STAGE 3: READY TO EXECUTE THE CHOSEN RESOLUTION (ONLY THE CHOSEN PATH IS SHOWN!)
    return (
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div className="space-y-0.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              {rma.resolution_type !== "return_required"
                ? "Direct Refund Approved"
                : "Bench Inspection Passed · Execute Agreed Resolution"}
            </div>
            <div className="text-sm font-bold text-white">{getOutcomeLabel(activeStageOutcome)}</div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {rma.resolution_type === "return_required" && canWriteRefunds && (
              <label className="inline-flex items-center gap-2 text-xs">
                <span className="text-slate-400 font-semibold whitespace-nowrap">Resolution:</span>
                <select
                  aria-label="Change resolution outcome after bench inspection"
                  value={activeStageOutcome}
                  onChange={(e) => {
                    const next = e.target.value as "refund" | "exchange" | "repair";
                    setOverrideOutcome(next === agreedOutcome ? null : next);
                  }}
                  className="min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-xs font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] focus:border-[#37baf2] cursor-pointer"
                >
                  <option value="exchange">Unit Exchange</option>
                  <option value="repair">Warranty Repair</option>
                  <option value="refund">Monetary Refund</option>
                </select>
              </label>
            )}
            {canWriteRefunds && (
              <button
                type="button"
                disabled={reviewingRmaId === rma.id}
                onClick={() => void handleRevertRma(rma.id)}
                className="min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{reviewingRmaId === rma.id ? "Undoing..." : "Undo Step"}</span>
              </button>
            )}
          </div>
        </div>

        {overrideOutcome && overrideOutcome !== agreedOutcome && (
          <div className="text-[11px] text-amber-300">
            Resolution changed from <strong>{getOutcomeLabel(agreedOutcome)}</strong> to{" "}
            <strong>{getOutcomeLabel(overrideOutcome)}</strong> after bench inspection.
          </div>
        )}

        {activeStageOutcome === "exchange" && canWriteRefunds && (
          <RmaNonRefundCompletionForm
            orderId={order.id}
            rmaId={rma.id}
            orderItems={orderItems}
            outboundSerials={outboundSerials}
            forcedKind="replacement"
            onCompleted={async (message) => {
              setReviewSuccess(message);
              setOverrideOutcome(null);
              await loadRefundData();
              await onRefundRecorded?.();
            }}
          />
        )}

        {activeStageOutcome === "repair" && canWriteRefunds && (
          <RmaNonRefundCompletionForm
            orderId={order.id}
            rmaId={rma.id}
            orderItems={orderItems}
            outboundSerials={outboundSerials}
            forcedKind="repair"
            onCompleted={async (message) => {
              setReviewSuccess(message);
              setOverrideOutcome(null);
              await loadRefundData();
              await onRefundRecorded?.();
            }}
          />
        )}

        {activeStageOutcome === "refund" && renderRefundFormBlock()}
      </div>
    );
  };

  return (
    <div
      className={
        embedded
          ? "space-y-5"
          : "bg-[#12141A] rounded-2xl border border-white/10 p-5 sm:p-6 shadow-xl space-y-5"
      }
    >
      {/* Top Summary Bar */}
      {(hasAnyCaseOrRefund || !hideTitle) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${
            hasAnyCaseOrRefund ? "border-b border-white/5 pb-3" : ""
          }`}
        >
          <div className="space-y-1.5">
            {!hideTitle ? (
              <div className="flex items-center gap-2">
                <Banknote className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white tracking-tight uppercase">
                  Returns, Disputes &amp; Refunds
                </h2>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-slate-400">
              Refunded: <strong className="text-white">{formatRupiah(completedRefunded)}</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span className="text-slate-400">
              Remaining: <strong className="text-emerald-400">{formatRupiah(remainingRefundable)}</strong>
            </span>
            {hasAnyCaseOrRefund && canCreateReturnCase && (
              <button
                type="button"
                onClick={() => {
                  setCreateCaseError(null);
                  setShowCreateCase((prev) => !prev);
                }}
                className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#37baf2]" />
                <span>{showCreateCase ? "Cancel" : "Create Return Case"}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Empty State */}
      {!loading && !loadError && !hasAnyCaseOrRefund && !showCreateCase && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <p className="text-slate-400">
            {order.paid_at
              ? "No active return or refund case has been requested for this order."
              : "Return and refund cases can be opened once payment is confirmed."}
          </p>
          {canCreateReturnCase && (
            <button
              type="button"
              onClick={() => {
                setCreateCaseError(null);
                setShowCreateCase(true);
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#37baf2] hover:brightness-110 text-[#0A0B0E] font-bold text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create Return Case</span>
            </button>
          )}
        </div>
      )}

      {loading && !hasAnyCaseOrRefund && (
        <div className="text-xs text-slate-400 py-1">Checking return and refund status...</div>
      )}

      {loadError && (
        <div role="alert" className="text-xs text-red-300">
          {loadError}
        </div>
      )}

      {/* Manual Return Case Creation Form */}
      {showCreateCase && canCreateReturnCase && (
        <form onSubmit={handleCreateReturnCase} className="pb-4 border-b border-white/10 space-y-3 text-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
            Open Return / Dispute Case Manually
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                placeholder="Summary of what the customer reported via WhatsApp or phone..."
                className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-[#37baf2]"
              />
            </label>
          </div>
          {createCaseError && <p role="alert" className="text-red-300 text-xs">{createCaseError}</p>}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={creatingCase}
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

      {/* Multi-RMA Switcher (only if order has > 1 RMA) */}
      {returnRequests.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 font-semibold">Cases on this order:</span>
          {returnRequests.map((rma) => {
            const active = rma.id === activeRma?.id;
            return (
              <button
                key={rma.id}
                type="button"
                onClick={() => {
                  setActiveRmaId(rma.id);
                  setOverrideOutcome(null);
                  setShowGoodwillRefund(false);
                }}
                className={`min-h-[44px] px-3 rounded-xl border font-semibold cursor-pointer ${
                  active
                    ? "border-[#37baf2] bg-[#37baf2]/15 text-[#37baf2]"
                    : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                }`}
              >
                {rma.rma_number} ({getClaimStatusBadge(rma.status, rma).label})
              </button>
            );
          })}
        </div>
      )}

      {reviewError && (
        <div role="alert" className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-200 font-medium">
          {reviewError}
        </div>
      )}
      {reviewSuccess && (
        <div role="status" className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200 font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{reviewSuccess}</span>
        </div>
      )}

      {/* REDESIGN A: TWO-COLUMN WORKBENCH (flat layout with vertical divider & sticky right rail) */}
      {!loading && hasAnyCaseOrRefund && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN (7 cols): Active Stage Decision Area */}
          <div
            key={activeRma ? `${activeRma.id}-${activeRma.status}-${overrideOutcome || "default"}` : "direct-refund"}
            className="lg:col-span-7 space-y-4 min-w-0 animate-panel-reveal"
          >
            {activeRma ? (
              <>
                {renderLifecycleStepper(activeRma)}
                {renderActiveRmaStage(activeRma)}
              </>
            ) : (
              /* Direct refund order with no RMA case */
              <div className="space-y-4">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  Direct Order Refund
                </div>
                {renderRefundFormBlock()}
              </div>
            )}
          </div>

          {/* RIGHT COLUMN (5 cols): Sticky Persistent Order Items, Messages & Recorded Refunds */}
          <aside className="lg:col-span-5 lg:sticky lg:top-6 self-start lg:border-l lg:border-white/10 lg:pl-6 space-y-5 min-w-0">
            {/* Order Items & Active Serials (with Product Picture + Listing Hyperlink) */}
            {orderItems.length > 0 && (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Order Items &amp; Active Serials
                  </span>
                  {orderTaxSplit.ppn > 0 && (
                    <span className="text-[10px] text-slate-400">
                      PPN {orderTaxSplit.ratePercent}% incl.
                    </span>
                  )}
                </div>

                <div className="divide-y divide-white/10">
                  {orderItems.map((item) => {
                    const serialLine = serialsByLineId.get(item.id);
                    const allSerials: Array<{ number: string; shipment: string | null }> = [
                      ...(serialLine?.assigned || []),
                      ...(serialLine?.pending || []).map((number) => ({ number, shipment: null })),
                    ];
                    return (
                      <div key={item.id} className="py-2.5 first:pt-0 last:pb-0 space-y-2">
                        <div className="flex items-start gap-2.5">
                          {item.image ? (
                            <img
                              src={item.image}
                              alt={item.name}
                              className="w-10 h-10 rounded-lg object-cover border border-white/10 bg-black/40 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center shrink-0">
                              <Package className="w-4 h-4 text-slate-400" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            {item.product_url ? (
                              <a
                                href={item.product_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-semibold text-white hover:text-[#37baf2] hover:underline leading-snug inline-flex items-center gap-1"
                              >
                                <span className="line-clamp-2">{item.name}</span>
                                <ExternalLink className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
                              </a>
                            ) : (
                              <div className="font-semibold text-white leading-snug">{item.name}</div>
                            )}
                            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2">
                              {item.variant && <span>{item.variant}</span>}
                              <span>
                                {item.quantity} x {formatRupiah(item.unit_price)}
                              </span>
                            </div>
                          </div>
                          <div className="font-bold text-white whitespace-nowrap">
                            {formatRupiah(item.line_total)}
                          </div>
                        </div>

                        {(item.serial_tracking_required || allSerials.length > 0) && (
                          <div className="flex flex-wrap items-center gap-1.5 pl-12">
                            <Barcode className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                            {allSerials.length > 0 ? (
                              allSerials.map((entry) => (
                                <span
                                  key={`${item.id}-${entry.number}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold border border-sky-500/30 bg-sky-500/15 text-sky-300"
                                >
                                  {entry.number}
                                </span>
                              ))
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border border-amber-500/30 bg-amber-500/15 text-amber-300">
                                Not recorded yet
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <div className="flex flex-wrap gap-2">
                    {(orderFinancials?.shipping_fee ?? 0) > 0 && (
                      <span>Shipping: {formatRupiah(orderFinancials!.shipping_fee)}</span>
                    )}
                    {(orderFinancials?.assembly_fee ?? 0) > 0 && (
                      <span>Assembly: {formatRupiah(orderFinancials!.assembly_fee)}</span>
                    )}
                  </div>
                  <span>
                    Total: <strong className="text-white">{formatRupiah(orderFinancials?.total ?? order.total)}</strong>
                  </span>
                </div>
              </div>
            )}

            {/* Customer Messages (with Inline Attachments) */}
            {activeRma && (() => {
              const msgs = claimMessages.filter((m) => m.rma_id === activeRma.id);
              const isClosed = activeRma.status === "completed" || activeRma.status === "rejected";
              const pendingFiles = chatAttachments[activeRma.id] || [];
              return (
                <div className="pt-5 border-t border-white/10 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Customer Messages ({msgs.length})</span>
                    </span>
                    <span className="text-[11px] text-slate-400">{isClosed ? "Closed" : "Open"}</span>
                  </div>

                  {msgs.length === 0 ? (
                    <p className="text-[11px] text-slate-400">
                      No messages yet. Message the customer or request extra photos here.
                    </p>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                      {msgs.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex flex-col gap-1 text-xs ${
                            msg.sender_role === "staff" ? "items-end" : "items-start"
                          }`}
                        >
                          <div className="text-[10px] text-slate-400">
                            <span className="font-semibold text-slate-300">{msg.sender_name}</span> (
                            {msg.sender_role === "staff" ? "Store" : "Customer"}) ·{" "}
                            {new Date(msg.created_at).toLocaleString("id-ID")}
                          </div>
                          <div
                            className={`max-w-[90%] rounded-xl px-3 py-2 leading-relaxed whitespace-pre-wrap space-y-2 ${
                              msg.sender_role === "staff"
                                ? "bg-[#37baf2]/15 text-slate-100 border border-[#37baf2]/30"
                                : "bg-white/5 text-slate-200 border border-white/10"
                            }`}
                          >
                            {msg.message && msg.message !== "(Attachment)" && <div>{msg.message}</div>}
                            {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                              <div className="grid grid-cols-2 gap-1.5 pt-1">
                                {msg.attachments.map((url, idx) => (
                                  <a
                                    key={`${msg.id}-att-${idx}`}
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block overflow-hidden rounded-lg border border-white/15 bg-black/40 hover:border-[#37baf2]"
                                  >
                                    {isVideoEvidenceUrl(url) ? (
                                      <div className="h-16 flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold">
                                        <Video className="w-4 h-4 text-amber-400" />
                                        <span>Video {idx + 1}</span>
                                      </div>
                                    ) : (
                                      <img
                                        src={url}
                                        alt={`Attachment ${idx + 1}`}
                                        className="h-16 w-full object-cover"
                                      />
                                    )}
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {!isClosed && canWriteRefunds && (
                    <div className="space-y-2 pt-1">
                      {pendingFiles.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {pendingFiles.map((url, idx) => (
                            <div
                              key={`draft-att-${idx}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px]"
                            >
                              <span className="truncate max-w-[100px]">
                                {isVideoEvidenceUrl(url) ? `Video ${idx + 1}` : `Photo ${idx + 1}`}
                              </span>
                              <button
                                type="button"
                                aria-label="Remove attachment"
                                onClick={() =>
                                  setChatAttachments((prev) => ({
                                    ...prev,
                                    [activeRma.id]: (prev[activeRma.id] || []).filter((_, i) => i !== idx),
                                  }))
                                }
                                className="text-slate-400 hover:text-white cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap gap-1.5">
                        <input
                          type="text"
                          maxLength={2000}
                          placeholder="Message customer..."
                          value={chatDrafts[activeRma.id] || ""}
                          onChange={(e) =>
                            setChatDrafts((prev) => ({ ...prev, [activeRma.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void handleSendChatMessage(activeRma.id);
                            }
                          }}
                          className="flex-1 min-w-[140px] min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#37baf2]"
                        />
                        <label
                          title="Attach photo or video"
                          className={`min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white inline-flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                            uploadingChatRmaId === activeRma.id || pendingFiles.length >= 4
                              ? "opacity-40 pointer-events-none"
                              : ""
                          }`}
                        >
                          <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                          <span className="hidden sm:inline">
                            {uploadingChatRmaId === activeRma.id ? "..." : "Attach"}
                          </span>
                          <input
                            type="file"
                            accept={RMA_MEDIA_ACCEPT}
                            className="hidden"
                            disabled={uploadingChatRmaId === activeRma.id || pendingFiles.length >= 4}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (file) void handleUploadChatAttachment(activeRma.id, file);
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          disabled={
                            sendingChatRmaId === activeRma.id ||
                            (!(chatDrafts[activeRma.id] || "").trim() && pendingFiles.length === 0)
                          }
                          onClick={() => void handleSendChatMessage(activeRma.id)}
                          className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{sendingChatRmaId === activeRma.id ? "..." : "Send"}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Recorded Refunds (only shown if at least 1 refund operation exists) */}
            {operations.length > 0 && (
              <div className="pt-5 border-t border-white/10 space-y-3 text-xs">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Recorded Refunds ({operations.length})
                </div>
                <div className="divide-y divide-white/10">
                  {operations.map((op) => {
                    const ev = op.evidence || {};
                    const isManual =
                      ev.manual === true || String(op.provider_refund_id || "").startsWith("MANUAL-");
                    return (
                      <div key={op.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-white text-sm">{formatRupiah(op.amount)}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                isManual
                                  ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                  : "bg-sky-500/15 text-sky-300 border-sky-500/30"
                              }`}
                            >
                              {isManual ? "Manual Transfer" : "Midtrans API"}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize border ${
                                op.state === "completed"
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                  : "bg-red-500/15 text-red-300 border-red-500/30"
                              }`}
                            >
                              {op.state}
                            </span>
                          </div>
                          {op.state !== "completed" && canWriteRefunds && (
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() => void handleReconcile(op.id)}
                              className="min-h-[44px] px-3 py-1 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Reconcile</span>
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-300">{op.reason}</div>
                        <div className="text-[10px] text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>Ref: <strong className="text-slate-200">{ev.transfer_reference || op.provider_refund_id || op.id}</strong></span>
                          <span>By: {op.actor}</span>
                        </div>
                        {ev.proof_image_url && (
                          <a
                            href={ev.proof_image_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-400 hover:underline font-semibold text-[11px]"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>View Transfer Receipt</span>
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
