"use client";

import { useEffect, useState } from "react";
import { catalogComponents } from "./catalogComponents";
import type { ComponentItem } from "./mockHardware";

export function useComponentCatalog(slot?: string | null, category?: { slug: string; name: string }) {
  const categorySlug = category?.slug;
  const categoryName = category?.name;
  const [state, setState] = useState<{ slot?: string | null; categorySlug?: string; items: ComponentItem[]; error?: boolean } | null>(null);
  useEffect(() => {
    if (slot === null && !categorySlug) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ limit: "100" });
    if (categorySlug) query.set("category", categorySlug);
    else if (slot) query.set("slot", slot);
    void (async () => {
      try {
        const items: ComponentItem[] = [];
        let totalPages = 1;
        for (let page = 1; page <= totalPages; page++) {
          query.set("page", String(page));
          const response = await fetch(`/api/products?${query}`, { signal: controller.signal, cache: "no-store" });
          const data = await response.json();
          if (!response.ok || !data.success) throw new Error("Catalog unavailable.");
          const products = categorySlug ? data.products.filter((product: { category_slug: string }) => product.category_slug === categorySlug) : data.products;
          items.push(...catalogComponents(products, categoryName));
          totalPages = data.pagination.totalPages;
        }
        if (!controller.signal.aborted) setState({ slot, categorySlug, items });
      } catch {
        if (!controller.signal.aborted) setState({ slot, categorySlug, items: [], error: true });
      }
    })();
    return () => controller.abort();
  }, [slot, categorySlug, categoryName]);

  const current = state && state.slot === slot && state.categorySlug === categorySlug ? state : null;
  return { items: current?.items ?? [], loading: !current, error: current?.error ?? false };
}
