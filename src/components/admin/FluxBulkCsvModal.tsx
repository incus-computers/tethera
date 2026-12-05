"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CheckCircle2, Download, FileSpreadsheet, History, Upload, X } from "lucide-react";
import { parseProductCsv, validateBulkCsvRows, type CsvRowError, type CsvImportPreviewItem } from "@/lib/csv/productCsv";
import { MAX_CSV_IMPORT_REQUEST_BYTES } from "@/lib/csv/importLimits";
import { formatRupiah } from "@/lib/utils/currency";
import styles from "./FluxBulkCsvModal.module.css";

interface Review {
  body: string;
  rowCount: number;
  preview: CsvImportPreviewItem[];
  errors: CsvRowError[];
  requestKey: string;
}

interface ImportSummary {
  created: number;
  updated: number;
  stockAdjusted: number;
}

interface ImportHistoryEntry {
  id: string;
  fileName?: string | null;
  createdAt?: string | null;
  rolledBackAt?: string | null;
  summary: ImportSummary;
  canUndo: boolean;
}

const importEndpoint = "/api/admin/products/bulk/import";

const PAGE_SIZE = 12;
const sizeMessage = "This file is too large for one import. Split it into smaller CSVs.";

function stockLabel(row: CsvImportPreviewItem) {
  if (row.stockOnHand != null) return `Set to ${row.stockOnHand}`;
  if (row.stockDelta != null) return row.stockDelta > 0 ? `+${row.stockDelta}` : String(row.stockDelta);
  return "Unspecified";
}

export function FluxBulkCsvModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [reading, setReading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [page, setPage] = useState(0);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [completedId, setCompletedId] = useState<string | null>(null);
  const [undone, setUndone] = useState(false);
  const [undoTarget, setUndoTarget] = useState<Pick<ImportHistoryEntry, "id" | "fileName"> | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [history, setHistory] = useState<{ imports: ImportHistoryEntry[]; hasMore: boolean } | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [undoError, setUndoError] = useState("");
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const chooser = useRef<HTMLButtonElement>(null);
  const cancelUndo = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const selection = useRef(0);
  const importInFlight = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) {
      element.showModal();
      chooser.current?.focus({ preventScroll: true });
    }
    return () => { selection.current++; };
  }, []);

  useEffect(() => { if (undoTarget) cancelUndo.current?.focus(); }, [undoTarget]);

  useEffect(() => {
    if (!showHistory) return;
    const controller = new AbortController();
    setHistory(null);
    setHistoryError("");
    void (async () => {
      try {
        const response = await fetch(`${importEndpoint}?page=${historyPage}`, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.detail || result.error || "Could not load import history.");
        if (!controller.signal.aborted) setHistory(result);
      } catch (error) {
        if (!controller.signal.aborted) setHistoryError(error instanceof Error ? error.message : "Could not load import history.");
      }
    })();
    return () => controller.abort();
  }, [showHistory, historyPage]);

  function close() {
    if (importInFlight.current) return;
    dialog.current?.close();
    onClose();
  }

  async function selectFile(next: File) {
    if (importInFlight.current || summary) return;
    const attempt = ++selection.current;
    setFile(next);
    setReview(null);
    setMessage("");
    setPage(0);
    setReading(true);

    try {
      if (!/\.csv$/i.test(next.name)) throw new Error("Choose a .csv file.");
      if (next.size > MAX_CSV_IMPORT_REQUEST_BYTES) throw new Error(sizeMessage);
      const contents = await next.text();
      if (attempt !== selection.current) return;
      const body = JSON.stringify({ csvContent: contents });
      if (new TextEncoder().encode(body).byteLength > MAX_CSV_IMPORT_REQUEST_BYTES) throw new Error(sizeMessage);
      const { rows } = parseProductCsv(contents);
      if (!rows.length) throw new Error("This CSV contains no product rows.");
      const categories = await fetch("/api/categories", { cache: "no-store" }).then(async response => {
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error();
        return data.categories;
      }).catch(() => { throw new Error("Could not load product categories. Try choosing the CSV again."); });
      if (attempt !== selection.current) return;
      const { errors, preview } = validateBulkCsvRows(rows, new Set(), categories);
      setReview({ body, errors, preview, rowCount: rows.length, requestKey: crypto.randomUUID() });
    } catch (failure) {
      if (attempt === selection.current) {
        setMessage(failure instanceof Error ? failure.message : "Could not read this CSV.");
      }
    } finally {
      if (attempt === selection.current) setReading(false);
    }
  }

  async function importProducts() {
    if (!review || review.errors.length || reading || importInFlight.current || summary) return;
    importInFlight.current = true;
    setSubmitting(true);
    setMessage("");

    try {
      const response = await fetch(importEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": review.requestKey,
          "X-Import-Filename": encodeURIComponent(file?.name ?? "") },
        body: review.body,
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        if (Array.isArray(result.errors) && result.errors.length) {
          setReview({ ...review, errors: result.errors });
          setPage(0);
        } else {
          setMessage(result.detail || result.error || result.message || "Could not import the products.");
        }
        return;
      }

      setSummary(result.summary);
      setCompletedId(result.importId);
      onSuccess();
    } catch {
      setMessage("Could not confirm the import. Retry with this file to check the result.");
    } finally {
      importInFlight.current = false;
      setSubmitting(false);
    }
  }

  function confirmUndo(target: Pick<ImportHistoryEntry, "id" | "fileName">) {
    setUndoError("");
    setUndoTarget(target);
  }

  async function undoImport() {
    if (!undoTarget || importInFlight.current) return;
    const { id } = undoTarget;
    importInFlight.current = true;
    setSubmitting(true);
    setUndoError("");
    try {
      const response = await fetch(`${importEndpoint}?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.detail || result.error || "Could not undo this import.");
      if (id === completedId) setUndone(true);
      setHistory(previous => previous && ({ ...previous, imports: previous.imports.map(entry => entry.id === id
        ? { ...entry, rolledBackAt: result.rolledBackAt, canUndo: false } : entry) }));
      setUndoTarget(null);
      onSuccess();
    } catch (error) {
      setUndoError(error instanceof Error ? error.message : "Could not confirm the undo. Try again to check the result.");
    } finally {
      importInFlight.current = false;
      setSubmitting(false);
    }
  }

  const errors = review?.errors ?? [];
  const rowCount = review?.rowCount ?? 0;
  const pageCount = Math.ceil((errors.length || rowCount) / PAGE_SIZE);
  const offset = page * PAGE_SIZE;
  const countLabel = `${rowCount} ${rowCount === 1 ? "row" : "rows"}`;

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }}>
      <header className={styles.header}>
        <div>
          <h2 id={titleId}>{undoTarget ? "Undo import" : showHistory ? "Import history" : "Bulk product import"}</h2>
          {!undoTarget && !showHistory && <p>Upload a CSV to add products or update existing products by SKU.</p>}
        </div>
        <button type="button" className={styles.iconButton} aria-label="Close bulk import" disabled={submitting} onClick={close}><X size={21} /></button>
      </header>

      <div className={styles.body}>
        {undoTarget ? (
          <section className={styles.review}>
            {undoTarget.fileName && <h3>{undoTarget.fileName}</h3>}
            <p>Restore the previous product details and stock counts for this batch. Products created by it will be made inactive.</p>
            <p className={styles.muted}>Later changes to an affected product or stock count can block the entire undo.</p>
            {undoError && <p role="alert" className={styles.error}>{undoError}</p>}
          </section>
        ) : showHistory ? (
          <section className={styles.review} aria-label="Recent imports">
            {historyError && <p role="alert" className={styles.error}>{historyError}</p>}
            {!history && !historyError && <p className={styles.muted} role="status">Loading imports…</p>}
            {history?.imports.length === 0 && <p className={styles.muted}>No imports on this page.</p>}
            {history && history.imports.length > 0 && <ul className={styles.history}>
              {history.imports.map(entry => <li key={entry.id}>
                <div>
                  <strong>{entry.fileName || "CSV import"}</strong>
                  {entry.createdAt && <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>}
                  <span>{entry.summary.created} created · {entry.summary.updated} updated · {entry.summary.stockAdjusted} stock adjustments</span>
                </div>
                {entry.canUndo ? <button type="button" onClick={() => confirmUndo(entry)}>Undo import</button>
                  : <span>{entry.rolledBackAt ? "Undone" : "No undo snapshot"}</span>}
              </li>)}
            </ul>}
            {(historyPage > 1 || history?.hasMore) && <nav className={styles.pager} aria-label="Import history pages">
              <span>Page {historyPage}</span>
              <button type="button" disabled={historyPage <= 1} onClick={() => setHistoryPage(historyPage - 1)}>Previous</button>
              <button type="button" disabled={!history?.hasMore} onClick={() => setHistoryPage(historyPage + 1)}>Next</button>
            </nav>}
          </section>
        ) : summary ? (
          <section className={styles.complete} role="status" aria-label="Import result">
            <h3><CheckCircle2 size={20} aria-hidden="true" /> {undone ? "Import undone" : "Import complete"}</h3>
            {!undone && <dl>
              <div><dt>Products created</dt><dd>{summary.created}</dd></div>
              <div><dt>Products updated</dt><dd>{summary.updated}</dd></div>
              <div><dt>Stock adjustments</dt><dd>{summary.stockAdjusted}</dd></div>
            </dl>}
          </section>
        ) : (
          <>
            <input ref={fileInput} type="file" accept=".csv,text/csv" aria-label="CSV file" hidden
              onChange={event => {
                const next = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (next) void selectFile(next);
              }} />
            <div className={styles.fileArea} data-dragging={dragging || undefined}
              onDragOver={event => {
                if (!event.dataTransfer.types.includes("Files")) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = submitting ? "none" : "copy";
                if (!submitting) setDragging(true);
              }}
              onDragLeave={event => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
              }}
              onDrop={event => {
                event.preventDefault();
                setDragging(false);
                const dropped = event.dataTransfer.files[0];
                if (dropped) void selectFile(dropped);
              }}>
              {file ? (
                <div className={styles.selectedFile}>
                  <FileSpreadsheet size={22} aria-hidden="true" />
                  <div><strong>{file.name}</strong>{review && <span>{countLabel}</span>}</div>
                  <button type="button" disabled={submitting} onClick={() => fileInput.current?.click()}>Change file</button>
                </div>
              ) : (
                <div className={styles.dropZone}>
                  <Upload size={26} aria-hidden="true" />
                  <p>Drop a CSV here or choose a file.</p>
                  <button ref={chooser} type="button" className={styles.primary} onClick={() => fileInput.current?.click()}>Choose CSV</button>
                  <a href="/api/admin/products/bulk/export?template=true" download><Download size={16} aria-hidden="true" />Download CSV template</a>
                </div>
              )}
            </div>
            {reading && <p role="status" className={styles.muted}>Checking CSV…</p>}
            {message && <p role="alert" className={styles.error}>{message}</p>}
            {review && (errors.length ? (
              <section className={styles.review} aria-label="CSV issues">
                <h3 role="alert">{errors.length} {errors.length === 1 ? "issue needs" : "issues need"} attention</h3>
                <p className={styles.muted}>Fix these rows in your spreadsheet, then choose the corrected CSV.</p>
                <ul className={styles.issues}>
                  {errors.slice(offset, offset + PAGE_SIZE).map((error, index) => (
                    <li key={offset + index}><strong>Row {error.rowNumber}</strong><span>{error.message.replace(/^Row \d+:\s*/, "")}</span></li>
                  ))}
                </ul>
              </section>
            ) : (
              <section className={styles.review} aria-label="Import preview">
                <h3>Review products</h3>
                <p className={styles.muted}>New products stay in draft unless the CSV specifies ACTIVE, stock and warranty months. Blank stock starts at zero. Enter 0 to confirm no warranty.</p>
                <p className={styles.muted}>For existing products, a blank stock, status, warranty, sale price or cost keeps the current value. Enter CLEAR to remove a sale price or cost.</p>
                <div className={styles.tableScroll} role="region" aria-label="CSV product rows" tabIndex={0}>
                  <table className={styles.table}>
                    <thead><tr><th scope="col">Row</th><th scope="col">Product</th><th scope="col">Category</th><th scope="col">Retail price</th><th scope="col">Stock in CSV</th><th scope="col">Status in CSV</th><th scope="col">Warranty months</th></tr></thead>
                    <tbody>
                      {review.preview.slice(offset, offset + PAGE_SIZE).map(row => (
                        <tr key={row.rowNumber}>
                          <td>{row.rowNumber}</td>
                          <th scope="row">{row.name}<small>{row.sku}</small></th>
                          <td>{row.categoryName}</td>
                          <td>{formatRupiah(row.retailPrice)}</td>
                          <td>{stockLabel(row)}</td>
                          <td>{row.status ?? "Unspecified"}</td>
                          <td>{row.warrantyMonths ?? "Unspecified"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
            {pageCount > 1 && (
              <nav className={styles.pager} aria-label="CSV review pages">
                <span>Page {page + 1} of {pageCount}</span>
                <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
                <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>Next</button>
              </nav>
            )}
          </>
        )}
      </div>

      <footer className={styles.footer}>
        {undoTarget ? <>
          <button ref={cancelUndo} type="button" disabled={submitting} onClick={() => setUndoTarget(null)}>Cancel</button>
          <button type="button" className={styles.danger} disabled={submitting} onClick={() => void undoImport()}>{submitting ? "Undoing…" : "Confirm undo"}</button>
        </> : showHistory ? <button type="button" onClick={() => setShowHistory(false)}>{summary ? "Back to result" : "Back to import"}</button> : <>
          <button type="button" className={styles.historyToggle} disabled={submitting} onClick={() => { setHistoryPage(1); setShowHistory(true); }}>
            <History size={16} aria-hidden="true" /> Import history
          </button>
          {summary ? <>
            {completedId && !undone && <button type="button" onClick={() => confirmUndo({ id: completedId, fileName: file?.name })}>Undo import</button>}
            <button type="button" className={styles.primary} onClick={close}>Done</button>
          </> : <>
            {review && errors.length === 0 && <p>Changes are saved together. A failed import saves none of the rows.</p>}
            <button type="button" disabled={submitting} onClick={close}>Cancel</button>
            {file && <button type="button" className={styles.primary} disabled={!review || reading || errors.length > 0 || submitting}
              onClick={() => void importProducts()}>{submitting ? "Importing…" : review ? `Import ${countLabel}` : "Import CSV"}</button>}
          </>}
        </>}
      </footer>
    </dialog>
  );
}
