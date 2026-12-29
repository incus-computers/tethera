"use client";

import { useCallback, useEffect, useState } from "react";
import type { FulfillmentRow } from "@/lib/db/types";
import { formatRupiah } from "@/lib/utils/currency";
import { getInsuranceHandoff, INSURANCE_HANDOFF_MESSAGES, shipmentInsuranceHandoff, type InsuranceHandoff } from "@/lib/shipping/insuranceHandoff";

type ShipmentOperation = { id: string; fulfillment_id: string; provider_id?: string | null; state: string };
type ShipmentHistory = { fulfillments: { fulfillment: FulfillmentRow }[]; operations: ShipmentOperation[] };

export function OrderShipmentHistory({ orderId, orderStatus, canDispatch, embedded = false, onChanged }: {
  orderId: string;
  orderStatus: string;
  canDispatch: boolean;
  embedded?: boolean;
  onChanged?: (status: string, handoff: InsuranceHandoff | null) => void;
}) {
  const [history, setHistory] = useState<ShipmentHistory | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/admin/fulfillments?orderId=${encodeURIComponent(orderId)}`, { cache: "no-store", signal });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load shipment insurance.");
    if (!signal?.aborted) setHistory(result);
  }, [orderId]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(() => {
      if (!controller.signal.aborted) setError("Could not load shipment insurance.");
    });
    return () => controller.abort();
  }, [load, orderStatus]);

  async function checkBooking(operationId: string, providerId: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/fulfillments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reconcile", orderId, operationId, biteshipOrderId: providerId || undefined }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not check the booking.");
      await load();
      if (result.order?.status) onChanged?.(result.order.status, getInsuranceHandoff(result.order.courier_info));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not check the booking.");
    } finally {
      setBusy(false);
    }
  }

  if (!history?.fulfillments.length && !error) return null;
  return (
    <section className={embedded ? "p-5 text-sm space-y-3" : "rounded-xl border border-white/10 bg-[#12141A] p-4 text-sm space-y-3"}>
      <h2 className="font-semibold text-white">Shipment insurance</h2>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {history?.fulfillments.map(({ fulfillment }) => {
        const shipment = fulfillment.package_snapshot;
        const requested = shipment?.insurance_requested;
        const confirmedAmount = shipment?.insurance_confirmed;
        const confirmed = requested > 0 && requested === confirmedAmount && shipment?.insurance_status === "confirmed";
        const operation = history.operations.find(entry => entry.fulfillment_id === fulfillment.id);
        const handoff = getInsuranceHandoff(shipment) ?? (operation && !confirmed
          ? shipmentInsuranceHandoff(fulfillment.status, Boolean(fulfillment.shipped_at) || ["shipped", "in_transit", "delivered"].includes(fulfillment.status), requested, confirmedAmount)
          : null);
        return (
          <div key={fulfillment.id} className="space-y-2 border-t border-white/10 pt-3">
            <p className="text-slate-300">{fulfillment.carrier.toUpperCase()} · {fulfillment.waybill_id || fulfillment.fulfillment_number}</p>
            <p className="text-slate-300">
              Carrier status <span className="capitalize">{fulfillment.status.replaceAll("_", " ")}</span>
              {fulfillment.tracking_url?.startsWith("https://") && (
                <a className="ml-3 underline" href={fulfillment.tracking_url} target="_blank" rel="noopener noreferrer">Track shipment</a>
              )}
            </p>
            {confirmed ? <p>Coverage confirmed for {formatRupiah(confirmedAmount)}</p> : (
              <div className="admin-delivery-instructions rounded-lg border border-amber-500/20 bg-amber-500/10 p-2.5 text-amber-300">
                <p role={handoff === "pickup_review" ? "alert" : undefined} className={handoff ? "font-semibold" : undefined}>
                  {handoff ? INSURANCE_HANDOFF_MESSAGES[handoff] : "Full-value insurance is unconfirmed."}
                </p>
                {requested > 0 && <p>Required coverage {formatRupiah(requested)}</p>}
                {confirmedAmount != null && <p>Carrier confirmed {formatRupiah(confirmedAmount)}</p>}
              </div>
            )}
            {confirmed && shipment?.insurance_incident_at && <p className="text-slate-300">Pickup was reported before full coverage was confirmed.</p>}
            {canDispatch && operation && (!confirmed || operation.state === "review") && (
              <form className="flex flex-wrap gap-2" onSubmit={event => {
                event.preventDefault();
                const id = new FormData(event.currentTarget).get("providerId");
                void checkBooking(operation.id, typeof id === "string" ? id.trim() : "");
              }}>
                {!operation.provider_id && <input name="providerId" aria-label="Biteship order ID" placeholder="Biteship order ID" required
                  className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950 px-3 text-white" />}
                <button type="submit" disabled={busy} className="min-h-[44px] rounded-lg border border-white/10 bg-white/5 px-3 text-slate-300 disabled:opacity-50">
                  Check booking in Biteship
                </button>
              </form>
            )}
          </div>
        );
      })}
    </section>
  );
}
