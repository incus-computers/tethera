"use client";

import { useEffect, useState } from "react";
import type { PurchaseCost } from "@/lib/purchasing/types";
import { formatRupiah } from "@/lib/utils/currency";

export function PurchaseCosts({ productId }: { productId: string }) {
  const [open, setOpen] = useState(false);
  const [costs, setCosts] = useState<PurchaseCost[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setCosts(null);
    setError("");
    fetch(`/api/admin/purchasing?productId=${encodeURIComponent(productId)}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Could not load purchase costs.");
        const data = await response.json();
        if (!controller.signal.aborted) setCosts(data.costs);
      }).catch(() => { if (!controller.signal.aborted) setError("Could not load purchase costs."); });
    return () => controller.abort();
  }, [open, productId]);

  return <details className="rounded-lg border border-white/10 p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="min-h-[44px] cursor-pointer py-2 text-sm font-semibold">Purchase costs</summary>
    {open && <>
      {error ? <p role="alert" className="text-sm text-rose-300">{error}</p>
        : costs === null ? <p role="status" className="text-sm">Loading purchase costs…</p>
        : !costs.length ? <p className="text-sm text-slate-300">No supplier deliveries recorded for this product.</p>
        : <div className="space-y-2 overflow-x-auto">
          <p className="text-xs text-slate-300">Estimated gross margin uses the latest delivery cost and current selling price for each SKU.</p>
          <table className="w-full min-w-[28rem] text-left text-xs">
            <thead className="text-slate-300"><tr><th>SKU</th><th>Landed unit cost</th><th>Selling price</th><th>Estimated gross margin</th></tr></thead>
            <tbody>{costs.map(cost => {
              const price = cost.selling_price;
              return <tr key={cost.sku} className="border-t border-white/10">
                <th scope="row" className="py-2 pr-3 text-left font-medium">{cost.sku}<span className="block text-slate-300">{cost.supplier} · {new Date(cost.recorded_at).toLocaleDateString()}</span></th>
                <td>{formatRupiah(cost.landed_unit_cost)}</td><td>{price === null ? "—" : formatRupiah(price)}</td>
                <td>{price && price > 0 ? `${((price - cost.landed_unit_cost) / price * 100).toFixed(1)}%` : "—"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
    </>}
  </details>;
}
