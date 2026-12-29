import "server-only";
import { randomUUID } from "node:crypto";
import { BaseRepository, db } from "@/lib/db";
import { isAllowedImageUrl } from "@/lib/media/imageUrl";
import { RefundError } from "./contracts";

export interface ReturnClaimMessage {
  id: string;
  rma_id: string;
  order_id: string;
  sender_role: "customer" | "staff";
  sender_name: string;
  message: string;
  attachments?: string[];
  created_at: string;
}

export type ClaimResolutionType = "return_required" | "refund_only";
export type ClaimResolutionOutcome = "refund" | "exchange" | "repair";
export type ReturnHandoffMethod = "in_person" | "courier";

export const claimMessagesRepo = new BaseRepository<ReturnClaimMessage>("return_claim_messages");
let lastMessageMs = 0;

function nextMessageTimestamp(): string {
  lastMessageMs = Math.max(Date.now(), lastMessageMs + 1);
  return new Date(lastMessageMs).toISOString();
}

export async function listClaimMessagesByOrder(orderId: string): Promise<ReturnClaimMessage[]> {
  const rows = await claimMessagesRepo.findMany(
    { order_id: orderId },
    { limit: 200, orderBy: "created_at", orderDirection: "asc" }
  );
  return rows.sort((a, b) => Date.parse(a.created_at || "") - Date.parse(b.created_at || ""));
}

export async function listClaimMessagesByRma(rmaId: string): Promise<ReturnClaimMessage[]> {
  const rows = await claimMessagesRepo.findMany(
    { rma_id: rmaId },
    { limit: 200, orderBy: "created_at", orderDirection: "asc" }
  );
  return rows.sort((a, b) => Date.parse(a.created_at || "") - Date.parse(b.created_at || ""));
}

export async function postClaimMessage(params: {
  rmaId: string;
  senderRole: "customer" | "staff";
  senderName: string;
  message: string;
  attachments?: unknown;
}): Promise<ReturnClaimMessage> {
  const rma = await db.rma.returnRequests.findById(params.rmaId);
  if (!rma) throw new RefundError("Return claim not found.", 404);
  if (rma.status === "rejected" || rma.status === "completed") {
    throw new RefundError("This claim is already closed.", 409);
  }
  const cleanAttachments = Array.isArray(params.attachments)
    ? params.attachments
        .filter((url): url is string => typeof url === "string" && isAllowedImageUrl(url.trim()))
        .map((url) => url.trim())
        .slice(0, 4)
    : [];
  const text = typeof params.message === "string" ? params.message.trim() : "";
  if (text.length === 0 && cleanAttachments.length === 0) {
    throw new RefundError("Enter a message or attach at least one file.", 400);
  }
  if (text.length > 2000) {
    throw new RefundError("Message must be 2000 characters or fewer.", 400);
  }
  const senderName = (params.senderName || (params.senderRole === "staff" ? "Incus Support" : "Customer")).trim().slice(0, 160);
  return claimMessagesRepo.create({
    id: randomUUID(),
    rma_id: rma.id,
    order_id: rma.order_id,
    sender_role: params.senderRole,
    sender_name: senderName,
    message: text || "(Attachment)",
    ...(cleanAttachments.length > 0 ? { attachments: cleanAttachments } : {}),
    created_at: nextMessageTimestamp(),
  });
}

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

export function resolveReturnDeadline(rma: {
  resolution_type?: string | null;
  return_deadline_at?: string | null;
  return_approved_at?: string | null;
  requested_at?: string | null;
}): string | null {
  if (rma.resolution_type !== "return_required") return null;
  if (rma.return_deadline_at) return rma.return_deadline_at;
  const baseMs = Date.parse(rma.return_approved_at || rma.requested_at || "");
  if (!Number.isFinite(baseMs)) return null;
  return new Date(baseMs + FOURTEEN_DAYS_MS).toISOString();
}

export async function setClaimResolution(
  rmaId: string,
  resolutionType: ClaimResolutionType,
  resolutionOutcome?: ClaimResolutionOutcome
) {
  if (resolutionType !== "return_required" && resolutionType !== "refund_only") {
    throw new RefundError("Invalid resolution type.", 400);
  }
  if (resolutionOutcome && !["refund", "exchange", "repair"].includes(resolutionOutcome)) {
    throw new RefundError("Invalid resolution outcome.", 400);
  }
  const rma = await db.rma.returnRequests.findById(rmaId);
  if (!rma) throw new RefundError("Return claim not found.", 404);
  const outcome: ClaimResolutionOutcome =
    resolutionOutcome || (resolutionType === "refund_only" ? "refund" : "refund");
  const nowMs = Date.now();
  const patch: Record<string, unknown> = {
    resolution_type: resolutionType,
    resolution_outcome: outcome,
  };
  if (resolutionType === "return_required") {
    patch.return_approved_at = new Date(nowMs).toISOString();
    patch.return_deadline_at = new Date(nowMs + FOURTEEN_DAYS_MS).toISOString();
  }
  return db.rma.returnRequests.update(rmaId, patch as any);
}

export async function setCustomerReturnHandoff(
  rmaId: string,
  params: { method: ReturnHandoffMethod; courier?: string; trackingNumber?: string }
) {
  if (params.method !== "in_person" && params.method !== "courier") {
    throw new RefundError("Choose either in-person store drop-off or courier return.", 400);
  }
  const rma: any = await db.rma.returnRequests.findById(rmaId);
  if (!rma) throw new RefundError("Return claim not found.", 404);
  if (rma.resolution_type !== "return_required" || !["approved", "item_received"].includes(rma.status)) {
    throw new RefundError("Return handoff options are only available once the store approves an item return.", 409);
  }
  if (rma.return_handoff_method) {
    throw new RefundError(
      "Your return method has already been confirmed and locked. Message our support team if you need to change it.",
      409
    );
  }
  const courier = typeof params.courier === "string" ? params.courier.trim().slice(0, 80) : "";
  const trackingNumber = typeof params.trackingNumber === "string" ? params.trackingNumber.trim().slice(0, 120) : "";
  if (params.method === "courier") {
    if (courier.length < 2) {
      throw new RefundError("Enter the courier name (at least 2 characters).", 400);
    }
    if (trackingNumber.length < 3) {
      throw new RefundError("Enter the tracking or waybill number (at least 3 characters).", 400);
    }
  }
  return db.rma.returnRequests.update(rmaId, {
    return_handoff_method: params.method,
    return_courier: params.method === "courier" ? courier : null,
    return_tracking_number: params.method === "courier" ? trackingNumber : null,
    return_handoff_selected_at: new Date().toISOString(),
  } as any);
}
