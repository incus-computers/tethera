"use client";

import { useRef, useState, type FormEvent } from "react";
import { BENCH_TEST_RESULTS, type BenchTest } from "@/lib/refunds/benchTest";
import { RETURN_DECISION_OPTIONS, type ReturnDecision } from "@/lib/refunds/returnDecision";

type Item = { id: string; name: string; variant?: string | null };

export function ReturnDecisions({ rmaId, items, tests, decisions, canDecide, onSaved }: {
  rmaId: string;
  items: Item[];
  tests: BenchTest[];
  decisions: ReturnDecision[];
  canDecide: boolean;
  onSaved: (decision: ReturnDecision) => void;
}) {
  const records = [...decisions].sort((a, b) => b.revision - a.revision);
  const current = records[0];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const inputClass = "block w-full min-h-[44px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs";

  function benchLabel(test: BenchTest) {
    const item = items.find(line => line.id === test.order_item_id);
    return [item?.name || "Order item", item?.variant, BENCH_TEST_RESULTS[test.result], test.reported_fault].filter(Boolean).join(" · ");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setMessage("");
    const fields = new FormData(event.currentTarget);
    const benchTestIds = fields.getAll("benchTestIds");
    if (!benchTestIds.length) {
      setError("Select at least one supporting bench test.");
      return;
    }
    const body = JSON.stringify({
      rmaId, outcome: fields.get("outcome"), reason: fields.get("reason"),
      benchTestIds, expectedDecisionId: current?.id ?? null,
    });
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/admin/rma/decisions", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.current.key }, body,
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Could not save the return decision.");
      onSaved(data.decision);
      attempt.current = null;
      setMessage("Return decision saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the return decision.");
    } finally {
      setBusy(false);
    }
  }

  if (!canDecide && !current) return null;
  return <details className="rounded-lg border border-white/10 p-3">
    <summary className="min-h-[44px] cursor-pointer font-semibold">
      Return decision{current ? ` · ${RETURN_DECISION_OPTIONS[current.outcome]}` : ""}
    </summary>
    <div className="space-y-3">
      {records.map((record, index) => <article key={record.id} className="space-y-2 rounded-lg border border-slate-700 p-3">
        <h3 className="font-semibold">{index === 0 ? "Current decision" : `Previous decision ${record.revision}`} · {RETURN_DECISION_OPTIONS[record.outcome]}</h3>
        <p className="whitespace-pre-wrap break-words">{record.reason}</p>
        <p className="text-slate-400">{record.recorded_by_name} · <time dateTime={record.recorded_at}>{new Date(record.recorded_at).toLocaleString()}</time></p>
        <ul className="space-y-1">
          {record.bench_test_ids.map(id => {
            const test = tests.find(entry => entry.id === id);
            return test ? <li key={id}>
              <details>
                <summary className="cursor-pointer break-words text-cyan-300">{benchLabel(test)}</summary>
                <p className="mt-1 whitespace-pre-wrap break-words">{test.tests_performed}</p>
                <p className="mt-1 whitespace-pre-wrap break-words">{test.observations}</p>
              </details>
            </li> : <li key={id}>Bench test {id}</li>;
          })}
        </ul>
      </article>)}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {message && <p role="status" className="text-emerald-300">{message}</p>}
      {canDecide && (tests.length ? <form key={current?.id ?? rmaId} aria-label="Record a return decision" onSubmit={save}>
        <fieldset disabled={busy} className="space-y-3">
          <label className="block space-y-1">Decision
            <select name="outcome" aria-label="Decision" className={inputClass} defaultValue={current?.outcome ?? ""} required>
              <option value="">Select a decision</option>
              {Object.entries(RETURN_DECISION_OPTIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="block space-y-1">Decision reason
            <textarea name="reason" aria-label="Decision reason" className={inputClass} defaultValue={current?.reason ?? ""} rows={3} maxLength={2000} required />
          </label>
          <fieldset className="space-y-2">
            <legend className="mb-1 font-semibold">Supporting bench tests</legend>
            {tests.map(test => <label key={test.id} className="flex min-h-[44px] items-start gap-2 rounded border border-slate-700 p-2">
              <input name="benchTestIds" type="checkbox" value={test.id} defaultChecked={current?.bench_test_ids.includes(test.id)} className="mt-0.5" />
              <span className="min-w-0 break-words">{benchLabel(test)}
                <span className="block text-slate-400">{test.recorded_by_name} · {new Date(test.recorded_at).toLocaleString()}</span>
              </span>
            </label>)}
          </fieldset>
          <button type="submit" className="min-h-[44px] rounded-lg border border-cyan-800 px-3 text-xs text-cyan-300 disabled:opacity-40">
            {busy ? "Saving…" : current ? "Save revised decision" : "Save return decision"}
          </button>
        </fieldset>
      </form> : <p>Record a bench test to support the decision.</p>)}
    </div>
  </details>;
}
