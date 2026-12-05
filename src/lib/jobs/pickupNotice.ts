import type { Order } from "@/lib/db/types";
import { isReadyForPickup } from "@/lib/utils/orderWorkflow";
import { JobError, type BackgroundJob } from "./types";

export function isPickupNotice(job: BackgroundJob) {
  return (job.kind === "order_notice" || job.kind === "whatsapp_notice") && job.payload.status === "ready_for_pickup";
}

export function assertCurrentPickupNotice(job: BackgroundJob, order: Order | null) {
  if (!order || !isReadyForPickup(order) ||
      (order.pickup_ready_event_id ?? null) !== (job.payload.pickupReadyEventId ?? null)) {
    throw new JobError("pickup_no_longer_ready", job.remote_started_at ? "review" : "cancelled");
  }
}
