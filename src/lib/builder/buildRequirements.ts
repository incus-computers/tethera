import type { BuilderSlotKey } from "../store/useBuilderStore";

const coreSlots: readonly BuilderSlotKey[] = ["cpu", "motherboard", "ram", "storage_primary", "case", "psu"];
const slotsWithCooler: readonly BuilderSlotKey[] = [...coreSlots, "cooler"];

export function requiredBuildSlots(cpuIncludesCooler: boolean): readonly BuilderSlotKey[] {
  return cpuIncludesCooler ? coreSlots : slotsWithCooler;
}
