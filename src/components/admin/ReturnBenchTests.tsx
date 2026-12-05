"use client";

import { useRef, useState, type FormEvent } from "react";
import { BENCH_TEST_RESULTS, type BenchTest } from "@/lib/refunds/benchTest";

type Item = { id: string; name: string; variant?: string | null };

export function ReturnBenchTests({ rmaId, reason, items, tests, claimedItemId, canInspect, onSaved }: {
  rmaId: string;
  reason: string;
  items: Item[];
  tests: BenchTest[];
  claimedItemId?: string | null;
  canInspect: boolean;
  onSaved: (test: BenchTest) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const attempt = useRef<{ key: string; body: string } | null>(null);
  const itemName = (item: Item) => item.variant ? `${item.name} · ${item.variant}` : item.name;
  const claimedItem = items.find(item => item.id === claimedItemId);
  const inputClass = "block w-full min-h-[44px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const details = Object.fromEntries(new FormData(form));
    const body = JSON.stringify({ rmaId, ...details });
    if (attempt.current?.body !== body) attempt.current = { key: crypto.randomUUID(), body };
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/rma/bench-tests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.current.key },
        body,
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not save the bench test.");
      onSaved(data.benchTest);
      form.reset();
      attempt.current = null;
      setMessage("Bench test saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the bench test.");
    } finally {
      setBusy(false);
    }
  }

  if (!canInspect && !tests.length) return null;
  return <details className="rounded-lg border border-white/10 p-3">
    <summary className="min-h-[44px] cursor-pointer font-semibold">Bench tests {tests.length ? `(${tests.length})` : ""}</summary>
    <div className="space-y-3">
      {tests.map(test => {
        const item = items.find(entry => entry.id === test.order_item_id);
        return <article key={test.id} className="space-y-2 rounded-lg border border-slate-700 p-3">
          <h3 className="font-semibold">{item ? itemName(item) : "Order item"} · {BENCH_TEST_RESULTS[test.result]}</h3>
          <p className="text-slate-400">{test.recorded_by_name} · <time dateTime={test.recorded_at}>{new Date(test.recorded_at).toLocaleString()}</time></p>
          <dl className="space-y-2 break-words">
            <div><dt className="font-semibold">Reported fault</dt><dd className="whitespace-pre-wrap">{test.reported_fault}</dd></div>
            <div><dt className="font-semibold">Tests performed</dt><dd className="whitespace-pre-wrap">{test.tests_performed}</dd></div>
            <div><dt className="font-semibold">Observations</dt><dd className="whitespace-pre-wrap">{test.observations}</dd></div>
          </dl>
        </article>;
      })}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {message && <p role="status" className="text-emerald-300">{message}</p>}
      {canInspect && items.length > 0 && <form aria-label="Record a bench test" onSubmit={save}>
        <fieldset disabled={busy} className="space-y-3">
          {claimedItem ? <div className="space-y-1">
            <span className="block">Item tested</span>
            <strong className="block">{itemName(claimedItem)}</strong>
            <input type="hidden" name="orderItemId" value={claimedItem.id} />
          </div> : <label className="block space-y-1">Item tested
            <select name="orderItemId" aria-label="Item tested" className={inputClass} defaultValue="" required>
              <option value="">Select an order item</option>
              {items.map(item => <option key={item.id} value={item.id}>{itemName(item)}</option>)}
            </select>
          </label>}
          <label className="block space-y-1">Reported fault
            <textarea name="reportedFault" aria-label="Reported fault" className={inputClass} rows={2} defaultValue={reason} maxLength={1000} required />
          </label>
          <label className="block space-y-1">Tests performed
            <textarea name="testsPerformed" aria-label="Tests performed" className={inputClass} rows={2} maxLength={2000} required />
          </label>
          <label className="block space-y-1">Observations
            <textarea name="observations" aria-label="Observations" className={inputClass} rows={2} maxLength={3000} required />
          </label>
          <label className="block space-y-1">Bench-test result
            <select name="result" aria-label="Bench-test result" className={inputClass} defaultValue="" required>
              <option value="">Select a result</option>
              {Object.entries(BENCH_TEST_RESULTS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
          </label>
          <button type="submit" className="min-h-[44px] rounded-lg border border-cyan-800 px-3 text-xs text-cyan-300 disabled:opacity-40">
            {busy ? "Saving…" : "Save bench test"}
          </button>
        </fieldset>
      </form>}
    </div>
  </details>;
}
