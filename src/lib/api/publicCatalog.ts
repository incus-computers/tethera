import { PREBUILT_COMPONENTS } from "@/lib/data/prebuiltComponents";
import { prebuiltFromProduct } from "@/lib/data/prebuiltCatalog";
import type { Product, ProductVariation } from "@/lib/db/types";
import { prebuiltModelName } from "@/lib/data/prebuiltNames";
import { BUILDER_SLOTS } from "@/lib/builder/configuration";
import { scalarFields, stringList } from "./publicFields";

const specificationFields = [
  "socket", "chipset", "cores", "threads", "baseClock", "base_clock", "boostClock", "boost_clock",
  "ramType", "ram_type", "memoryType", "memory_type", "formFactor", "form_factor",
  "tdpWatts", "tdp_watts", "lengthMm", "length_mm", "maxGpuLengthMm", "max_gpu_length_mm",
  "radiatorSizeMm", "radiator_size_mm", "wattage", "capacity", "speed", "gpuManufacturer", "gpu_manufacturer",
  "coolingType", "cooling_type", "storageType", "storage_type", "efficiencyRating", "efficiency_rating", "connectivity",
  "memory", "vram", "interface", "resolution", "refreshRate", "refresh_rate", "size", "color", "colour",
  "widthMm", "width_mm", "heightMm", "height_mm", "weight", "prebuilt", "systemType", "system_type",
  "switchType", "switch_type", "cpuPackaging", "cpu_packaging",
  "Processor (CPU)", "Graphics (GPU)", "Motherboard", "Memory (RAM)", "Primary SSD", "Liquid Cooler",
  "Cooling", "Case", "Power Supply", "Operating System", "Burn-in Testing",
] as const;
const normalizeLabel = (label: string) => label.toLowerCase().replace(/[\s_-]/g, "");
const specificationLabels = new Set([...specificationFields, ...PREBUILT_COMPONENTS.map(([, label]) => label)].map(normalizeLabel));

const variantAttributes = new Set([
  "capacity", "colour", "color", "configuration", "size", "speed", "frequency", "memorytype",
  "ramtype", "storage", "storagetype", "memory", "finish", "model", "layout", "switch", "sku",
  "kit", "wattage", "interface", "edition", "version", "formfactor", "connectivity", "packaging",
]);

export function publicBuilderParts(value: unknown): Record<string, string> {
  const parts = scalarFields(value, BUILDER_SLOTS);
  return Object.fromEntries(Object.entries(parts).filter((entry): entry is [string, string] =>
    typeof entry[1] === "string" && entry[1].length > 0));
}

function publicVariations(productId: string, rows: ProductVariation[]): ProductVariation[] {
  const variations = rows.filter(v => v && v.isActive !== false && typeof v.id === "string" && typeof v.name === "string").map((v): ProductVariation => {
    const attributes = Object.fromEntries(Object.entries(v.attributes || {}).filter(([key, value]) =>
      variantAttributes.has(normalizeLabel(key)) && typeof value === "string"));
    return {
      id: v.id, productId, name: v.name, attributes,
      sku: typeof v.sku === "string" ? v.sku : undefined,
      price: typeof v.price === "number" ? v.price : 0,
      stockCount: typeof v.stockCount === "number" ? v.stockCount : 0,
      originalPrice: typeof v.originalPrice === "number" ? v.originalPrice : undefined,
      salePrice: typeof v.salePrice === "number" ? v.salePrice : undefined,
      image: typeof v.image === "string" ? v.image : undefined,
      revision: typeof v.revision === "string" ? v.revision : undefined,
    };
  });
  const signatures = variations.map(v => JSON.stringify(Object.entries(v.attributes).sort()));
  // Preserve a selectable option for variants whose original distinguishing attribute is staff-only.
  return variations.map((v, index) => Object.keys(v.attributes).length && signatures.indexOf(signatures[index]) === signatures.lastIndexOf(signatures[index])
    ? v
    : { ...v, attributes: { ...v.attributes, Configuration: variations.some((other, i) => i !== index && other.name === v.name)
      ? `${v.name} (${v.sku || v.id})` : v.name } });
}

/** Public catalog shape for list, detail and wishlist. The repository retains operational data. */
export function publicCatalogProduct(product: Product & { stockCount?: number; inStock?: boolean }) {
  const legacy = product.specs?.variations;
  const variations = publicVariations(product.id, Array.isArray(product.variations) ? product.variations : Array.isArray(legacy) ? legacy : []);
  const builderParts = publicBuilderParts(product.specs?.builderParts);
  const specKeys = Object.keys(product.specs || {}).filter(
    key => specificationLabels.has(normalizeLabel(key)) || key.startsWith("custom_")
  );
  const customSpecs = product.specs?.customSpecs && typeof product.specs.customSpecs === "object" && !Array.isArray(product.specs.customSpecs)
    ? Object.fromEntries(
        Object.entries(product.specs.customSpecs as Record<string, unknown>).filter(
          ([k, v]) => k.length > 0 && k.length <= 120 && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
        )
      )
    : undefined;
  const specs = {
    ...scalarFields(product.specs, specKeys),
    ...(customSpecs && Object.keys(customSpecs).length ? { customSpecs } : {}),
    ...(Array.isArray(product.specs?.highlights) ? { highlights: stringList(product.specs.highlights) } : {}),
    ...(Object.keys(builderParts).length ? { builderParts } : {}),
    ...(Array.isArray(legacy) ? { variations } : {}),
  };
  return {
    ...(product.category_slug === "pre-built-systems" ? prebuiltFromProduct(product) : {}),
    id: product.id, sku: product.sku, name: product.pc_builder_slot ? product.name : prebuiltModelName(product.name),
    slug: product.slug, brand: product.brand, description: product.description,
    category_id: product.category_id, category_slug: product.category_slug,
    retail_price: product.retail_price, sale_price: product.sale_price, images: stringList(product.images),
    specs, warranty_months: product.warranty_months, is_active: product.is_active, pc_builder_slot: product.pc_builder_slot,
    created_at: product.created_at, variations, stockCount: product.stockCount, inStock: product.inStock,
  };
}
