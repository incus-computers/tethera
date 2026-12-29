import { BUILDER_SLOTS } from "@/lib/builder/configuration";
import type { Product } from "@/lib/db/types";
import type { PrebuiltSystem } from "./mockHardware";
import { prebuiltModelName } from "./prebuiltNames";

export function prebuiltFromProduct(
  product: Product & { stockCount?: number; inStock?: boolean },
): PrebuiltSystem {
  const spec = (key: string, fallback = "") =>
    typeof product.specs?.[key] === "string"
      ? (product.specs[key] as string)
      : fallback;
  const highlights = Array.isArray(product.specs?.highlights)
    ? (product.specs.highlights as unknown[]).filter((h): h is string => typeof h === "string")
    : [];
  return {
    id: product.id,
    name: prebuiltModelName(product.name),
    sku: product.sku,
    brand: product.brand,
    category: "Pre Built Systems",
    price: product.retail_price,
    sale_price: product.sale_price ?? undefined,
    cpu: spec("Processor (CPU)"),
    gpu: spec("Graphics (GPU)"),
    motherboard: spec("Motherboard"),
    ram: spec("Memory (RAM)"),
    storage: spec("Primary SSD"),
    cooling: spec("Cooling"),
    chassis: spec("Case"),
    psu: spec("Power Supply"),
    os: spec("Operating System"),
    image: product.images[0] ?? "",
    images: product.images,
    description: product.description ?? "",
    highlights,
    specs: Object.fromEntries(
      Object.entries(product.specs ?? {}).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ),
    builderParts: Object.fromEntries(
      Object.entries(
        product.specs?.builderParts ?? {},
      ).filter(
        ([slot, id]) =>
          BUILDER_SLOTS.includes(slot as (typeof BUILDER_SLOTS)[number]) &&
          typeof id === "string" &&
          id.length > 0,
      ),
    ) as Record<string, string>,
    systemType: product.specs?.systemType ?? "gaming",
    stockCount: product.stockCount ?? 0,
    inStock: product.inStock ?? false,
    status: product.inStock ? "In stock" : "Built to order",
  };
}
