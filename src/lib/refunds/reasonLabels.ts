const CLAIM_REASON_LABELS: Record<string, string> = {
  defective: "Product Fault / Defective",
  wrong_item: "Incorrect Item Received",
  damaged: "Damaged in Transit / Needs Assessment",
  refund_request: "Refund / Order Cancellation Request",
  warranty_claim: "Warranty Claim",
  other: "Other Reason",
};

export function formatClaimReasonLabel(reason?: string | null): string {
  const raw = (reason || "").trim();
  if (!raw) return "Unspecified Reason";
  return CLAIM_REASON_LABELS[raw.toLowerCase()] ?? raw;
}

export const CLAIM_FAILED_PREFIX = "[Claim Failed]";

export function isClaimFailedRma(rma?: {
  status?: string | null;
  resolution_type?: string | null;
  admin_notes?: string | null;
  staff_response?: string | null;
} | null): boolean {
  if (!rma) return false;
  if (String(rma.status || "").toLowerCase().trim() !== "rejected") return false;
  const note = String(rma.admin_notes || rma.staff_response || "").trim();
  if (note.startsWith(CLAIM_FAILED_PREFIX)) return true;
  if (rma.resolution_type === "return_required") return true;
  return false;
}

export function getClaimStatusBadge(
  status?: string | null,
  rmaMeta?: { resolution_type?: string | null; admin_notes?: string | null; staff_response?: string | null } | null
): {
  label: string;
  dotColor: string;
  classes: string;
} {
  const s = (status || "").toLowerCase().trim();
  if (s === "requested") {
    return {
      label: "Requested",
      dotColor: "bg-amber-400",
      classes: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    };
  }
  if (s === "approved") {
    return {
      label: "Approved",
      dotColor: "bg-[#37baf2]",
      classes: "bg-[#37baf2]/15 text-[#37baf2] border-[#37baf2]/30",
    };
  }
  if (s === "item_received") {
    return {
      label: "Item Received",
      dotColor: "bg-indigo-400",
      classes: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    };
  }
  if (s === "inspected") {
    return {
      label: "Inspected",
      dotColor: "bg-violet-400",
      classes: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    };
  }
  if (s === "completed") {
    return {
      label: "Completed",
      dotColor: "bg-emerald-400",
      classes: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    };
  }
  if (s === "rejected") {
    const failed = isClaimFailedRma({ status: s, ...rmaMeta });
    return {
      label: failed ? "Claim Failed" : "Rejected",
      dotColor: "bg-red-400",
      classes: "bg-red-500/15 text-red-300 border-red-500/30",
    };
  }
  return {
    label: s ? s.replaceAll("_", " ") : "Unknown",
    dotColor: "bg-slate-400",
    classes: "bg-white/10 text-slate-200 border-white/15",
  };
}
