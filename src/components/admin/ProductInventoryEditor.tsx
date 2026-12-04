"use client";

import { useEffect, useRef, useState } from "react";

type InventoryCount = { id: string; stock_on_hand: number; stock_reserved: number };
type VariantCount = InventoryCount & { sku: string; name: string; is_active: boolean };
type ProductBalance = { inventory: InventoryCount | null; variants: VariantCount[] };

function StockCount({ productId, balance, variant, refresh, canAdjust }: {
  productId: string;
  balance: InventoryCount;
  variant?: VariantCount;
  refresh: () => void;
  canAdjust: boolean;
}) {
  const [value, setValue] = useState(String(balance.stock_on_hand));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const key = useRef<string | null>(null);
  const count = value === "" ? NaN : Number(value);
  const valid = Number.isInteger(count) && count >= Math.max(0, balance.stock_reserved) && count <= 2147483647;
  const label = variant ? `Stock on hand for ${variant.name}` : "Store stock on hand";

  async function save() {
    if (saving || !valid || count === balance.stock_on_hand) return;
    setSaving(true);
    setError("");
    try {
      key.current ??= crypto.randomUUID();
      const response = await fetch("/api/admin/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key.current },
        body: JSON.stringify({
          productId, variantId: variant?.id, newStockOnHand: count,
          expectedStock: balance.stock_on_hand, reasonCode: "MANUAL_AUDIT",
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.error || "Could not save the stock count.");
      key.current = null;
      refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the stock count.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="space-y-2">
    <label className="block text-xs font-semibold text-zinc-400">
      {label}{variant && <span className="ml-2 font-normal">{variant.sku}{!variant.is_active && " · Inactive"}</span>}
      <input
        type="number" min={Math.max(0, balance.stock_reserved)} max={2147483647} step={1} value={value} disabled={saving || !canAdjust}
        onChange={event => { setValue(event.target.value); setError(""); key.current = null; }}
        className="mt-2 w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white"
      />
    </label>
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-zinc-400">{balance.stock_reserved} reserved · {Math.max(0, balance.stock_on_hand - balance.stock_reserved)} available</span>
      {canAdjust && <button type="button" disabled={saving || !valid || count === balance.stock_on_hand} onClick={save}
        className="min-h-[44px] rounded-lg px-3 border border-white/15 text-zinc-100 disabled:opacity-40">
        {saving ? "Saving…" : "Save stock"}
      </button>}
    </div>
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
  </div>;
}

export function ProductInventoryEditor({ productId, onSaved, canAdjust = true }: {
  productId: string;
  onSaved: () => void;
  canAdjust?: boolean;
}) {
  const [balance, setBalance] = useState<ProductBalance | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const reload = () => setRevision(value => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    async function load() {
      try {
        const params = new URLSearchParams({ productId, balance: "true" });
        const response = await fetch(`/api/admin/inventory?${params}`, { signal: controller.signal, cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || data.error || "Could not load inventory.");
        if (!controller.signal.aborted) setBalance(data);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load inventory.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [productId, revision]);

  const refresh = () => { reload(); onSaved(); };
  const showStoreStock = balance && !balance.variants.some(variant => variant.is_active);
  const stockKey = (count: InventoryCount) => `${count.id}:${count.stock_on_hand}:${count.stock_reserved}`;
  return <section className="space-y-3" aria-label="Inventory" aria-busy={loading}>
    <div className="flex items-center justify-between gap-3">
      <h4 className="text-xs font-semibold text-zinc-400">Inventory</h4>
      <button type="button" onClick={reload} disabled={loading} className="min-h-[44px] text-xs underline text-zinc-300">Reload counts</button>
    </div>
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    {!balance && !error && <p role="status" className="text-xs text-zinc-400">Loading stock…</p>}
    <fieldset disabled={loading} className="space-y-4">
      {showStoreStock && <StockCount key={balance.inventory ? stockKey(balance.inventory) : productId} productId={productId} canAdjust={canAdjust}
        balance={balance.inventory ?? { id: productId, stock_on_hand: 0, stock_reserved: 0 }} refresh={refresh} />}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {balance?.variants.map(variant => <StockCount key={stockKey(variant)} productId={productId} canAdjust={canAdjust}
          balance={variant} variant={variant} refresh={refresh} />)}
      </div>
    </fieldset>
  </section>;
}
