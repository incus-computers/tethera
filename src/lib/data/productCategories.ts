import type { Category } from "@/lib/db/types";

export const CUSTOM_CATEGORY_SORT_ORDER = 100;

export function isCustomProductCategory(category: Category) {
  return category.sort_order === CUSTOM_CATEGORY_SORT_ORDER && category.id === `cat-${category.slug}` && category.pc_builder_slot == null;
}

export function categorySlugFromName(name: string) {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
