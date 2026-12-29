"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Package, RefreshCw, ShieldAlert } from "lucide-react";
import {
  decodeBarcodesFromFile,
  DetectedBarcodePicker,
  LiveBarcodeCamera,
  ScanActionButtons,
} from "./SerialBarcodeScanner";

type TrackedLine = {
  id: string;
  name: string;
  variant?: string;
  image?: string | null;
  quantity: number;
  pending: string[];
  assigned: { number: string; shipment: string | null }[];
};
type SerialStatus = { editable: boolean; lines: TrackedLine[] };

export type SerialSummary = {
  loaded: boolean;
  hasTracked: boolean;
  total: number;
  recorded: number;
  complete: boolean;
};

const buttonClass =
  "min-h-[44px] rounded-xl border border-cyan-800 px-3.5 text-xs font-semibold text-cyan-300 disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]";

function buildUnitSlots(pending: string[], allowed: number): string[] {
  return Array.from({ length: allowed }, (_, idx) => pending[idx] ?? "");
}

function cleanNumbers(slots: string[]): string[] {
  return slots.map(value => value.trim()).filter(Boolean);
}

function readStoredDrafts(storageKey: string): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v) && v.every(item => typeof item === "string")) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredDrafts(storageKey: string, drafts: Record<string, string[]>) {
  try {
    if (Object.keys(drafts).length === 0) {
      window.localStorage.removeItem(storageKey);
    } else {
      window.localStorage.setItem(storageKey, JSON.stringify(drafts));
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function OrderSerialsPanel({
  orderId,
  canEdit,
  orderStatus,
  embedded = false,
  prominent = false,
  onStatusChange,
}: {
  orderId: string;
  canEdit: boolean;
  orderStatus?: string;
  embedded?: boolean;
  prominent?: boolean;
  onStatusChange?: (summary: SerialSummary) => void;
}) {
  const storageKey = `incus:serial-drafts:${orderId}`;
  const [data, setData] = useState<SerialStatus | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [busyLineId, setBusyLineId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [activeCamera, setActiveCamera] = useState<{ lineId: string; slotIdx: number; label: string } | null>(null);
  const [photoBusyKey, setPhotoBusyKey] = useState<string | null>(null);
  const [multiBarcodes, setMultiBarcodes] = useState<{ lineId: string; slotIdx: number; codes: string[] } | null>(null);
  const endpoint = `/api/admin/orders/${encodeURIComponent(orderId)}/serials`;

  const dataRef = useRef<SerialStatus | null>(null);
  const draftsRef = useRef<Record<string, string[]>>({});
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const debounceTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  dataRef.current = data;
  draftsRef.current = drafts;

  const updateDrafts = useCallback(
    (updater: (prev: Record<string, string[]>) => Record<string, string[]>) => {
      setDrafts(prev => {
        const next = updater(prev);
        draftsRef.current = next;
        writeStoredDrafts(storageKey, next);
        return next;
      });
    },
    [storageKey]
  );

  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(endpoint, { signal, cache: "no-store" });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || "Could not load order serial numbers.");
    if (!signal?.aborted) {
      setData(result);
      dataRef.current = result;
      const stored = readStoredDrafts(storageKey);
      const validDrafts: Record<string, string[]> = {};
      for (const line of (result.lines as TrackedLine[])) {
        const allowed = Math.max(0, line.quantity - line.assigned.length);
        const savedDraft = stored[line.id];
        if (savedDraft && allowed > 0) {
          const normalized = Array.from({ length: allowed }, (_, idx) => savedDraft[idx] ?? "");
          if (JSON.stringify(cleanNumbers(normalized)) !== JSON.stringify(line.pending)) {
            validDrafts[line.id] = normalized;
          }
        }
      }
      setDrafts(validDrafts);
      draftsRef.current = validDrafts;
      writeStoredDrafts(storageKey, validDrafts);
    }
  }, [endpoint, storageKey]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void load(controller.signal).catch(err => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [load, orderStatus]);

  const total = data?.lines.reduce((sum, line) => sum + line.quantity, 0) ?? 0;
  const recorded = data?.lines.reduce((sum, line) => sum + line.pending.length + line.assigned.length, 0) ?? 0;
  const hasTracked = Boolean(data?.lines.length);
  const complete = hasTracked && total > 0 && recorded >= total;

  useEffect(() => {
    if (!onStatusChange) return;
    if (!data) {
      onStatusChange({ loaded: false, hasTracked: true, total: 0, recorded: 0, complete: false });
      return;
    }
    onStatusChange({ loaded: true, hasTracked, total, recorded, complete });
  }, [data, hasTracked, total, recorded, complete, onStatusChange]);

  const saveLine = useCallback(
    (lineId: string, opts?: { silent?: boolean }) => {
      if (debounceTimersRef.current[lineId]) {
        clearTimeout(debounceTimersRef.current[lineId]);
        delete debounceTimersRef.current[lineId];
      }

      const task = saveChainRef.current.then(async () => {
        const currentData = dataRef.current;
        if (!currentData || !currentData.editable || !canEdit) return;
        const line = currentData.lines.find(item => item.id === lineId);
        if (!line) return;
        const allowed = Math.max(0, line.quantity - line.assigned.length);
        const slots = draftsRef.current[lineId];
        if (!slots) return;
        const numbers = cleanNumbers(slots);
        if (numbers.length > allowed) return;
        if (JSON.stringify(numbers) === JSON.stringify(line.pending)) {
          updateDrafts(prev => {
            if (!(lineId in prev)) return prev;
            const next = { ...prev };
            delete next[lineId];
            return next;
          });
          return;
        }

        setBusyLineId(lineId);
        setError("");
        if (!opts?.silent) setMessage("");
        try {
          const response = await fetch(endpoint, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lineId, numbers, expected: line.pending }),
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.error || "Could not save serial numbers.");
          setData(result);
          dataRef.current = result;
          // Only clear local draft if user has not typed newer text while saving
          updateDrafts(prev => {
            const latest = prev[lineId];
            if (!latest || JSON.stringify(cleanNumbers(latest)) === JSON.stringify(numbers)) {
              const next = { ...prev };
              delete next[lineId];
              return next;
            }
            return prev;
          });
          setMessage(opts?.silent ? "Auto-saved." : "Serial numbers saved.");
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : "Could not save serial numbers.");
        } finally {
          setBusyLineId(null);
        }
      });

      saveChainRef.current = task.catch(() => {});
      return task;
    },
    [canEdit, endpoint, updateDrafts]
  );

  const scheduleAutoSave = useCallback(
    (lineId: string) => {
      if (debounceTimersRef.current[lineId]) {
        clearTimeout(debounceTimersRef.current[lineId]);
      }
      debounceTimersRef.current[lineId] = setTimeout(() => {
        delete debounceTimersRef.current[lineId];
        void saveLine(lineId, { silent: true });
      }, 650);
    },
    [saveLine]
  );

  // Flush any unsaved dirty lines to the server if the dialog closes or unmounts
  useEffect(() => {
    const timers = debounceTimersRef.current;
    return () => {
      for (const timer of Object.values(timers)) clearTimeout(timer);
      const currentData = dataRef.current;
      const currentDrafts = draftsRef.current;
      if (!currentData || !currentData.editable || !canEdit) return;
      for (const line of currentData.lines) {
        const slots = currentDrafts[line.id];
        if (!slots) continue;
        const numbers = cleanNumbers(slots);
        const allowed = Math.max(0, line.quantity - line.assigned.length);
        if (numbers.length <= allowed && JSON.stringify(numbers) !== JSON.stringify(line.pending)) {
          void fetch(endpoint, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lineId: line.id, numbers, expected: line.pending }),
            keepalive: true,
          }).catch(() => {});
        }
      }
    };
  }, [canEdit, endpoint]);

  const busy = busyLineId;

  if (!data && !error) {
    if (!prominent) return null;
    return <div className="text-xs text-slate-400 py-2">Loading serial number requirements...</div>;
  }

  if (!data?.lines.length && !error) return null;

  const linesContent = (
    <div className="space-y-3">
      {error && <p role="alert" className="text-rose-300 font-medium">{error}</p>}
      {message && (
        <p role="status" className="text-emerald-300 font-medium flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </p>
      )}
      {data?.lines.map(line => {
        const canSave = canEdit && data.editable && line.assigned.length < line.quantity;
        const allowed = Math.max(0, line.quantity - line.assigned.length);
        const slots = drafts[line.id] ?? buildUnitSlots(line.pending, allowed);
        const enteredNumbers = cleanNumbers(slots);
        const count = enteredNumbers.length;
        const lineSaved = line.pending.length + line.assigned.length;
        const lineComplete = lineSaved >= line.quantity;
        const dirty = JSON.stringify(enteredNumbers) !== JSON.stringify(line.pending);

        const updateSlot = (slotIdx: number, value: string) => {
          updateDrafts(previous => {
            const next = [...(previous[line.id] ?? buildUnitSlots(line.pending, allowed))];
            next[slotIdx] = value;
            return { ...previous, [line.id]: next };
          });
          scheduleAutoSave(line.id);
        };

        const handlePaste = (slotIdx: number, e: React.ClipboardEvent<HTMLInputElement>) => {
          const text = e.clipboardData.getData("text");
          if (!text.includes("\n") && !text.includes("\r")) return;
          e.preventDefault();
          const pastedLines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
          if (!pastedLines.length) return;
          updateDrafts(previous => {
            const next = [...(previous[line.id] ?? buildUnitSlots(line.pending, allowed))];
            for (let offset = 0; offset < pastedLines.length && slotIdx + offset < allowed; offset++) {
              next[slotIdx + offset] = pastedLines[offset];
            }
            return { ...previous, [line.id]: next };
          });
          scheduleAutoSave(line.id);
        };

        const applyScannedCode = (slotIdx: number, code: string) => {
          updateSlot(slotIdx, code);
          setMultiBarcodes(null);
          setMessage(`Scanned barcode: ${code}`);
          void saveLine(line.id, { silent: true });
        };

        const handleDetectedBarcodes = (slotIdx: number, codes: string[]) => {
          setActiveCamera(null);
          if (codes.length === 1) {
            applyScannedCode(slotIdx, codes[0]);
          } else if (codes.length > 1) {
            setMultiBarcodes({ lineId: line.id, slotIdx, codes });
          } else {
            setError("No barcode detected in that photo. Try a closer, sharper shot of the S/N barcode.");
          }
        };

        const handlePhotoScan = async (slotIdx: number, file: File) => {
          const key = `${line.id}-${slotIdx}`;
          setPhotoBusyKey(key);
          setError("");
          setMessage("");
          setMultiBarcodes(null);
          try {
            const codes = await decodeBarcodesFromFile(file);
            handleDetectedBarcodes(slotIdx, codes);
          } catch {
            setError("Could not read barcode from that photo. Try a clearer image or enter it manually.");
          } finally {
            setPhotoBusyKey(null);
          }
        };

        return (
          <section
            key={line.id}
            className={`space-y-3 rounded-xl border p-3.5 ${
              prominent && !lineComplete
                ? "border-amber-500/40 bg-white/[0.02]"
                : "border-white/10 bg-white/[0.02]"
            }`}
          >
            <div className="flex items-start gap-3">
              <div className="w-12 h-12 rounded-lg border border-white/10 bg-black/30 overflow-hidden shrink-0 flex items-center justify-center">
                {line.image ? (
                  <img
                    src={line.image}
                    alt={line.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Package className="w-5 h-5 text-slate-400" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-zinc-100 text-sm leading-snug break-words">
                    {line.name}
                  </p>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${
                      lineComplete
                        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                        : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                    }`}
                  >
                    {lineSaved} / {line.quantity} saved
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  {line.variant ? `${line.variant} · ` : ""}Qty {line.quantity}
                </p>
              </div>
            </div>

            {line.assigned.length > 0 && (
              <ul className="space-y-1 text-xs">
                {line.assigned.map(serial => (
                  <li key={serial.number} className="break-all">
                    <span className="font-mono text-zinc-100">{serial.number}</span>
                    <span className="ms-2 text-slate-400">{serial.shipment || "Assigned to shipment"}</span>
                  </li>
                ))}
              </ul>
            )}

            {canSave ? (
              <div className="space-y-2.5">
                <div className="space-y-2">
                  {slots.map((slotValue, slotIdx) => {
                    const unitNumber = line.assigned.length + slotIdx + 1;
                    const inputId = `sn-${line.id}-${slotIdx}`;
                    const slotKey = `${line.id}-${slotIdx}`;
                    const isCameraOpen =
                      activeCamera?.lineId === line.id && activeCamera?.slotIdx === slotIdx;
                    const isMultiOpen =
                      multiBarcodes?.lineId === line.id && multiBarcodes?.slotIdx === slotIdx;
                    const unitLabel =
                      line.quantity > 1 ? `${line.name} (Unit ${unitNumber})` : line.name;

                    return (
                      <div key={inputId} className="space-y-1.5">
                        <label htmlFor={inputId} className="block text-xs font-medium text-slate-300">
                          {line.quantity > 1
                            ? `Unit ${unitNumber} Serial Number (required)`
                            : "Serial Number (required)"}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id={inputId}
                            type="text"
                            value={slotValue}
                            spellCheck={false}
                            autoComplete="off"
                            maxLength={128}
                            disabled={busy === line.id}
                            placeholder={
                              line.quantity > 1
                                ? `Scan or enter SN for unit ${unitNumber}...`
                                : "Scan or enter unit serial number..."
                            }
                            onChange={event => updateSlot(slotIdx, event.target.value)}
                            onBlur={() => {
                              if (dirty) void saveLine(line.id, { silent: true });
                            }}
                            onPaste={event => handlePaste(slotIdx, event)}
                            onKeyDown={event => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                const nextInput = document.getElementById(`sn-${line.id}-${slotIdx + 1}`);
                                if (nextInput) {
                                  nextInput.focus();
                                } else if (dirty) {
                                  void saveLine(line.id);
                                }
                              }
                            }}
                            className="block flex-1 min-w-0 min-h-[44px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:outline-none focus:border-[#37baf2]"
                          />
                          <ScanActionButtons
                            disabled={busy === line.id}
                            scanningPhoto={photoBusyKey === slotKey}
                            cameraOpen={isCameraOpen}
                            onToggleCamera={() => {
                              setError("");
                              setMultiBarcodes(null);
                              setActiveCamera(isCameraOpen ? null : { lineId: line.id, slotIdx, label: unitLabel });
                            }}
                            onPhotoSelected={file => void handlePhotoScan(slotIdx, file)}
                          />
                        </div>

                        {isCameraOpen && (
                          <LiveBarcodeCamera
                            label={unitLabel}
                            onDetected={codes => handleDetectedBarcodes(slotIdx, codes)}
                            onClose={() => setActiveCamera(null)}
                          />
                        )}

                        {isMultiOpen && multiBarcodes && (
                          <DetectedBarcodePicker
                            codes={multiBarcodes.codes}
                            onPick={code => applyScannedCode(slotIdx, code)}
                            onDismiss={() => setMultiBarcodes(null)}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <p className="text-xs text-slate-400">
                    {busy === line.id
                      ? "Saving..."
                      : dirty
                      ? `${count} / ${allowed} ${allowed === 1 ? "unit" : "units"} entered (auto-saving...)`
                      : `${count} / ${allowed} ${allowed === 1 ? "unit" : "units"} saved`}
                  </p>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy !== null || count > allowed || !dirty}
                    onClick={() => void saveLine(line.id)}
                  >
                    {busy === line.id ? "Saving..." : "Save serial numbers"}
                  </button>
                </div>
              </div>
            ) : line.pending.length > 0 ? (
              <ul className="space-y-1 font-mono text-xs text-zinc-100">
                {line.pending.map(serial => (
                  <li key={serial} className="break-all">{serial}</li>
                ))}
              </ul>
            ) : null}
          </section>
        );
      })}
      {!prominent && (
        <button
          type="button"
          className={buttonClass}
          disabled={busy !== null}
          onClick={() => {
            setError("");
            setMessage("");
            void load().catch(err => setError(err.message));
          }}
        >
          Reload serial numbers
        </button>
      )}
    </div>
  );

  if (prominent) {
    return (
      <section aria-label="Serial numbers required before dispatch" className="space-y-3.5 text-xs text-slate-300">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Serial Numbers</h3>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                  complete
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                }`}
              >
                {complete ? (
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{complete ? "All Saved" : "Required"}</span>
              </span>
            </div>
            <button
              type="button"
              disabled={busy !== null}
              aria-label="Reload serial numbers"
              onClick={() => {
                setError("");
                setMessage("");
                void load().catch(err => setError(err.message));
              }}
              className="shrink-0 min-h-[44px] px-3 rounded-xl border border-white/10 text-slate-300 hover:bg-white/10 inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reload</span>
            </button>
          </div>
          <p className="text-xs text-slate-400">
            Record and save the serial number for every unit being shipped ({recorded} / {total} saved).
          </p>
        </div>
        {linesContent}
      </section>
    );
  }

  return (
    <details className={embedded ? "p-5 text-xs text-slate-300" : "rounded-xl border border-white/10 p-4 text-xs text-slate-300"}>
      <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 font-semibold text-zinc-100">
        <span>Serial numbers</span>
        {total ? <span className="font-normal text-slate-400">{recorded} / {total} recorded</span> : null}
      </summary>
      {linesContent}
    </details>
  );
}
