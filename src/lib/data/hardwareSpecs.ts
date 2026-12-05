type SpecField = {
  key: string;
  label: string;
  choices?: readonly string[];
  unit?: string;
  aliases?: readonly string[];
};

export const RAM_TYPES = ["DDR3", "DDR4", "DDR5"] as const;
export const CPU_PACKAGING_ATTRIBUTE = "Packaging";
export const BOXED_WITH_COOLER = "Boxed (cooler included)";
export const CPU_PACKAGING_OPTIONS = ["Tray", BOXED_WITH_COOLER] as const;
const FORM_FACTORS = ["Mini-ITX", "Micro-ATX", "ATX", "E-ATX"] as const;
export interface HardwareSpecs {
  cpuPackaging?: typeof CPU_PACKAGING_OPTIONS[number];
  socket?: string;
  ramType?: typeof RAM_TYPES[number];
  formFactor?: string;
  tdpWatts?: number;
  lengthMm?: number;
  maxGpuLengthMm?: number;
  radiatorSizeMm?: number;
  wattage?: number;
  capacity?: string;
  speed?: string;
  gpuManufacturer?: string;
  coolingType?: string;
  memoryType?: string;
  storageType?: string;
  efficiencyRating?: string;
  connectivity?: string;
  switchType?: string;
}
const fields = {
  socket: { key: "socket", label: "CPU socket" },
  cpuPackaging: { key: "cpuPackaging", label: "CPU packaging", choices: CPU_PACKAGING_OPTIONS, aliases: ["cpu_packaging"] },
  memory: { key: "ramType", label: "RAM generation", choices: RAM_TYPES, aliases: ["ram_type"] },
  form: { key: "formFactor", label: "Form factor", choices: FORM_FACTORS, aliases: ["form_factor"] },
  power: { key: "tdpWatts", label: "Power draw", unit: "W", aliases: ["tdp_watts"] },
  gpuLength: { key: "lengthMm", label: "Card length", unit: "mm", aliases: ["length_mm"] },
  clearance: { key: "maxGpuLengthMm", label: "Maximum GPU length", unit: "mm", aliases: ["max_gpu_length_mm"] },
  radiator: { key: "radiatorSizeMm", label: "Radiator size", unit: "mm", aliases: ["radiator_size_mm"] },
  wattage: { key: "wattage", label: "Power supply output", unit: "W" },
  memoryType: { key: "memoryType", label: "Memory format", choices: ["Desktop Memory", "Laptop Memory"], aliases: ["memory_type"] },
  cooling: { key: "coolingType", label: "Cooling type", choices: ["Water Cooling", "Air Cooling", "Cooling Fans"], aliases: ["cooling_type"] },
  gpu: { key: "gpuManufacturer", label: "GPU manufacturer", choices: ["AMD", "NVIDIA", "Intel", "Other"], aliases: ["gpu_manufacturer"] },
  storage: { key: "storageType", label: "Storage type", choices: ["SSD", "HDD"], aliases: ["storage_type"] },
  efficiency: { key: "efficiencyRating", label: "Efficiency rating", aliases: ["efficiency_rating"] },
  capacity: { key: "capacity", label: "Capacity" },
  speed: { key: "speed", label: "Speed" },
  connectivity: { key: "connectivity", label: "Connectivity" },
  switchType: { key: "switchType", label: "Switch type", aliases: ["switch_type"] },
} satisfies Record<string, SpecField>;
export const HARDWARE_SPEC_FIELDS: readonly SpecField[] = Object.values(fields);

const templates: Record<string, readonly SpecField[]> = {
  cpu: [fields.socket, fields.power, fields.cpuPackaging],
  motherboard: [fields.socket, fields.memory, fields.form],
  ram: [fields.memory, fields.memoryType, fields.capacity, fields.speed],
  gpu: [fields.gpu, fields.gpuLength, fields.power],
  case: [fields.form, fields.clearance, fields.radiator],
  cooler: [fields.cooling, fields.radiator],
  psu: [fields.wattage, fields.efficiency],
  storage_primary: [fields.storage, fields.capacity, fields.speed, fields.connectivity],
  keyboard: [fields.switchType, fields.connectivity],
  mouse: [fields.connectivity],
  headphones: [fields.connectivity],
  other_peripherals: [fields.connectivity],
};
export const hardwareSpecFields = (slot?: string | null) => templates[slot || ""] ?? [];

const token = (value: string) => value.toLowerCase().replace(/[\s_-]/g, "");

export function formFactorRank(value: unknown): number {
  const normalized = hardwareSpecValue(fields.form, value);
  const index = FORM_FACTORS.findIndex(size => size === normalized);
  return index + 1;
}

export function hardwareSpecValue(field: SpecField, value: unknown): string | number | undefined {
  if (field.unit) {
    const number = typeof value === "number" ? value :
      typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
    return Number.isSafeInteger(number) && number >= 0 && number <= 10000 ? number : undefined;
  }
  if (typeof value !== "string" || !value.trim() || value.trim().length > 120) return undefined;
  const trimmed = value.trim();
  if (field.key === "socket") {
    const normalized = trimmed.replace(/\s+/g, "").toUpperCase();
    return /^[A-Z0-9][A-Z0-9-]{0,39}$/.test(normalized) ? normalized : undefined;
  }
  if (!field.choices) return trimmed;
  const key = token(trimmed);
  if (field.key === "cpuPackaging" && key === "boxed") return BOXED_WITH_COOLER;
  if (field.key === "formFactor") {
    if (key === "matx") return "Micro-ATX";
    if (key === "itx") return "Mini-ITX";
  }
  if (field.key === "memoryType") {
    if (key === "sodimm") return "Laptop Memory";
    if (key === "dimm" || key === "udimm") return "Desktop Memory";
  }
  return field.choices.find(choice => token(choice) === key);
}

export function includesCpuCooler(
  specs?: HardwareSpecs | Record<string, unknown>,
  variationAttributes?: Record<string, string>,
): boolean {
  const packaging = variationAttributes
    ? variationAttributes[CPU_PACKAGING_ATTRIBUTE] ?? variationAttributes.packaging
    : specs?.cpuPackaging;
  return hardwareSpecValue(fields.cpuPackaging, packaging) === BOXED_WITH_COOLER;
}

/** Normalize known fields while preserving legacy labels and unrelated catalog metadata. */
export function normalizeHardwareSpecs<T extends Record<string, unknown>>(specs: T) {
  const normalized: Record<string, unknown> = { ...specs };
  for (const field of HARDWARE_SPEC_FIELDS) {
    if (Object.hasOwn(specs, field.key) && specs[field.key] === null) {
      for (const alias of field.aliases ?? []) delete normalized[alias];
      continue;
    }
    const key = [field.key, ...(field.aliases ?? [])].find(key => hardwareSpecValue(field, specs[key]) !== undefined);
    if (key) {
      for (const alias of field.aliases ?? []) delete normalized[alias];
      normalized[field.key] = hardwareSpecValue(field, specs[key]);
    }
  }
  return normalized;
}
