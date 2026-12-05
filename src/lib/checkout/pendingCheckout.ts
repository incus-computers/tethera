export const pendingCheckoutKey = "tethera_pending_checkout";

export interface PendingCheckout {
  key: string;
  signature: string;
  payload: Record<string, unknown>;
  orderId?: string;
}

export function readPendingCheckout(owner?: string): PendingCheckout | null {
  try {
    const attempt = JSON.parse(sessionStorage.getItem(pendingCheckoutKey) || "null");
    if (typeof attempt?.key !== "string" || typeof attempt.signature !== "string" || !attempt.payload) return null;
    if (owner !== undefined && JSON.parse(attempt.signature).owner !== owner) return null;
    return attempt;
  } catch {
    return null;
  }
}

export function removePendingCheckout(key: string) {
  if (readPendingCheckout()?.key === key) sessionStorage.removeItem(pendingCheckoutKey);
}
