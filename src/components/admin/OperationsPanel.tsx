"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ShieldCheck, AlertCircle } from "lucide-react";

export function OperationsPanel() {
  const [data, setData] = useState<any>(null);
  const [requests, setRequests] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [monitor, privacy] = await Promise.all([
      fetch("/api/admin/operations", { cache: "no-store" }),
      fetch("/api/admin/privacy", { cache: "no-store" }),
    ]);
    if (!monitor.ok || !privacy.ok) {
      throw new Error("Operations data unavailable. Check staff permissions and database readiness.");
    }
    setData(await monitor.json());
    setRequests((await privacy.json()).requests);
    setError("");
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function review(id: string, status: string) {
    const response = window.prompt(
      "Customer-visible response (5-2000 characters). State any retained records and reasons; do not include internal notes:"
    );
    if (!response) return;
    const evidence = window.prompt(
      status === "in_review"
        ? "Internal reviewer/case reference (no passwords or identity documents):"
        : "Reference to the completed manual action or documented refusal. This button records a decision; it does not erase data, contact providers or deliver an export:"
    );
    if (!evidence) return;
    setBusy(true);
    try {
      const result = await fetch("/api/admin/privacy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status, response, evidence }),
      });
      const receipt = await result.json();
      if (!result.ok || receipt.success !== true) {
        throw new Error("The decision could not be recorded. Review the request and required evidence.");
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-[#12141A] shadow-xl overflow-hidden divide-y divide-white/5 text-slate-200">
      {/* Header */}
      <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#37baf2] shrink-0" />
          <h2 className="text-sm font-bold text-white">Operations &amp; privacy review</h2>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => load().catch((e) => setError(e.message))}
          className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
          <span>Refresh operations</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="px-5 py-3 bg-rose-500/10 text-xs text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* System Health Summary Strip */}
      {data && (
        <div className="px-5 py-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Database</div>
              <div className="font-bold text-white capitalize">{data.database}</div>
            </div>
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Worker</div>
              <div className={`font-bold ${data.worker.stale ? "text-amber-300" : "text-emerald-400"}`}>
                {data.worker.stale ? "Needs attention" : "Recent completed run"}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Blocked Jobs</div>
              <div className={`font-bold ${data.queue.blocked > 0 ? "text-amber-300" : "text-white"}`}>
                {data.queue.blocked}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Needs Review</div>
              <div className={`font-bold ${data.queue.review > 0 ? "text-amber-300" : "text-white"}`}>
                {data.queue.review}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Dead Jobs</div>
              <div className={`font-bold ${data.queue.dead > 0 ? "text-rose-400" : "text-white"}`}>
                {data.queue.dead}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Open Privacy</div>
              <div className={`font-bold ${data.privacy.open > 0 ? "text-[#37baf2]" : "text-white"}`}>
                {data.privacy.open}
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-400">
            A healthy worker does not establish deployment readiness. Hosted backup restoration, monitoring delivery, and final retention rules still require operator evidence.
          </p>
        </div>
      )}

      {/* Privacy Requests Queue */}
      <div className="divide-y divide-white/5">
        <div className="px-5 py-4 space-y-1 bg-white/[0.015]">
          <h3 className="text-xs font-bold uppercase tracking-wider text-white">
            Oldest open privacy requests (up to 100)
          </h3>
          <p className="text-[11px] text-slate-400">
            Only record completion after carrying out and documenting the actual response/action. Financial records and legal holds require retention review. No automatic account deletion or provider request is triggered.
          </p>
        </div>

        {requests.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-400">
            No open privacy requests at this time.
          </div>
        ) : (
          requests.map((r) => (
            <article key={r.id} className="px-5 py-4 space-y-2.5 text-xs hover:bg-white/[0.02] transition-colors">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border bg-[#37baf2]/15 text-[#37baf2] border-[#37baf2]/30">
                    {r.kind} / {r.status}
                  </span>
                  <span className="text-[11px] text-slate-400 break-all">
                    Request: {r.id} · Customer: {r.customer_id}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => review(r.id, "in_review")}
                    className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Start review
                  </button>
                  {r.status === "in_review" && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => review(r.id, "completed")}
                        className="min-h-[44px] px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-semibold text-emerald-300 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Record completed action
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => review(r.id, "declined")}
                        className="min-h-[44px] px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs font-semibold text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Record refusal and reason
                      </button>
                    </>
                  )}
                </div>
              </div>
              {r.requester_notes && (
                <p className="text-slate-300 whitespace-pre-wrap leading-relaxed">{r.requester_notes}</p>
              )}
            </article>
          ))
        )}
      </div>
    </section>
  );
}
