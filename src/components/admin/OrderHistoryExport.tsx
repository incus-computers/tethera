"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Download } from "lucide-react";
import { ORDER_EXPORT_PERIODS, orderExportDates } from "@/lib/orders/exportDates";
import styles from "./OrderHistoryExport.module.css";

export function OrderHistoryExport({ completed, onClose }: { completed: boolean; onClose: () => void }) {
  const [period, setPeriod] = useState("today");
  const [scope, setScope] = useState(completed ? "completed" : "all");
  const [from, setFrom] = useState(() => orderExportDates("today").from);
  const [to, setTo] = useState(from);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const initialFocus = useRef<HTMLSelectElement>(null);
  const downloading = useRef(false);
  const title = useId();
  const presetDates = period !== "custom" ? orderExportDates(period) : null;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    initialFocus.current?.focus();
    return () => element?.close();
  }, []);

  async function download() {
    if (downloading.current) return;
    downloading.current = true;
    setBusy(true);
    setError("");
    try {
      const range = orderExportDates(period, from, to);
      const query = new URLSearchParams({ period: "custom", scope, from: range.from, to: range.to });
      const response = await fetch(`/api/admin/orders/export?${query}`, { cache: "no-store" });
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw new Error(problem?.detail || problem?.error || "Could not export order history.");
      }
      const file = await response.blob();
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "incus-orders.csv";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      dialog.current?.close();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not export order history.");
    } finally {
      downloading.current = false;
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={title} onCancel={event => {
    event.preventDefault();
    if (!downloading.current) onClose();
  }}>
    <form onSubmit={event => { event.preventDefault(); void download(); }}>
      <h2 id={title}>Export order history</h2>
      <label>
        Date range
        <select ref={initialFocus} disabled={busy} value={period} onChange={event => { setPeriod(event.target.value); setError(""); }}>
          {ORDER_EXPORT_PERIODS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      {presetDates ? <p>{presetDates.from}{presetDates.from === presetDates.to ? "" : ` to ${presetDates.to}`} · Jakarta time (WIB)</p> : <>
        <div className={styles.dates}>
          <label>Start date<input type="date" required value={from} disabled={busy} onChange={event => { setFrom(event.target.value); setError(""); }} /></label>
          <label>End date<input type="date" required value={to} min={from} disabled={busy} onChange={event => { setTo(event.target.value); setError(""); }} /></label>
        </div>
        <p>Both dates are included, using Jakarta time (WIB).</p>
      </>}
      <label>
        Orders to include
        <select value={scope} disabled={busy} onChange={event => setScope(event.target.value)}>
          <option value="all">All orders</option>
          <option value="completed">Completed orders</option>
        </select>
      </label>
      <p>Dates refer to when the order was placed.</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" disabled={busy}><Download size={16} aria-hidden="true" /> {busy ? "Preparing CSV…" : "Download CSV"}</button>
      </footer>
    </form>
  </dialog>;
}
