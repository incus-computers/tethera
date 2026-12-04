"use client";

import { useEffect, useState } from "react";
import { prebuiltFromProduct } from "./prebuiltCatalog";
import type { PrebuiltSystem } from "./mockHardware";

export function usePrebuiltCatalog() {
  const [items, setItems] = useState<PrebuiltSystem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const items: PrebuiltSystem[] = [];
        let pages = 1;
        for (let page = 1; page <= pages; page++) {
          const response = await fetch(
            `/api/products?category=pre-built-systems&limit=100&page=${page}`,
            { signal: controller.signal, cache: "no-store" },
          );
          const result = await response.json();
          if (!response.ok || !result.success)
            throw new Error("Could not load prebuilt PCs.");
          items.push(...result.products.map(prebuiltFromProduct));
          pages = result.pagination.totalPages;
        }
        if (!controller.signal.aborted) setItems(items);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, []);
  return { items, loading, error };
}
