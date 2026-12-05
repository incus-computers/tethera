"use client";

import { useComponentCatalog } from "@/lib/data/useComponentCatalog";
import { CatalogLoadNotice } from "@/components/products/CatalogLoadNotice";
import { PREBUILT_COMPONENTS } from "@/lib/data/prebuiltComponents";
import { includesCpuCooler } from "@/lib/data/hardwareSpecs";
import { requiredBuildSlots } from "@/lib/builder/buildRequirements";
import {
  builderCatalogSlot,
  resolveBuilderParts,
  replacementIssues,
} from "@/lib/builder/configuration";
import { formatRupiah } from "@/lib/utils/currency";
import type { ProductSpecs } from "@/lib/db/types";

export function PrebuiltComponentsEditor({
  specs,
  onChange,
}: {
  specs: ProductSpecs;
  onChange: (specs: ProductSpecs) => void;
}) {
  const { items, loading, loadingMore, error, retry } = useComponentCatalog();
  const parts: Record<string, string> = specs.builderParts ?? {};
  const { slots } = resolveBuilderParts(
    Object.entries(parts)
      .map((entry) => entry.join(":"))
      .join(","),
    items,
  );
  const bundledCooler = includesCpuCooler(slots.cpu?.specs, slots.cpu?.selectedAttributes);
  const requiredSlots = requiredBuildSlots(bundledCooler);
  const issues = Array.from(
    new Set(
      PREBUILT_COMPONENTS.flatMap(([slot]) =>
        slots[slot] ? replacementIssues(slot, slots[slot]!, slots) : [],
      ),
    ),
  );
  const total = Object.values(slots).reduce(
    (sum, part) => sum + (part ? (part.sale_price ?? part.price) : 0),
    0,
  );
  return (
    <div className="space-y-5">
      <label className="block space-y-2 text-sm text-zinc-300">
        <span>System type</span>
        <select
          value={specs.systemType ?? "gaming"}
          onChange={(event) => onChange({ systemType: event.target.value })}
          className="block min-h-[44px] w-full rounded-xl border border-white/10 bg-[#0A0B0E] px-4 text-white"
        >
          <option value="gaming">Gaming</option>
          <option value="workstation">Workstation</option>
        </select>
      </label>
      {loading && (
        <p role="status" className="text-sm text-zinc-400">
          Loading components…
        </p>
      )}
      <CatalogLoadNotice loadingMore={loadingMore} error={error} retry={retry} />
      <div className="grid gap-5 md:grid-cols-2">
        {PREBUILT_COMPONENTS.map(([slot, label]) => (
          <label key={slot} className="block space-y-2 text-sm text-zinc-300">
            <span>
              {label}
              {requiredSlots.includes(slot) ? " *" : ""}
            </span>
            <select
              aria-label={label}
              value={slots[slot]?.id ?? parts[slot] ?? ""}
              disabled={loading || (error && items.length === 0)}
              onChange={(event) => {
                const next = { ...parts };
                if (event.target.value) next[slot] = event.target.value;
                else delete next[slot];
                onChange({ builderParts: next });
              }}
              className="block min-h-[44px] w-full rounded-xl border border-white/10 bg-[#0A0B0E] px-4 text-white"
            >
              <option value="">
                {requiredSlots.includes(slot) ? "Select a component" : slot === "cooler" && bundledCooler ? "Use included CPU cooler" : "None"}
              </option>
              {parts[slot] && !slots[slot] && (
                <option value={parts[slot]}>
                  {loading || loadingMore ? "Loading selected component…" :
                    error ? `Component not loaded (${parts[slot]})` : `Unavailable component (${parts[slot]})`}
                </option>
              )}
              {items
                .filter((item) => item.slot === builderCatalogSlot(slot))
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} — {formatRupiah(item.sale_price ?? item.price)}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </div>
      <p className="text-sm text-zinc-400">
        * Required component. Component total {formatRupiah(total)}. Set the PC
        listing price in Pricing &amp; Stock.
      </p>
      {issues.length > 0 && (
        <ul
          role="alert"
          className="list-disc space-y-1 pl-5 text-sm text-rose-300"
        >
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
