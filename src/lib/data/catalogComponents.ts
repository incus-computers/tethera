import type { Product } from "@/lib/db/types";
import { normalizeHardwareSpecs } from "./hardwareSpecs";
import { CATEGORY_SLUG_MAP, getExpandedCatalogItems, type ComponentItem } from "./mockHardware";

type CatalogProduct = Product & { stockCount?: number; inStock?: boolean; category?: string | null };
const categoriesBySlot = new Map(Object.values(CATEGORY_SLUG_MAP).map(category => [category.slot, category.name]));

export function isPrebuiltProduct(product: {
  category_slug?: string | null;
  category?: string | null;
  specs?: Record<string, any> | null;
}): boolean {
  const slug = String(product.category_slug || "").trim().toLowerCase();
  const cat = String(product.category || "").trim().toLowerCase();
  return (
    slug === "pre-built-systems" ||
    cat === "pre built systems" ||
    cat === "pre-built systems" ||
    product.specs?.prebuilt === true
  );
}

export function catalogComponents(products: CatalogProduct[], categoryName?: string): ComponentItem[] {
  return getExpandedCatalogItems(products.flatMap(product => {
    if (!categoryName && isPrebuiltProduct(product)) return [];
    const category = categoryName ?? categoriesBySlot.get(product.pc_builder_slot ?? undefined) ?? product.category_slug ?? "Components";
    return [{
      id: product.id, sku: product.sku, name: product.name, brand: product.brand, category,
      slot: product.pc_builder_slot ?? "", price: product.retail_price, sale_price: product.sale_price,
      image: product.images[0] ?? "", images: product.images, description: product.description ?? undefined,
      stockCount: product.stockCount ?? 0, inStock: product.inStock ?? false, variations: product.variations,
      specs: normalizeHardwareSpecs(product.specs || {}),
    }];
  }));
}
