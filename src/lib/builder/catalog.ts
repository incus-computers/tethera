import "server-only";
import { db, type Product } from "@/lib/db";
import { publicCatalogProduct } from "@/lib/api/publicCatalog";
import { FLAGSHIP_STORE_ID } from "@/lib/db/repositories/stores.repository";
import { catalogComponents } from "@/lib/data/catalogComponents";
import { effectiveComponent } from "./configuration";

export async function readBuilderCatalog() {
  const first = await db.products.getFacetedCatalog({ limit: 100 });
  const products = [...first.products];
  for (let page = 2; page <= first.pagination.totalPages; page++) {
    const result = await db.products.getFacetedCatalog({ page, limit: 100 });
    products.push(...result.products);
  }
  return catalogComponents(products.map(publicCatalogProduct)).map(effectiveComponent);
}

export async function readBuilderSelections(ids: string[]) {
  const productIds = Array.from(new Set(ids.map(id => id.split("-var-")[0])));
  const products = (await Promise.all(productIds.map(async id => {
    const product = await db.products.findById(id);
    if (!product?.is_active) return null;
    const stock = await db.inventory.getByProductAndStore(product.id, FLAGSHIP_STORE_ID);
    const stockCount = Math.max(0, (stock?.stock_on_hand ?? 0) - (stock?.stock_reserved ?? 0));
    return { ...product, stockCount, inStock: stockCount > 0 };
  }))).filter((product): product is Product & { stockCount: number; inStock: boolean } => product !== null);
  const available = await db.products.withVariantAvailability(products);
  return catalogComponents(available.map(publicCatalogProduct)).map(effectiveComponent);
}
