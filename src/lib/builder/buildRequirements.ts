import type { BuilderSlotKey } from "../store/useBuilderStore";

const coreSlots: readonly BuilderSlotKey[] = ["cpu", "motherboard", "ram", "storage_primary", "case", "psu"];
const slotsWithCooler: readonly BuilderSlotKey[] = [...coreSlots, "cooler"];

export function requiredBuildSlots(cpuIncludesCooler: boolean): readonly BuilderSlotKey[] {
  return cpuIncludesCooler ? coreSlots : slotsWithCooler;
}

export function cpuHasIntegratedGraphics(
  cpuSpecs?: Record<string, unknown> | null,
  cpuName?: string | null
): boolean {
  const raw = cpuSpecs?.integratedGraphics ?? cpuSpecs?.igpu;
  if (raw === false) return false;
  if (raw === true) return true;
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase();
    if (["false", "no", "none", "n/a", "0"].includes(normalized)) return false;
    if (normalized.length > 0) return true;
  }
  if (cpuName && /\b(?:i[3579]-\d{4,5}|ultra\s+\d\s+\d{3}|core\s+\d+\s+\d{3})[kK]?[sS]?F\b/i.test(cpuName)) {
    return false;
  }
  return true;
}
