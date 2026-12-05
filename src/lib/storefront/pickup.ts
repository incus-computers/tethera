export const PICKUP_CONFIRMATION = "Wait for pickup confirmation before visiting.";

export const PREBUILT_SERVICE_TIER = {
  name: "Standard 24h Burn-In Verification",
  price: 0,
  leadTime: PICKUP_CONFIRMATION,
};

export function pickupStatusMessage(status: string) {
  switch (status) {
    case "ready_for_pickup":
      return "Your order is ready for pickup.";
    case "collected":
    case "finished":
    case "completed":
      return "Your order has been collected.";
    case "pending_payment":
      return "Complete payment so we can prepare your order.";
    case "cancelled":
      return "This order was cancelled.";
    case "refunded":
      return "This order was refunded.";
    default:
      return PICKUP_CONFIRMATION;
  }
}
