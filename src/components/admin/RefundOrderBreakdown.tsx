"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Barcode,
  Calculator,
  CheckCircle2,
  ExternalLink,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { formatRupiah } from "@/lib/utils/currency";
import {
  DetectedBarcodePicker,
  LiveBarcodeCamera,
  ScanActionButtons,
  decodeBarcodesFromFile,
} from "./SerialBarcodeScanner";

export interface OrderItemSummary {
  id: string;
  product_id?: string | null;
  product_url?: string | null;
  name: string;
  sku?: string | null;
  variant?: string | null;
  quantity: number;
  unit_price: number;
  discount: number;
  line_total: number;
  tax_amount: number;
  serial_tracking_required: boolean;
  image?: string | null;
}

export interface OrderFinancialsSummary {
  subtotal: number;
  shipping_fee: number;
  assembly_fee: number;
  discount_amount: number;
  tax_amount: number;
  tax_rate: number;
  tax_mode: "inclusive" | "not_collected";
  dpp_amount: number;
  total: number;
  promo_code?: string | null;
}

export interface OutboundSerialLine {
  id: string;
  name: string;
  variant?: string | null;
  image?: string | null;
  quantity: number;
  pending: string[];
  assigned: Array<{ number: string; shipment: string | null }>;
}

interface OutboundSerialEntry {
  serial: string;
  lineId: string;
  lineName: string;
  variant?: string | null;
  shipment: string | null;
  status: "shipped" | "recorded";
}

export interface SerialCrossCheckItem {
  claimed: string;
  status: "matched" | "mismatch" | "unverified";
  match?: OutboundSerialEntry;
}

/**
 * Extracts serial numbers from customer_notes formatted as "Serial: ...",
 * "Serial Number: ...", "S/N: ...", or "SN: ...".
 */
export function extractClaimedSerials(notes?: string | null): string[] {
  if (!notes) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const lines = notes.split(/\r?\n/);
  for (const rawLine of lines) {
    const match = rawLine.match(/^\s*(?:serial(?:\s+number)?|s\/n|sn)\s*[:#-]\s*(.+)$/i);
    if (!match) continue;
    const parts = match[1]
      .split(/[,;]+/)
      .map((part) => part.trim())
      .filter(Boolean);
    for (const part of parts) {
      const key = part.toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        found.push(part);
      }
    }
  }
  return found;
}

export function indexOutboundSerials(lines: OutboundSerialLine[]): Map<string, OutboundSerialEntry> {
  const index = new Map<string, OutboundSerialEntry>();
  for (const line of lines) {
    for (const item of line.assigned || []) {
      const serial = String(item.number || "").trim();
      if (!serial) continue;
      index.set(serial.toUpperCase(), {
        serial,
        lineId: line.id,
        lineName: line.name,
        variant: line.variant,
        shipment: item.shipment ?? null,
        status: "shipped",
      });
    }
    for (const raw of line.pending || []) {
      const serial = String(raw || "").trim();
      if (!serial) continue;
      const key = serial.toUpperCase();
      if (!index.has(key)) {
        index.set(key, {
          serial,
          lineId: line.id,
          lineName: line.name,
          variant: line.variant,
          shipment: null,
          status: "recorded",
        });
      }
    }
  }
  return index;
}

export function crossCheckClaimedSerials(
  claimedSerials: string[],
  outboundLines: OutboundSerialLine[]
): SerialCrossCheckItem[] {
  const index = indexOutboundSerials(outboundLines);
  const hasAnyOutbound = index.size > 0;
  return claimedSerials.map((claimed) => {
    const match = index.get(claimed.trim().toUpperCase());
    if (match) {
      return { claimed, status: "matched", match };
    }
    return {
      claimed,
      status: hasAnyOutbound ? "mismatch" : "unverified",
    };
  });
}

export function computeIncludedPpn(
  gross: number,
  taxRate: number,
  taxMode: "inclusive" | "not_collected"
): { gross: number; dpp: number; ppn: number; ratePercent: number } {
  const safeGross = Math.max(0, Math.round(gross));
  if (taxMode === "not_collected" || !Number.isFinite(taxRate) || taxRate <= 0) {
    return { gross: safeGross, dpp: safeGross, ppn: 0, ratePercent: 0 };
  }
  const bps = Math.round(taxRate * 10000);
  const denominator = BigInt(10000 + bps);
  const numerator = BigInt(safeGross) * BigInt(10000);
  const dpp = Number((numerator + denominator / BigInt(2)) / denominator);
  return {
    gross: safeGross,
    dpp,
    ppn: safeGross - dpp,
    ratePercent: Math.round(taxRate * 1000) / 10,
  };
}

export function ClaimSerialVerification({
  customerNotes,
  outboundSerials,
}: {
  customerNotes?: string | null;
  outboundSerials: OutboundSerialLine[];
}) {
  const claimed = useMemo(() => extractClaimedSerials(customerNotes), [customerNotes]);
  const outboundIndex = useMemo(() => indexOutboundSerials(outboundSerials), [outboundSerials]);
  const results = useMemo(
    () => crossCheckClaimedSerials(claimed, outboundSerials),
    [claimed, outboundSerials]
  );

  if (claimed.length === 0) {
    if (outboundIndex.size === 0) return null;
    return (
      <div className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-slate-300 flex items-center gap-2">
        <Barcode className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
        <span>
          Customer did not enter a serial number. Compare any proof photos against the{" "}
          <strong className="text-white">{outboundIndex.size}</strong> recorded outbound serial
          {outboundIndex.size === 1 ? "" : "s"} listed below.
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
        <Barcode className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Serial Number Cross-Check</span>
      </div>
      <div className="space-y-2">
        {results.map((item) => {
          if (item.status === "matched" && item.match) {
            return (
              <div
                key={item.claimed}
                className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200 flex flex-wrap items-center gap-x-2 gap-y-1"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />
                <span className="font-bold">Verified Match:</span>
                <code className="font-mono font-semibold text-white">{item.claimed}</code>
                <span>
                  matches <strong>{item.match.lineName}</strong>
                  {item.match.variant ? ` (${item.match.variant})` : ""}
                  {item.match.shipment ? ` · Shipment ${item.match.shipment}` : " · Recorded at dispatch"}
                </span>
              </div>
            );
          }
          if (item.status === "mismatch") {
            return (
              <div
                key={item.claimed}
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/15 px-3 py-2 text-xs text-red-200 flex flex-wrap items-center gap-x-2 gap-y-1"
              >
                <ShieldAlert className="w-4 h-4 text-red-300 shrink-0" aria-hidden="true" />
                <span className="font-bold">Serial Mismatch:</span>
                <code className="font-mono font-semibold text-white">{item.claimed}</code>
                <span>
                  does not match any of the {outboundIndex.size} outbound serial
                  {outboundIndex.size === 1 ? "" : "s"} recorded for this order. Verify the unit sticker before approving.
                </span>
              </div>
            );
          }
          return (
            <div
              key={item.claimed}
              className="rounded-xl border border-amber-500/30 bg-amber-500/15 px-3 py-2 text-xs text-amber-200 flex flex-wrap items-center gap-x-2 gap-y-1"
            >
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
              <span className="font-bold">Unverified Serial:</span>
              <code className="font-mono font-semibold text-white">{item.claimed}</code>
              <span>was submitted by the customer, but no outbound serials were recorded for this order.</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface RefundOrderBreakdownProps {
  orderId: string;
  orderItems: OrderItemSummary[];
  orderFinancials: OrderFinancialsSummary | null;
  outboundSerials: OutboundSerialLine[];
  remainingRefundable: number;
  interactive: boolean;
  showTopBorder?: boolean;
  onApplyCalculatedAmount: (amount: number, suggestedReason?: string) => void;
}

export function RefundOrderBreakdown({
  orderId,
  orderItems,
  orderFinancials,
  outboundSerials,
  remainingRefundable,
  interactive,
  showTopBorder = false,
  onApplyCalculatedAmount,
}: RefundOrderBreakdownProps) {
  const [selectedQtyByItem, setSelectedQtyByItem] = useState<Record<string, number>>({});
  const [includeShipping, setIncludeShipping] = useState(false);
  const [includeAssembly, setIncludeAssembly] = useState(false);

  // Reset calculator selection whenever the active order changes
  useEffect(() => {
    setSelectedQtyByItem({});
    setIncludeShipping(false);
    setIncludeAssembly(false);
  }, [orderId]);

  const serialsByLineId = useMemo(() => {
    const map = new Map<string, OutboundSerialLine>();
    for (const line of outboundSerials) {
      map.set(line.id, line);
    }
    return map;
  }, [outboundSerials]);

  const taxRate = orderFinancials?.tax_rate ?? 0.11;
  const taxMode = orderFinancials?.tax_mode ?? "inclusive";

  const orderTaxSplit = useMemo(() => {
    const total = orderFinancials?.total ?? orderItems.reduce((sum, item) => sum + item.line_total, 0);
    if (orderFinancials && orderFinancials.tax_amount > 0 && orderFinancials.dpp_amount > 0) {
      return {
        gross: total,
        dpp: orderFinancials.dpp_amount,
        ppn: orderFinancials.tax_amount,
        ratePercent: Math.round(taxRate * 1000) / 10,
      };
    }
    return computeIncludedPpn(total, taxRate, taxMode);
  }, [orderFinancials, orderItems, taxRate, taxMode]);

  const calculation = useMemo(() => {
    let rawTotal = 0;
    const labels: string[] = [];

    for (const item of orderItems) {
      const selectedQty = selectedQtyByItem[item.id] || 0;
      if (selectedQty <= 0) continue;
      const lineShare =
        selectedQty >= item.quantity
          ? item.line_total
          : Math.round((item.line_total * selectedQty) / item.quantity);
      rawTotal += lineShare;
      labels.push(`${selectedQty}x ${item.name}`);
    }

    if (includeShipping && orderFinancials && orderFinancials.shipping_fee > 0) {
      rawTotal += orderFinancials.shipping_fee;
      labels.push("shipping fee");
    }
    if (includeAssembly && orderFinancials && orderFinancials.assembly_fee > 0) {
      rawTotal += orderFinancials.assembly_fee;
      labels.push("assembly fee");
    }

    const cappedTotal = Math.min(rawTotal, remainingRefundable);
    const exceedsRemaining = rawTotal > remainingRefundable;
    const taxSplit = computeIncludedPpn(cappedTotal, taxRate, taxMode);
    const suggestedReason =
      labels.length > 0 ? `Partial refund for ${labels.join(", ")}` : undefined;

    return {
      rawTotal,
      cappedTotal,
      exceedsRemaining,
      selectedCount: labels.length,
      taxSplit,
      suggestedReason,
    };
  }, [
    orderItems,
    selectedQtyByItem,
    includeShipping,
    includeAssembly,
    orderFinancials,
    remainingRefundable,
    taxRate,
    taxMode,
  ]);

  if (orderItems.length === 0) return null;

  const toggleItem = (item: OrderItemSummary) => {
    setSelectedQtyByItem((prev) => {
      const current = prev[item.id] || 0;
      if (current > 0) {
        const next = { ...prev };
        delete next[item.id];
        return next;
      }
      return { ...prev, [item.id]: item.quantity };
    });
  };

  const setItemQty = (itemId: string, qty: number, maxQty: number) => {
    const clamped = Math.max(0, Math.min(maxQty, qty));
    setSelectedQtyByItem((prev) => {
      if (clamped === 0) {
        const next = { ...prev };
        delete next[itemId];
        return next;
      }
      return { ...prev, [itemId]: clamped };
    });
  };

  const handleClear = () => {
    setSelectedQtyByItem({});
    setIncludeShipping(false);
    setIncludeAssembly(false);
  };

  const shippingFee = orderFinancials?.shipping_fee ?? 0;
  const assemblyFee = orderFinancials?.assembly_fee ?? 0;
  const discountAmount = orderFinancials?.discount_amount ?? 0;

  return (
    <div className={`${showTopBorder ? "pt-4 border-t border-white/5 " : ""}space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
          {interactive ? (
            <Calculator className="w-3.5 h-3.5 text-[#37baf2]" aria-hidden="true" />
          ) : (
            <Package className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          )}
          <span>
            {interactive
              ? "Order Breakdown, Outbound Serials & Partial-Refund Calculator"
              : "Order Items & Recorded Outbound Serials"}
          </span>
        </div>
        {orderTaxSplit.ppn > 0 && (
          <span className="text-[11px] text-slate-400">
            Prices include PPN {orderTaxSplit.ratePercent}% (DPP {formatRupiah(orderTaxSplit.dpp)} + PPN{" "}
            {formatRupiah(orderTaxSplit.ppn)})
          </span>
        )}
      </div>

      {/* Line Items List */}
      <div className="rounded-xl border border-white/10 bg-black/30 divide-y divide-white/10">
        {orderItems.map((item) => {
          const serialLine = serialsByLineId.get(item.id);
          const allSerials: Array<{ number: string; shipment: string | null }> = [
            ...(serialLine?.assigned || []),
            ...(serialLine?.pending || []).map((number) => ({ number, shipment: null })),
          ];
          const selectedQty = selectedQtyByItem[item.id] || 0;
          const isSelected = selectedQty > 0;
          const effectiveUnitPrice =
            item.quantity > 0 ? Math.round(item.line_total / item.quantity) : item.unit_price;

          return (
            <div
              key={item.id}
              className={`p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs transition-colors ${
                isSelected ? "bg-[#37baf2]/10" : ""
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                {interactive && (
                  <label className="min-h-[44px] min-w-[44px] -ml-2 -my-2 flex items-center justify-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleItem(item)}
                      aria-label={`Include ${item.name} in partial refund`}
                      className="w-4 h-4 rounded accent-[#37baf2] cursor-pointer"
                    />
                  </label>
                )}

                {item.image ? (
                  <img
                    src={item.image}
                    alt={item.name}
                    className="w-10 h-10 rounded-lg object-cover border border-white/10 bg-black/40 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center shrink-0">
                    <Package className="w-4 h-4 text-slate-400" aria-hidden="true" />
                  </div>
                )}

                <div className="min-w-0 space-y-1">
                  {item.product_url ? (
                    <a
                      href={item.product_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-white hover:text-[#37baf2] hover:underline leading-snug inline-flex items-center gap-1"
                    >
                      <span>{item.name}</span>
                      <ExternalLink className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
                    </a>
                  ) : (
                    <div className="font-semibold text-white leading-snug">{item.name}</div>
                  )}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                    {item.variant && <span>{item.variant}</span>}
                    {item.sku && <span className="font-mono">SKU: {item.sku}</span>}
                    <span>
                      {item.quantity} x {formatRupiah(effectiveUnitPrice)}
                    </span>
                    {item.discount > 0 && (
                      <span className="text-emerald-300">
                        (-{formatRupiah(item.discount)} promo)
                      </span>
                    )}
                  </div>

                  {/* Outbound Serial Numbers for this line */}
                  {(item.serial_tracking_required || allSerials.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1">
                        <Barcode className="w-3 h-3" aria-hidden="true" />
                        <span>Outbound SN:</span>
                      </span>
                      {allSerials.length > 0 ? (
                        allSerials.map((entry) => (
                          <span
                            key={`${item.id}-${entry.number}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold border border-sky-500/30 bg-sky-500/15 text-sky-300"
                          >
                            <span>{entry.number}</span>
                            {entry.shipment && (
                              <span className="text-[10px] font-sans opacity-80">
                                ({entry.shipment})
                              </span>
                            )}
                          </span>
                        ))
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border border-amber-500/30 bg-amber-500/15 text-amber-300">
                          Not recorded yet
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-10 sm:pl-0">
                {interactive && isSelected && item.quantity > 1 && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                    <span>Refund qty:</span>
                    <select
                      value={selectedQty}
                      onChange={(e) => setItemQty(item.id, Number(e.target.value), item.quantity)}
                      aria-label={`Refund quantity for ${item.name}`}
                      className="min-h-[44px] px-2.5 rounded-xl bg-black/40 border border-white/15 text-white text-xs font-semibold focus:outline-none focus:border-[#37baf2]"
                    >
                      {Array.from({ length: item.quantity }, (_, idx) => idx + 1).map((qty) => (
                        <option key={qty} value={qty} className="bg-[#12141A]">
                          {qty} of {item.quantity}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <div className="text-right">
                  <div className="font-bold text-white">{formatRupiah(item.line_total)}</div>
                  {isSelected && selectedQty < item.quantity && (
                    <div className="text-[11px] font-semibold text-[#37baf2]">
                      Selected: {formatRupiah(Math.round((item.line_total * selectedQty) / item.quantity))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {/* Fees & Order Financial Summary Row */}
        <div className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs bg-white/5">
          <div className="flex flex-wrap items-center gap-3">
            {shippingFee > 0 &&
              (interactive ? (
                <label className="min-h-[44px] px-2.5 rounded-xl border border-white/10 bg-black/30 inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeShipping}
                    onChange={(e) => setIncludeShipping(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#37baf2] cursor-pointer"
                  />
                  <span className="text-slate-200 font-semibold">
                    Shipping Fee ({formatRupiah(shippingFee)})
                  </span>
                </label>
              ) : (
                <span className="text-slate-300">
                  Shipping: <strong className="text-white">{formatRupiah(shippingFee)}</strong>
                </span>
              ))}

            {assemblyFee > 0 &&
              (interactive ? (
                <label className="min-h-[44px] px-2.5 rounded-xl border border-white/10 bg-black/30 inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAssembly}
                    onChange={(e) => setIncludeAssembly(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#37baf2] cursor-pointer"
                  />
                  <span className="text-slate-200 font-semibold">
                    Assembly Fee ({formatRupiah(assemblyFee)})
                  </span>
                </label>
              ) : (
                <span className="text-slate-300">
                  Assembly: <strong className="text-white">{formatRupiah(assemblyFee)}</strong>
                </span>
              ))}

            {discountAmount > 0 && (
              <span className="text-emerald-300">
                Promo{orderFinancials?.promo_code ? ` (${orderFinancials.promo_code})` : ""}:{" "}
                <strong>-{formatRupiah(discountAmount)}</strong>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-slate-400">
              Order Total:{" "}
              <strong className="text-white">
                {formatRupiah(orderFinancials?.total ?? orderTaxSplit.gross)}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Calculator Action Bar (only when refund form is unlocked) */}
      {interactive && (
        <div className="rounded-xl border border-white/10 bg-black/30 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <div className="text-slate-300">
              Calculated Refund:{" "}
              <strong className="text-white text-sm">{formatRupiah(calculation.cappedTotal)}</strong>
              {calculation.selectedCount === 0 && (
                <span className="text-slate-400 ml-2">
                  Select items or fees above to calculate a partial refund.
                </span>
              )}
            </div>
            {calculation.cappedTotal > 0 && calculation.taxSplit.ppn > 0 && (
              <div className="text-[11px] text-slate-400">
                Includes PPN {calculation.taxSplit.ratePercent}%: DPP{" "}
                {formatRupiah(calculation.taxSplit.dpp)} + PPN {formatRupiah(calculation.taxSplit.ppn)}
              </div>
            )}
            {calculation.exceedsRemaining && (
              <div className="text-[11px] text-amber-300 font-medium">
                Selection ({formatRupiah(calculation.rawTotal)}) exceeds remaining refundable balance; capped at{" "}
                {formatRupiah(remainingRefundable)}.
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={calculation.cappedTotal <= 0}
              onClick={() =>
                onApplyCalculatedAmount(calculation.cappedTotal, calculation.suggestedReason)
              }
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#37baf2] hover:brightness-110 text-[#0A0B0E] font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Apply to Refund Amount</span>
            </button>
            <button
              type="button"
              disabled={remainingRefundable <= 0}
              onClick={() => onApplyCalculatedAmount(remainingRefundable)}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-xs disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]"
            >
              Full Remaining ({formatRupiah(remainingRefundable)})
            </button>
            {calculation.selectedCount > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 font-semibold text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface RmaNonRefundCompletionFormProps {
  orderId: string;
  rmaId: string;
  orderItems: OrderItemSummary[];
  outboundSerials: OutboundSerialLine[];
  forcedKind?: "repair" | "replacement";
  onCompleted: (message: string) => void | Promise<void>;
}

export function RmaNonRefundCompletionForm({
  orderId,
  rmaId,
  orderItems,
  outboundSerials,
  forcedKind,
  onCompleted,
}: RmaNonRefundCompletionFormProps) {
  const [open, setOpen] = useState(Boolean(forcedKind));
  const [resolutionKind, setResolutionKind] = useState<"repair" | "replacement">(forcedKind || "replacement");
  const defaultLineId = useMemo(
    () =>
      orderItems.find((item) => item.serial_tracking_required)?.id ||
      orderItems[0]?.id ||
      "",
    [orderItems]
  );
  const [lineId, setLineId] = useState(defaultLineId);
  const [oldSerial, setOldSerial] = useState("");
  const [newSerial, setNewSerial] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [scanningPhoto, setScanningPhoto] = useState(false);
  const [detectedCodes, setDetectedCodes] = useState<string[]>([]);

  useEffect(() => {
    if (forcedKind) {
      setResolutionKind(forcedKind);
      setOpen(true);
    }
  }, [forcedKind]);

  useEffect(() => {
    if (!lineId && defaultLineId) setLineId(defaultLineId);
  }, [lineId, defaultLineId]);

  const serialOptionsForLine = useMemo(() => {
    const line = outboundSerials.find((s) => s.id === lineId);
    if (!line) return [];
    const list: string[] = [];
    for (const entry of line.assigned || []) {
      if (entry.number) list.push(entry.number);
    }
    for (const num of line.pending || []) {
      if (num && !list.includes(num)) list.push(num);
    }
    return list;
  }, [outboundSerials, lineId]);

  useEffect(() => {
    if (serialOptionsForLine.length === 1) {
      setOldSerial(serialOptionsForLine[0]);
    } else if (!serialOptionsForLine.includes(oldSerial)) {
      setOldSerial(serialOptionsForLine[0] || "");
    }
  }, [serialOptionsForLine, oldSerial]);

  async function handlePhotoScan(file: File) {
    setScanningPhoto(true);
    setFormError(null);
    setDetectedCodes([]);
    try {
      const codes = await decodeBarcodesFromFile(file);
      if (codes.length === 1) {
        setNewSerial(codes[0]);
      } else if (codes.length > 1) {
        setDetectedCodes(codes);
      } else {
        setFormError("No barcode detected in photo. Enter the replacement S/N manually.");
      }
    } finally {
      setScanningPhoto(false);
    }
  }

  async function handleComplete(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (resolutionKind === "replacement") {
      if (!lineId) {
        setFormError("Select the product being exchanged.");
        return;
      }
      if (!newSerial.trim()) {
        setFormError("Enter or scan the new replacement serial number.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "complete_non_refund",
          orderId,
          rmaId,
          resolutionKind,
          notes: notes.trim() || undefined,
          ...(resolutionKind === "replacement"
            ? {
                replacement: {
                  lineId,
                  oldSerial: oldSerial || undefined,
                  newSerial: newSerial.trim(),
                },
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not complete return case.");
      }
      setOpen(false);
      setNewSerial("");
      setNotes("");
      await onCompleted(data.message || "Return case completed.");
    } catch (err: any) {
      setFormError(err?.message || "Failed to complete return case.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) {
    return (
      <div className="pt-3 border-t border-white/5 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-300">
          Inspection passed. Issue a refund below, or close this RMA as a repair or unit exchange.
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-xs inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]"
        >
          <Wrench className="w-3.5 h-3.5 text-[#37baf2]" aria-hidden="true" />
          <span>Close Without Refund (Repair / Exchange)</span>
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleComplete}
      className={forcedKind ? "space-y-3 text-xs" : "pt-3 border-t border-white/10 space-y-3 text-xs"}
    >
      {!forcedKind && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 text-[#37baf2]" aria-hidden="true" />
              <span>Complete RMA Without Monetary Refund</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setCameraOpen(false);
                setFormError(null);
              }}
              className="min-h-[44px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 font-semibold text-xs cursor-pointer"
            >
              Cancel
            </button>
          </div>

          {/* Mode Selector: Unit Exchange vs Warranty Repair */}
          <div className="inline-flex flex-wrap rounded-xl border border-white/10 bg-black/30 p-0.5 gap-1">
            <button
              type="button"
              onClick={() => {
                setResolutionKind("replacement");
                setFormError(null);
              }}
              className={`min-h-[44px] px-3.5 rounded-lg font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] ${
                resolutionKind === "replacement"
                  ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Unit Exchange / Replacement (Record New S/N)
            </button>
            <button
              type="button"
              onClick={() => {
                setResolutionKind("repair");
                setCameraOpen(false);
                setFormError(null);
              }}
              className={`min-h-[44px] px-3.5 rounded-lg font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2] ${
                resolutionKind === "repair"
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Warranty Repair (Original Unit Returned)
            </button>
          </div>
        </>
      )}

      {resolutionKind === "replacement" && (
        <div className="rounded-xl border border-white/10 bg-black/30 p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-300 font-semibold">Replaced Product *</span>
              <select
                required
                value={lineId}
                onChange={(e) => setLineId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white focus:outline-none focus:border-[#37baf2]"
              >
                {orderItems.map((item) => (
                  <option key={item.id} value={item.id} className="bg-[#12141A]">
                    {item.name}
                    {item.variant ? ` (${item.variant})` : ""}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-300 font-semibold">Original S/N Being Replaced</span>
              <select
                value={oldSerial}
                onChange={(e) => setOldSerial(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white font-mono focus:outline-none focus:border-[#37baf2]"
              >
                {serialOptionsForLine.length === 0 ? (
                  <option value="" className="bg-[#12141A]">
                    No original S/N recorded (will add new S/N)
                  </option>
                ) : (
                  serialOptionsForLine.map((sn) => (
                    <option key={sn} value={sn} className="bg-[#12141A]">
                      {sn}
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          <div className="space-y-1.5">
            <label className="block space-y-1">
              <span className="text-slate-300 font-semibold">
                New Replacement Serial Number (S/N) *
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  required
                  maxLength={128}
                  placeholder="Scan or enter the replacement unit S/N..."
                  value={newSerial}
                  onChange={(e) => setNewSerial(e.target.value)}
                  className="flex-1 min-w-[200px] min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white font-mono placeholder:text-slate-500 focus:outline-none focus:border-[#37baf2]"
                />
                <ScanActionButtons
                  disabled={submitting}
                  scanningPhoto={scanningPhoto}
                  cameraOpen={cameraOpen}
                  onToggleCamera={() => {
                    setDetectedCodes([]);
                    setCameraOpen((prev) => !prev);
                  }}
                  onPhotoSelected={(file) => void handlePhotoScan(file)}
                />
              </div>
            </label>
            <p className="text-[11px] text-slate-400">
              Updates the order&apos;s stored serial record to the new unit and logs the old-to-new swap in the audit trail for future RMAs.
            </p>
          </div>

          {cameraOpen && (
            <LiveBarcodeCamera
              label="Replacement Unit S/N"
              onDetected={(codes) => {
                setCameraOpen(false);
                if (codes.length === 1) {
                  setNewSerial(codes[0]);
                } else if (codes.length > 1) {
                  setDetectedCodes(codes);
                }
              }}
              onClose={() => setCameraOpen(false)}
            />
          )}

          {detectedCodes.length > 0 && (
            <DetectedBarcodePicker
              codes={detectedCodes}
              onPick={(code) => {
                setNewSerial(code);
                setDetectedCodes([]);
              }}
              onDismiss={() => setDetectedCodes([])}
            />
          )}
        </div>
      )}

      <label className="block space-y-1">
        <span className="text-slate-300 font-semibold">Resolution / Bench Notes (Optional)</span>
        <input
          type="text"
          maxLength={1200}
          placeholder={
            resolutionKind === "replacement"
              ? "e.g., Swapped defective GPU with new retail unit, passed 2h FurMark stress test"
              : "e.g., Replaced faulty VRM fan and re-pasted heatsink, returned to customer"
          }
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full min-h-[44px] px-3 rounded-xl bg-black/40 border border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-[#37baf2]"
        />
      </label>

      {formError && (
        <div role="alert" className="text-xs text-red-300 font-medium">
          {formError}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={submitting}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          <span>
            {submitting
              ? "Saving..."
              : resolutionKind === "replacement"
              ? "Complete Exchange & Update S/N"
              : "Complete RMA (Warranty Repair)"}
          </span>
        </button>
      </div>
    </form>
  );
}
