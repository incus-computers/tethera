"use client";

import { prebuiltFromProduct } from "./prebuiltCatalog";
import { useCatalogPages, type CatalogProduct } from "./useCatalogPages";

const toPrebuilts = (products: CatalogProduct[]) => products.map(prebuiltFromProduct);

export function usePrebuiltCatalog() {
  return useCatalogPages("category=pre-built-systems", toPrebuilts);
}
