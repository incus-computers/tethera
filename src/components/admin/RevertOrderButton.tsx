"use client";

import { useState } from "react";

export function RevertOrderButton({ order, onReverted }: { order: { id: string; status: string }; onReverted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!["finding_stock", "testing_bench", "ready_for_pickup", "ready_for_dispatch"].includes(order.status)) return null;
  async function revert() {
    if (busy || !window.confirm("Revert the last workflow advance? Any notifications already sent will remain delivered.")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/orders/${encodeURIComponent(order.id)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revert: true, expectedStatus: order.status }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not revert this order.");
      onReverted();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not revert this order."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-1">
    <button type="button" disabled={busy} onClick={event => { event.stopPropagation(); void revert(); }}
      className="min-h-[44px] rounded-xl border border-amber-400/30 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-white/5 disabled:opacity-40">
      {busy ? "Reverting…" : "Revert last advance"}
    </button>
    {error && <p role="alert" className="max-w-xs text-xs text-rose-300">{error}</p>}
  </div>;
}
