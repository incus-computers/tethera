"use client";

import { useEffect, useRef, useState } from "react";
import type { Category } from "@/lib/db/types";

export function useProductCategories(enabled = true) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const pendingChanges = useRef<Map<string, Category | null> | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const changes = new Map<string, Category | null>();
    pendingChanges.current = changes;
    setLoading(true);
    setFailed(false);
    void (async () => {
      try {
        const response = await fetch("/api/categories", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error("Categories unavailable.");
        if (controller.signal.aborted) return;
        const bySlug = new Map<string, Category>(data.categories.map((category: Category) => [category.slug, category]));
        changes.forEach((category, slug) => {
          if (category) bySlug.set(slug, category);
          else bySlug.delete(slug);
        });
        setCategories(Array.from(bySlug.values()));
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) {
          pendingChanges.current = null;
          setLoading(false);
        }
      }
    })();
    return () => {
      controller.abort();
      pendingChanges.current = null;
    };
  }, [enabled]);

  function addCategory(category: Category) {
    pendingChanges.current?.set(category.slug, category);
    setCategories(previous => [...previous.filter(entry => entry.slug !== category.slug), category]);
  }

  function removeCategory(slug: string) {
    pendingChanges.current?.set(slug, null);
    setCategories(previous => previous.filter(entry => entry.slug !== slug));
  }

  return { categories, addCategory, removeCategory, loading, failed };
}
