import type { BuilderSlotKey } from "../store/useBuilderStore";
import type { CartCustomPC } from "../store/useCartStore";
import { type BuilderSlots } from "./configuration";

const partLabels: Record<BuilderSlotKey, string> = {
  cpu: "CPU",
  motherboard: "Motherboard",
  ram: "Memory",
  gpu: "GPU",
  storage_primary: "Primary storage",
  case: "Case",
  psu: "Power supply",
  storage_secondary: "Secondary storage",
  storage_tertiary: "Tertiary storage",
  cooler: "CPU cooler",
  os: "Operating system",
  other_peripherals: "Accessories",
  mouse: "Mouse",
  keyboard: "Keyboard",
  headphones: "Headphones",
  mousepad: "Mousepad",
};
const orderedSlots = Object.keys(partLabels) as BuilderSlotKey[];

export function prebuiltCartBaseline(_productId: string): BuilderSlots | null {
  return null;
}

export function customizedCartSlots(parts: CartCustomPC["parts"], baseline: BuilderSlots): BuilderSlotKey[] {
  return orderedSlots.filter(slot => parts[slot]?.id !== baseline[slot]?.id);
}

export function cartPartSummary(pc: CartCustomPC) {
  const customized = pc.customizedSlots;

  const slots = pc.isPrebuilt ? ["cpu", "gpu", "ram"] as const : orderedSlots;
  const rows = slots.flatMap(slot => {
    const name = pc.parts[slot]?.name;
    if (customized ? !customized.includes(slot) : !name) return [];
    return [{ slot, label: partLabels[slot], name: name || "Removed" }];
  });
  return { rows, customized: !pc.isPrebuilt && customized !== undefined };
}
