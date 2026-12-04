export const HARDWARE_CATEGORIES = [
  { slug: "pre-built-systems", name: "Prebuilt PCs", slot: null },
  { slug: "cpu", name: "Processors (CPUs)", slot: "cpu" },
  { slug: "gpu", name: "Graphics Cards (GPUs)", slot: "gpu" },
  { slug: "motherboards", name: "Motherboards", slot: "motherboard" },
  { slug: "cooling", name: "Cooling & Fans", slot: "cooler" },
  { slug: "ram", name: "Memory (RAM)", slot: "ram" },
  { slug: "storage", name: "Solid State Storage (SSD)", slot: "storage_primary" },
  { slug: "cases", name: "PC Cases / Chassis", slot: "case" },
  { slug: "power-supplies", name: "Power Supplies (PSU)", slot: "psu" },
  { slug: "keyboard", name: "Keyboards", slot: "keyboard" },
  { slug: "mouse", name: "Mice", slot: "mouse" },
  { slug: "headphones", name: "Headphones", slot: "headphones" },
  { slug: "mousepad", name: "Mousepads", slot: "mousepad" },
  { slug: "software", name: "Software", slot: "os" },
  { slug: "other-peripherals", name: "Accessories", slot: "other_peripherals" },
] as const;

const legacyCategorySlugs: Record<string, readonly string[]> = {
  cpu: ["processor", "processors", "processors-cpus", "cpus"],
  gpu: ["graphics-card", "graphics-cards", "graphics-cards-gpus", "gpus", "vga"],
  motherboards: ["motherboard", "mobo"],
  cooling: ["coolers", "cooling-fans", "cooling-solutions", "fans"],
  ram: ["memory", "memory-ram"],
  storage: ["ssd", "ssds", "hdd", "hard-drive", "solid-state-storage-ssd", "storage-ssds"],
  cases: ["case", "chassis", "pc-cases-chassis"],
  "power-supplies": ["psu", "power-supply", "power-supplies-psu"],
  keyboard: ["keyboards"],
  mouse: ["mice"],
  mousepad: ["mousepads"],
  software: ["operating-systems", "os"],
  "pre-built-systems": ["prebuilt-systems", "prebuilt-pcs"],
};

const canonicalCategoryByAlias = new Map(Object.entries(legacyCategorySlugs)
  .flatMap(([slug, aliases]) => aliases.map(alias => [alias, slug] as const)));

export function adminProductCategoryAliases(slug: string) {
  return Object.hasOwn(legacyCategorySlugs, slug) ? legacyCategorySlugs[slug] : [];
}

export function adminProductCategoryKey(slug: string, savedSlugs: ReadonlySet<string>) {
  const key = slug.trim().toLowerCase() || "components";
  return savedSlugs.has(key) ? key : canonicalCategoryByAlias.get(key) ?? key;
}
