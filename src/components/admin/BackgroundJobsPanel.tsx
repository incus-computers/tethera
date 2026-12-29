"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Activity, AlertCircle, Play, RefreshCw } from "lucide-react";

function getJobStatusStyle(status: string): string {
  const s = (status || "").toLowerCase();
  if (s === "completed" || s === "accepted" || s === "resolved") {
    return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
  }
  if (s === "dead" || s === "failed" || s === "cancelled") {
    return "bg-rose-500/15 text-rose-300 border-rose-500/30";
  }
  if (s === "blocked" || s === "review" || s === "retry") {
    return "bg-amber-500/15 text-amber-300 border-amber-500/30";
  }
  return "bg-white/10 text-slate-300 border-white/15";
}

export function BackgroundJobsPanel({ canManage }: { canManage: boolean }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/jobs", { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Queue unavailable.");
      setData(d);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Queue unavailable.");
    }
  }, []);

  useEffect(() => {
    void load();
    fetch("/api/auth/environment")
      .then((r) => r.json())
      .then((d) => setDemo(d.demo === true))
      .catch(() => {});
  }, [load]);

  async function act(action: string, id?: string) {
    const reason =
      action === "run_demo"
        ? null
        : window.prompt(
            action === "resolve"
              ? "Only resolve after confirming the provider outcome. Record the evidence/reference:"
              : "Reason for this action:"
          );
    if (action !== "run_demo" && !reason) return;
    setBusy(true);
    try {
      const r = await fetch("/api/admin/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id, reason }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Action failed.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-[#12141A] shadow-xl overflow-hidden divide-y divide-white/5 text-slate-200">
      {/* Header */}
      <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-[#37baf2] shrink-0" />
            <h2 className="text-sm font-bold text-white">Background jobs &amp; notifications</h2>
          </div>
          <p className="text-[11px] text-slate-400">
            Accepted means the task completed or the provider accepted a send. Delivery is not confirmed. Simulated jobs send nothing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {demo && canManage && (
            <button
              type="button"
              disabled={busy}
              onClick={() => act("run_demo")}
              className="admin-filled-action min-h-[44px] px-3.5 py-1.5 rounded-xl bg-[#37baf2] hover:brightness-110 text-[#0A0B0E] text-xs font-bold inline-flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run dummy worker now</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy}
            className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-5 py-3 bg-rose-500/10 text-xs text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {data && (
        <>
          {/* Worker Status & Queue Counts */}
          <div className="px-5 py-3.5 bg-white/[0.015] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${data.stale ? "bg-amber-400" : "bg-emerald-400"}`}
              />
              <span className="text-slate-300">
                Worker:{" "}
                <strong className={data.stale ? "text-amber-300" : "text-white"}>
                  {data.stale ? "No recent completed run. Check the scheduler." : "Recent run completed."}
                </strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {Object.entries(data.counts).map(([state, n]) => (
                <span
                  key={state}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/5 border border-white/10 text-slate-300 capitalize"
                >
                  <span>{state}:</span>
                  <strong className="text-white">{String(n)}</strong>
                </span>
              ))}
            </div>
          </div>

          {/* Jobs Table */}
          {data.jobs.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-400">
              No background jobs recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/5 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-white/[0.015]">
                    <th className="py-3.5 px-5">Job</th>
                    <th className="py-3.5 px-4">Status / Attempts</th>
                    <th className="py-3.5 px-4">Issue</th>
                    <th className="py-3.5 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {data.jobs.map((j: any) => (
                    <tr key={j.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-white">{j.kind}</div>
                        <div className="text-[11px] text-slate-400">{j.id}</div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border capitalize ${getJobStatusStyle(
                            j.status
                          )}`}
                        >
                          <span>{j.status}</span>
                          <span className="opacity-70">/ {j.attempts}</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-slate-300 max-w-md break-words">
                        {j.last_error || "-"}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {canManage && ["blocked", "review", "dead", "retry"].includes(j.status) ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => act("retry", j.id)}
                              className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                            >
                              Retry
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => act("resolve", j.id)}
                              className="min-h-[44px] px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-semibold text-emerald-300 cursor-pointer disabled:opacity-50"
                            >
                              Resolve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => act("cancel", j.id)}
                              className="min-h-[44px] px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs font-semibold text-rose-300 cursor-pointer disabled:opacity-50"
                            >
                              Cancel job
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-500">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
