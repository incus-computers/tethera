"use client";

import { useCallback, useEffect, useState } from "react";
import type { FulfillmentRow } from "@/lib/db/types";
import { formatRupiah } from "@/lib/utils/currency";

type ShipmentOperation = { id: string; fulfillment_id: string; provider_id?: string | null; state: string };
type ShipmentHistory = { fulfillments: { fulfillment: FulfillmentRow }[]; operations: ShipmentOperation[] };

export function OrderShipmentHistory({ orderId, orderStatus, canDispatch, onChanged }: {
  orderId: string;
  orderStatus: string;
  canDispatch: boolean;
  onChanged?: (status: string) => void;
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
      if (result.order?.status) onChanged?.(result.order.status);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not check the booking.");
    } finally {
      setBusy(false);
    }
  }

  if (!history?.fulfillments.length && !error) return null;
  return (
    <section className="rounded-xl border border-white/10 bg-[#12141A] p-4 text-sm space-y-3">
      <h2 className="font-semibold text-white">Shipment insurance</h2>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {history?.fulfillments.map(({ fulfillment }) => {
        const shipment = fulfillment.package_snapshot;
        const confirmed = shipment?.insurance_status === "confirmed" && shipment.insurance_confirmed > 0;
        const operation = history.operations.find(entry => entry.fulfillment_id === fulfillment.id);
        return (
          <div key={fulfillment.id} className="space-y-2 border-t border-white/10 pt-3">
            <p className="text-slate-300">{fulfillment.carrier.toUpperCase()} · {fulfillment.waybill_id || fulfillment.fulfillment_number}</p>
            {confirmed ? <p>Coverage confirmed for {formatRupiah(shipment.insurance_confirmed)}</p> : (
              <div className="admin-delivery-instructions rounded-lg border border-amber-500/20 bg-amber-500/10 p-2.5 text-amber-300">
                <p>Full-value insurance is unconfirmed.</p>
                {operation && fulfillment.status === "processing" && <p>Hold this parcel until Biteship confirms coverage.</p>}
              </div>
            )}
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
