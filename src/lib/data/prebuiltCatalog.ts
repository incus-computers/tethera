import { BUILDER_SLOTS } from "@/lib/builder/configuration";
import type { Product } from "@/lib/db/types";
import { PREBUILT_SYSTEMS, type PrebuiltSystem } from "./mockHardware";
import { prebuiltModelName } from "./prebuiltNames";

export function prebuiltFromProduct(
  product: Product & { stockCount?: number; inStock?: boolean },
): PrebuiltSystem {
  const legacy = PREBUILT_SYSTEMS.find((system) => system.id === product.id);
  const spec = (key: string, fallback = "") =>
    typeof product.specs?.[key] === "string"
      ? (product.specs[key] as string)
      : fallback;
  return {
    id: product.id,
    name: prebuiltModelName(product.name),
    sku: product.sku,
    brand: product.brand,
    category: "Pre Built Systems",
    price: product.retail_price,
    sale_price: product.sale_price ?? undefined,
    cpu: spec("Processor (CPU)", legacy?.cpu),
    gpu: spec("Graphics (GPU)", legacy?.gpu),
    motherboard: spec("Motherboard", legacy?.motherboard),
    ram: spec("Memory (RAM)", legacy?.ram),
    storage: spec("Primary SSD", legacy?.storage),
    cooling: spec("Cooling", legacy?.cooling),
    chassis: spec("Case", legacy?.chassis),
    psu: spec("Power Supply", legacy?.psu),
    os: spec("Operating System", legacy?.os),
    image: product.images[0] ?? "",
    images: product.images,
    description: product.description ?? legacy?.description ?? "",
    highlights: legacy?.highlights ?? [],
    specs: Object.fromEntries(
      Object.entries(product.specs ?? {}).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ),
    builderParts: Object.fromEntries(
      Object.entries(
        product.specs?.builderParts ?? legacy?.builderParts ?? {},
      ).filter(
        ([slot, id]) =>
          BUILDER_SLOTS.includes(slot as (typeof BUILDER_SLOTS)[number]) &&
          typeof id === "string" &&
          id.length > 0,
      ),
    ) as Record<string, string>,
    systemType: product.specs?.systemType ?? legacy?.systemType ?? "gaming",
    stockCount: product.stockCount ?? 0,
    inStock: product.inStock ?? false,
    status: product.inStock ? "In stock" : "Built to order",
  };
}
