"use client";

import { useCallback } from "react";
import { catalogComponents } from "./catalogComponents";
import { useCatalogPages, type CatalogProduct } from "./useCatalogPages";

export function useComponentCatalog(slot?: string | null, category?: { slug: string; name: string }) {
  const categorySlug = category?.slug;
  const categoryName = category?.name;
  const query = new URLSearchParams();
  if (categorySlug) query.set("category", categorySlug);
  else if (slot) query.set("slot", slot);

  const toComponents = useCallback((products: CatalogProduct[]) => catalogComponents(
    categorySlug ? products.filter((product) => product.category_slug === categorySlug) : products,
    categoryName,
  ), [categorySlug, categoryName]);

  return useCatalogPages(slot === null && !categorySlug ? null : query.toString(), toComponents);
}
