"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { WarrantyOrder } from "@/lib/orders/warranty";
import type { Pagination } from "@/lib/db/pagination";
import { formatIndonesiaDate } from "@/lib/i18n/indonesia";

type WarrantyItem = WarrantyOrder["items"][number];
type ClaimDraft = { orderId: string; itemId: string; quantity: string; description: string; serial: string };

const inputClass = "mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 text-sm text-slate-900 dark:text-zinc-100";
const buttonClass = "inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 dark:border-zinc-700 px-4 text-sm text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50";
const claimStatuses = { requested: "Submitted", approved: "Approved for assessment", item_received: "Item received", inspected: "Inspected", rejected: "Declined", completed: "Completed" };
const dayMs = 24 * 60 * 60 * 1000;

export function CustomerWarranty() {
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<{ orders: WarrantyOrder[]; pagination: Pagination } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [draft, setDraft] = useState<ClaimDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [claimError, setClaimError] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const expiries = data?.orders.flatMap(order => order.items.map(item => Date.parse(item.expiresAt ?? ""))) ?? [];
    const next = Math.min(60_000, ...expiries.filter(expiry => expiry > now).map(expiry => expiry - now));
    const timer = window.setTimeout(() => setNow(Date.now()), next);
    return () => window.clearTimeout(timer);
  }, [data, now]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    fetch(`/api/account/warranty?page=${page}`, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || "Could not load warranties.");
        if (!controller.signal.aborted) setData(result);
      })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message || "Could not load warranties."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, version]);

  async function submit(item: WarrantyItem, claim: ClaimDraft) {
    if (saving || !item.expiresAt || Date.now() >= Date.parse(item.expiresAt)) return;
    setSaving(true);
    setClaimError("");
    setSubmitted("");
    try {
      const response = await fetch("/api/account/warranty", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...claim, quantity: Number(claim.quantity) }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Could not submit the warranty claim.");
      setSubmitted(`Claim ${result.claim.reference} submitted for assessment.`);
      setDraft(null);
      setVersion(value => value + 1);
    } catch (error) {
      setClaimError(error instanceof Error ? error.message : "Could not submit the warranty claim.");
      setNow(Date.now());
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="account-warranty-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="account-warranty-title" className="text-lg font-semibold text-slate-950 dark:text-white">Warranty</h2>
        <Link href="/warranty" className="text-sm text-slate-700 dark:text-zinc-300 underline underline-offset-4">Warranty policy</Link>
      </div>
      {loading && <p role="status" className="text-sm text-slate-600 dark:text-zinc-400">Loading warranties…</p>}
      {loadError && <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-rose-800 dark:text-rose-300">{loadError}</p>
        <button type="button" className={buttonClass} onClick={() => setVersion(value => value + 1)}>Retry</button></div>}
      {submitted && <p role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-sm text-emerald-800 dark:text-emerald-300">{submitted}</p>}
      {!loading && data?.orders.length === 0 && <p className="rounded-xl border border-slate-200 dark:border-zinc-800 p-5 text-sm text-slate-600 dark:text-zinc-400">Your paid purchases will appear here.</p>}
      {data?.orders.map(order => (
        <article key={order.id} className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 dark:border-zinc-800 px-5 py-3">
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white">Order {order.number}</h3>
            <p className="text-xs text-slate-600 dark:text-zinc-400">Purchased {formatIndonesiaDate(order.paidAt, "en")}</p>
          </header>
          <div className="divide-y divide-slate-200 dark:divide-zinc-800">
            {order.items.map(item => {
              const expiry = item.expiresAt ? Date.parse(item.expiresAt) : null;
              const available = expiry !== null && now < expiry;
              const active = item.claims.some(claim => claim.status !== "rejected" && claim.status !== "completed");
              const editing = draft?.orderId === order.id && draft.itemId === item.id;
              const days = expiry === null ? 0 : Math.ceil((expiry - now) / dayMs);
              return (
                <section key={item.id} className="space-y-3 px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <h4 className="break-words text-sm font-semibold text-slate-950 dark:text-white">{item.name}</h4>
                      <p className="text-xs text-slate-600 dark:text-zinc-400">{[item.variant, `Qty ${item.quantity}`, item.months ? `${item.months} month${item.months === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}</p>
                      {item.expiresAt && <p className="text-xs text-slate-700 dark:text-zinc-300">{available ? "Expires" : "Expired"} {formatIndonesiaDate(item.expiresAt, "en")}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={`text-xs font-medium ${available ? "text-emerald-800 dark:text-emerald-300" : "text-slate-600 dark:text-zinc-400"}`}>
                        {available ? (days === 1 ? "Less than a day left" : `${days} days left`) : expiry === null ? "No warranty recorded" : "Expired"}
                      </span>
                      {available && !active && !editing && <button type="button" disabled={saving || loading} className={buttonClass} onClick={() => {
                        setClaimError("");
                        setDraft({ orderId: order.id, itemId: item.id, quantity: "1", description: "", serial: "" });
                      }}>Start warranty claim</button>}
                    </div>
                  </div>
                  {item.claims.length > 0 && (
                    <ul className="space-y-1 border-l border-slate-300 dark:border-zinc-700 pl-3 text-xs text-slate-700 dark:text-zinc-300">
                      {item.claims.map(claim => <li key={claim.reference} className="break-all">{claim.reference} · {claimStatuses[claim.status]}</li>)}
                    </ul>
                  )}
                  {editing && available && !active && <form className="max-w-lg space-y-3 pt-1" onSubmit={event => { event.preventDefault(); void submit(item, draft); }}>
                    <fieldset disabled={saving} className="space-y-3">
                      {item.quantity > 1 && <label className="block text-sm">Quantity affected
                        <input required type="number" min={1} max={Math.min(item.quantity, 100)} step={1} className={inputClass}
                          value={draft.quantity} onChange={event => setDraft({ ...draft, quantity: event.target.value })} />
                      </label>}
                      <label className="block text-sm">Serial number (optional)
                        <input maxLength={120} className={inputClass} value={draft.serial} onChange={event => setDraft({ ...draft, serial: event.target.value })} />
                      </label>
                      <label className="block text-sm">Describe the issue
                        <textarea required minLength={5} maxLength={1800} rows={4} className={`${inputClass} py-2`}
                          value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} />
                      </label>
                    </fieldset>
                    {claimError && <p role="alert" className="text-sm text-rose-800 dark:text-rose-300">{claimError}</p>}
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" disabled={saving} className="min-h-[44px] rounded-lg bg-emerald-400 px-4 text-sm font-semibold text-zinc-950 disabled:opacity-50">
                        {saving ? "Submitting…" : "Submit claim"}
                      </button>
                      <button type="button" disabled={saving} className={buttonClass} onClick={() => setDraft(null)}>Cancel</button>
                    </div>
                  </form>}
                </section>
              );
            })}
          </div>
        </article>
      ))}
      {data && data.pagination.totalPages > 1 && (
        <nav aria-label="Warranty purchases pages" className="flex items-center justify-end gap-3 text-sm text-slate-600 dark:text-zinc-400">
          <span>Page {page} of {data.pagination.totalPages}</span>
          <button type="button" disabled={page <= 1 || loading || saving} className={buttonClass}
            onClick={() => { setDraft(null); setPage(page - 1); }}>Previous</button>
          <button type="button" disabled={page >= data.pagination.totalPages || loading || saving} className={buttonClass}
            onClick={() => { setDraft(null); setPage(page + 1); }}>Next</button>
        </nav>
      )}
    </section>
  );
}
