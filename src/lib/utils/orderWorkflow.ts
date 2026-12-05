// Order fulfillment workflow helper matching Tethera operational stages:
// Order Received -> Order Accepted -> Finding Stock -> Ready for Dispatch -> Finding Courier -> Dispatched -> Finished

export interface WorkflowStage {
  key: string;
  label: string;
  shortLabel: string;
  nextStatus?: string;
  nextActionLabel?: string;
}

export const COMPLETED_ORDER_STATUSES = ["completed", "delivered", "delivery_arrived", "collected", "finished"] as const;

export const WORKFLOW_STAGES: WorkflowStage[] = [
  {
    key: "order_received",
    label: "Order Received",
    shortLabel: "Received",
    nextStatus: "order_accepted",
    nextActionLabel: "Accept Order",
  },
  {
    key: "order_accepted",
    label: "Order Accepted",
    shortLabel: "Accepted",
    nextStatus: "finding_stock",
    nextActionLabel: "Find Stock",
  },
  {
    key: "finding_stock",
    label: "Finding Stock",
    shortLabel: "Finding Stock",
    nextStatus: "ready_for_dispatch",
    nextActionLabel: "Ready for Dispatch",
  },
  {
    key: "ready_for_dispatch",
    label: "Ready for Dispatch",
    shortLabel: "Ready Dispatch",
    nextStatus: "finding_courier",
    nextActionLabel: "Find Courier",
  },
  {
    key: "finding_courier",
    label: "Finding Courier",
    shortLabel: "Finding Courier",
    nextStatus: "dispatched",
    nextActionLabel: "Dispatch Order",
  },
  {
    key: "dispatched",
    label: "Dispatched",
    shortLabel: "Dispatched",
    nextStatus: "finished",
    nextActionLabel: "Finish Order",
  },
  {
    key: "finished",
    label: "Finished",
    shortLabel: "Finished",
  },
];

export function getOrderWorkflowStages(fulfillmentType: string): WorkflowStage[] {
  if (fulfillmentType !== "click_and_collect") return WORKFLOW_STAGES;
  return [
    ...WORKFLOW_STAGES.slice(0, 3),
    { key: "ready_for_pickup", label: "Ready for Pickup", shortLabel: "Ready for Pickup" },
    { key: "collected", label: "Collected", shortLabel: "Collected" },
  ];
}

export function getWorkflowStageIndex(status: string, fulfillmentType?: string): number {
  const s = (status || "").toLowerCase().trim();
  if (fulfillmentType === "click_and_collect" && ["collected", "finished", "completed"].includes(s)) return 4;
  switch (s) {
    case "order_received":
    case "pending":
    case "pending_payment":
      return 0;
    case "order_accepted":
    case "payment_received":
      return 1;
    case "finding_stock":
    case "assembly_in_progress":
    case "testing_bench":
      return 2;
    case "ready_for_dispatch":
    case "ready_for_pickup":
    case "courier_failed":
    case "courier_rejected":
      return 3;
    case "finding_courier":
      return 4;
    case "dispatched":
    case "shipped":
    case "on_delivery":
      return 5;
    case "finished":
    case "completed":
    case "delivered":
    case "delivery_arrived":
    case "collected":
      return 6;
    default:
      return 0;
  }
}

export function canDispatchOrder(status: string): boolean {
  const s = (status || "").toLowerCase().trim();
  return (
    s === "ready_for_dispatch" ||
    s === "finding_courier" ||
    s === "courier_failed" ||
    s === "courier_rejected"
  );
}

export function isOrderDispatched(status: string): boolean {
  const s = (status || "").toLowerCase().trim();
  return (
    s === "dispatched" ||
    s === "shipped" ||
    s === "on_delivery" ||
    s === "delivery_arrived" ||
    s === "delivered" ||
    s === "finished" ||
    s === "completed" ||
    s === "collected"
  );
}

type StaffOrderState = { status: string; paid_at?: string | null; fulfillment_type: string };

export const pickupReadyConfirmation = "Mark this order Ready for Pickup? This will queue a pickup notification for the customer.";

export function isReadyForPickup(order: StaffOrderState) {
  return order.status === "ready_for_pickup" && order.fulfillment_type === "click_and_collect" && Boolean(order.paid_at);
}

export function canCancelAwaitingPayment(order: StaffOrderState): boolean {
  return !order.paid_at && ["pending_payment", "order_received"].includes(order.status);
}

export function getStaffOrderStep(order: StaffOrderState): { nextStatus: string; nextActionLabel: string } | null {
  const delivery = order.fulfillment_type === "delivery";
  if (!order.paid_at || (!delivery && order.fulfillment_type !== "click_and_collect")) return null;
  switch (order.status) {
    case "order_accepted":
    case "payment_received":
    case "processing":
      return { nextStatus: "finding_stock", nextActionLabel: "Find Stock" };
    case "assembly_in_progress":
    case "assembling":
      return { nextStatus: "testing_bench", nextActionLabel: "Start Testing" };
    case "finding_stock":
    case "testing_bench":
    case "quality_check":
    case "packed":
      return delivery
        ? { nextStatus: "ready_for_dispatch", nextActionLabel: "Mark Ready for Dispatch" }
        : { nextStatus: "ready_for_pickup", nextActionLabel: "Mark Ready for Pickup" };
    case "ready_for_pickup":
      return delivery ? null : { nextStatus: "collected", nextActionLabel: "Confirm Pickup" };
    default:
      return null;
  }
}

export function getNextWorkflowStep(
  status: string, fulfillmentType?: string
): { nextStatus: string; nextActionLabel: string } | null {
  const s = (status || "").toLowerCase().trim();
  if (s === "cancelled" || s === "refunded") return null;

  const currentIndex = getWorkflowStageIndex(s);
  if (fulfillmentType === "delivery" && currentIndex >= 4) return null;
  if (currentIndex < WORKFLOW_STAGES.length - 1) {
    const currentStage = WORKFLOW_STAGES[currentIndex];
    const nextStage = WORKFLOW_STAGES[currentIndex + 1];
    return {
      nextStatus: nextStage.key,
      nextActionLabel: currentStage.nextActionLabel || `Progress to ${nextStage.label}`,
    };
  }
  return null;
}
