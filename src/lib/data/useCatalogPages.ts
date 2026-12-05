"use client";

import { useEffect, useRef, useState } from "react";
import type { Product } from "@/lib/db/types";

export type CatalogProduct = Product & { stockCount?: number; inStock?: boolean };

type CatalogState<T> = {
  query: string;
  items: T[];
  nextPage: number | null;
  error: boolean;
};

export function useCatalogPages<T extends { id: string }>(
  query: string | null,
  mapProducts: (products: CatalogProduct[]) => T[],
) {
  const [state, setState] = useState<CatalogState<T> | null>(null);
  const lastResult = useRef<CatalogState<T> | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (query === null) return;
    const controller = new AbortController();
    const previous = lastResult.current;
    const failed = previous?.query === query && previous.error ? previous : null;
    let page = failed?.nextPage ?? 1;
    const knownItems = new Map<string, T>(failed?.items.map((item) => [item.id, item]));
    const publish = (nextPage: number | null, error = false) => {
      const result = { query, items: Array.from(knownItems.values()), nextPage, error };
      lastResult.current = result;
      setState(result);
    };

    if (failed) publish(page);
    void (async () => {
      try {
        const params = new URLSearchParams(query);
        params.set("limit", "100");
        for (;;) {
          params.set("page", String(page));
          const response = await fetch(`/api/products?${params}`, { signal: controller.signal, cache: "no-store" });
          const result = await response.json();
          const totalPages = result?.pagination?.totalPages;
          if (!response.ok || !result?.success || !Array.isArray(result.products) ||
              !Number.isSafeInteger(totalPages) || totalPages < 1) throw new Error("Catalogue unavailable.");
          if (controller.signal.aborted) return;

          for (const item of mapProducts(result.products)) knownItems.set(item.id, item);
          const next = page < totalPages ? page + 1 : null;
          publish(next);
          if (next === null) return;
          page = next;
        }
      } catch {
        if (!controller.signal.aborted) publish(page, true);
      }
    })();
    return () => controller.abort();
  }, [query, mapProducts, attempt]);

  const current = state?.query === query ? state : null;
  return {
    items: current?.items ?? [],
    loading: query !== null && (!current || (current.nextPage === 1 && !current.error)),
    loadingMore: Boolean(current?.nextPage && current.nextPage > 1 && !current.error),
    error: current?.error ?? false,
    retry: () => setAttempt((value) => value + 1),
  };
}
