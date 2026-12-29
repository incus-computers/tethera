"use client";

import { create } from "zustand";
import { ComponentItem, SERVICE_TIERS } from "../data/mockHardware";
import { BuilderSlots, emptySlots, replacementIssues } from "../builder/configuration";
import { cpuHasIntegratedGraphics } from "../builder/buildRequirements";

export type BuilderSlotKey =
  | "cpu"
  | "motherboard"
  | "ram"
  | "gpu"
  | "cooler"
  | "storage_primary"
  | "storage_secondary"
  | "storage_tertiary"
  | "case"
  | "psu"
  | "os"
  | "mouse"
  | "keyboard"
  | "headphones"
  | "mousepad"
  | "other_peripherals";

export interface ServiceTier {
  id: string;
  name: string;
  price: number;
  leadTime: string;
  features: string[];
}

interface BuilderState {
  slots: Record<BuilderSlotKey, ComponentItem | null>;
  selectedService: ServiceTier;
  originalSlots: BuilderSlots;
  originalService: ServiceTier;
  buildName: string | null;
  sourceProductId: string | null;
  loadBuild: (slots: BuilderSlots, options?: { name?: string; sourceProductId?: string; serviceId?: string }) => void;
  restoreBuild: () => void;
  selectSlotItem: (slot: BuilderSlotKey, item: ComponentItem) => void;
  removeSlotItem: (slot: BuilderSlotKey) => void;
  setServiceTier: (tier: ServiceTier) => void;
  resetBuild: () => void;
  getWattage: () => { estimated: number; recommendedPsu: number };
  getTotalPrice: () => number;
  getCompatibility: () => { isCompatible: boolean; issues: string[]; warnings: string[] };
  getBuildShareUrl: () => string;
}

export const useBuilderStore = create<BuilderState>((set, get) => ({
  slots: {
    cpu: null,
    motherboard: null,
    ram: null,
    gpu: null,
    cooler: null,
    storage_primary: null,
    storage_secondary: null,
    storage_tertiary: null,
    case: null,
    psu: null,
    os: null,
    mouse: null,
    keyboard: null,
    headphones: null,
    mousepad: null,
    other_peripherals: null,
  },
  selectedService: SERVICE_TIERS[0],
  originalSlots: emptySlots(),
  originalService: SERVICE_TIERS[0],
  buildName: null,
  sourceProductId: null,
  loadBuild: (slots, options = {}) => {
    const service = SERVICE_TIERS.find(tier => tier.id === options.serviceId) || SERVICE_TIERS[0];
    set({ slots: { ...slots }, originalSlots: { ...slots }, selectedService: service, originalService: service,
      buildName: options.name?.slice(0, 160) || null, sourceProductId: options.sourceProductId || null });
  },
  restoreBuild: () => set(state => ({ slots: { ...state.originalSlots }, selectedService: state.originalService })),

  selectSlotItem: (slot, item) =>
    set((state) => {
      const newSlots = { ...state.slots, [slot]: item };

      // Auto-reconcile: If CPU socket changed and doesn't match selected Motherboard, clear Motherboard
      if (slot === "cpu" && newSlots.motherboard) {
        if (newSlots.motherboard.specs.socket !== item.specs.socket) {
          newSlots.motherboard = null;
        }
      }

      // If Motherboard socket changed and doesn't match selected CPU, clear CPU
      if (slot === "motherboard" && newSlots.cpu) {
        if (newSlots.cpu.specs.socket !== item.specs.socket) {
          newSlots.cpu = null;
        }
      }

      // If Motherboard changed and RAM type (DDR4 vs DDR5) no longer matches, clear RAM
      if (slot === "motherboard" && newSlots.ram) {
        if (newSlots.ram.specs.ramType !== item.specs.ramType) {
          newSlots.ram = null;
        }
      }

      return { slots: newSlots };
    }),

  removeSlotItem: (slot) =>
    set((state) => ({
      slots: { ...state.slots, [slot]: null },
    })),

  setServiceTier: (tier) => set({ selectedService: tier }),

  resetBuild: () =>
    set({
      originalSlots: emptySlots(), originalService: SERVICE_TIERS[0], buildName: null, sourceProductId: null,
      slots: {
        cpu: null,
        motherboard: null,
        ram: null,
        gpu: null,
        cooler: null,
        storage_primary: null,
        storage_secondary: null,
        storage_tertiary: null,
        case: null,
        psu: null,
        os: null,
        mouse: null,
        keyboard: null,
        headphones: null,
        mousepad: null,
        other_peripherals: null,
      },
      selectedService: SERVICE_TIERS[0],
    }),

  getWattage: () => {
    const { slots } = get();
    const partsTdp = Object.values(slots).reduce(
      (sum, item) => sum + (typeof item?.specs?.tdpWatts === "number" && Number.isFinite(item.specs.tdpWatts) ? item.specs.tdpWatts : 0),
      0
    );
    const systemBaseOverhead = 100; // Motherboard, fans, RAM, NVMe
    const estimated = partsTdp + systemBaseOverhead;
    const recommendedPsu = Math.ceil(estimated * 1.3);
    return { estimated, recommendedPsu };
  },

  getTotalPrice: () => {
    const { slots, selectedService } = get();
    const partsTotal = Object.values(slots).reduce((acc, item) => {
      return acc + (item ? item.price : 0);
    }, 0);
    return partsTotal + selectedService.price;
  },

  getCompatibility: () => {
    const { slots } = get();
    const issues: string[] = [];
    const warnings: string[] = [];

    // 1. CPU & Motherboard Socket Compatibility
    if (slots.cpu && slots.motherboard) {
      const cpuSocket = slots.cpu.specs?.socket;
      const boardSocket = slots.motherboard.specs?.socket;
      if (!cpuSocket || !boardSocket || cpuSocket !== boardSocket) {
        issues.push(
          `Socket Mismatch: ${slots.cpu.brand} CPU uses ${cpuSocket || "unspecified socket"}, but motherboard is ${boardSocket || "unspecified socket"}.`
        );
      }
    }

    // 2. Motherboard & RAM Memory Standard
    if (slots.motherboard && slots.ram) {
      const boardRam = slots.motherboard.specs?.ramType;
      const ramType = slots.ram.specs?.ramType;
      if (!boardRam || !ramType || boardRam !== ramType) {
        issues.push(
          `Memory Incompatibility: Motherboard requires ${boardRam || "unspecified memory"}, but selected RAM is ${ramType || "unspecified memory"}.`
        );
      }
    }

    // 3. GPU Length vs Case Max Clearance
    if (slots.gpu && slots.case) {
      const gpuLength = slots.gpu.specs?.lengthMm;
      const maxCaseGpu = slots.case.specs?.maxGpuLengthMm;
      if (typeof gpuLength !== "number" || gpuLength <= 0 || typeof maxCaseGpu !== "number") {
        issues.push("GPU clearance cannot be verified: missing GPU length or case clearance specification.");
      } else if (gpuLength > maxCaseGpu) {
        issues.push(
          `GPU Length Conflict: Graphics card (${gpuLength}mm) exceeds case clearance (${maxCaseGpu}mm).`
        );
      }
    }

    // 4. Discrete GPU / Integrated Graphics Check for assembled builds
    if (get().selectedService.id !== "srv-self" && slots.cpu && !slots.gpu && !cpuHasIntegratedGraphics(slots.cpu.specs as Record<string, unknown> | undefined, slots.cpu.name)) {
      issues.push("Discrete GPU Required: The selected processor has no integrated graphics for an assembled system.");
    }

    // 5. Power Supply Headroom Check
    if (slots.psu) {
      const psuWattage = slots.psu.specs?.wattage;
      const { recommendedPsu } = get().getWattage();
      if (typeof psuWattage !== "number" || psuWattage < recommendedPsu) {
        issues.push(
          typeof psuWattage === "number"
            ? `Power Supply Insufficient: System requires at least ${recommendedPsu}W, but chosen PSU is ${psuWattage}W.`
            : "Power Supply specification is missing wattage capacity."
        );
      }
    }

    return {
      isCompatible: issues.length === 0 && Object.entries(slots).every(([slot, item]) => !item || replacementIssues(slot as BuilderSlotKey, item, slots).length === 0),
      issues: Array.from(new Set([...issues, ...Object.entries(slots).flatMap(([slot, item]) => item ? replacementIssues(slot as BuilderSlotKey, item, slots) : [])])),
      warnings,
    };
  },

  getBuildShareUrl: () => {
    const { slots, selectedService, buildName, sourceProductId } = get();
    const partIds = Object.entries(slots)
      .filter(([_, item]) => item !== null)
      .map(([slot, item]) => `${slot}:${item?.id}`)
      .join(",");
    const baseUrl = typeof window !== "undefined" ? window.location.origin : "https://tethera.com";
    const params = new URLSearchParams({ parts: partIds, service: selectedService.id });
    if (buildName) params.set("name", buildName);
    if (sourceProductId) params.set("source", sourceProductId);
    return `${baseUrl}/builder?${params}`;
  },
}));
