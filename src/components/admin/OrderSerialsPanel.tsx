"use client";

import { useCallback, useEffect, useState } from "react";

type TrackedLine = {
  id: string;
  name: string;
  variant?: string;
  quantity: number;
  pending: string[];
  assigned: { number: string; shipment: string | null }[];
};
type SerialStatus = { editable: boolean; lines: TrackedLine[] };

const buttonClass = "min-h-[44px] rounded-lg border border-cyan-800 px-3 text-xs text-cyan-300 disabled:opacity-40";
const parseDraft = (draft: string) => draft.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

export function OrderSerialsPanel({ orderId, canEdit, orderStatus }: { orderId: string; canEdit: boolean; orderStatus?: string }) {
  const [data, setData] = useState<SerialStatus | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const endpoint = `/api/admin/orders/${encodeURIComponent(orderId)}/serials`;

  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(endpoint, { signal, cache: "no-store" });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Could not load order serial numbers.");
    if (!signal?.aborted) {
      setData(result);
      setDrafts({});
    }
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void load(controller.signal).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [load, orderStatus]);

  async function save(line: TrackedLine) {
    setBusy(line.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lineId: line.id, numbers: parseDraft(drafts[line.id] ?? ""), expected: line.pending }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "Could not save serial numbers.");
      setData(result);
      setDrafts(previous => {
        const updated = { ...previous };
        delete updated[line.id];
        return updated;
      });
      setMessage("Serial numbers saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save serial numbers.");
    } finally {
      setBusy(null);
    }
  }

  if (!data?.lines.length && !error) return null;
  const total = data?.lines.reduce((sum, line) => sum + line.quantity, 0);
  const recorded = data?.lines.reduce((sum, line) => sum + line.pending.length + line.assigned.length, 0);
  return <details className="rounded-xl border border-white/10 p-4 text-xs text-slate-300">
    <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 font-semibold text-zinc-100">
      <span>Serial numbers</span>{total ? <span className="font-normal text-slate-400">{recorded} / {total} recorded</span> : null}
    </summary>
    <div className="space-y-3">
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {message && <p role="status" className="text-emerald-300">{message}</p>}
      {data?.lines.map(line => {
        const canSave = canEdit && data.editable && line.assigned.length < line.quantity;
        const draft = drafts[line.id] ?? line.pending.join("\n");
        const count = parseDraft(draft).length;
        const allowed = line.quantity - line.assigned.length;
        return <section key={line.id} className="space-y-2 rounded-lg border border-white/10 p-3">
          <p className="font-semibold text-zinc-100">{line.name}{line.variant ? ` · ${line.variant}` : ""}</p>
          {line.assigned.length > 0 && <ul className="space-y-1">
            {line.assigned.map(serial => <li key={serial.number} className="break-all">
              <span className="font-mono">{serial.number}</span>
              <span className="ms-2 text-slate-400">{serial.shipment || "Assigned to shipment"}</span>
            </li>)}
          </ul>}
          {canSave ? <>
            <label className="block space-y-1">
              <span>Serial numbers for {line.variant ? `${line.name} · ${line.variant}` : line.name}</span>
              <textarea value={draft} rows={Math.min(4, Math.max(2, allowed))} spellCheck={false} autoComplete="off"
                maxLength={129 * allowed} disabled={busy !== null}
                placeholder={allowed === 1 ? "Scan or enter the serial number" : "Scan or enter one serial number per line"}
                onChange={event => setDrafts(previous => ({ ...previous, [line.id]: event.target.value }))}
                className="block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-white" />
            </label>
            <p className="text-slate-400">{count} / {allowed} unassigned units</p>
            <button type="button" className={buttonClass} disabled={busy !== null || count > allowed ||
              JSON.stringify(parseDraft(draft)) === JSON.stringify(line.pending)} onClick={() => void save(line)}>
              {busy === line.id ? "Saving…" : "Save serial numbers"}
            </button>
          </> : line.pending.length > 0 ? (
            <ul className="space-y-1 font-mono">{line.pending.map(serial => <li key={serial} className="break-all">{serial}</li>)}</ul>
          ) : null}
        </section>;
      })}
      <button type="button" className={buttonClass} disabled={busy !== null}
        onClick={() => { setError(""); setMessage(""); void load().catch(error => setError(error.message)); }}>Reload serial numbers</button>
    </div>
  </details>;
}
