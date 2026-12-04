"use client";

import { useEffect, useRef, useState } from "react";
import { Package } from "lucide-react";
import type { Product } from "@/lib/db/types";
import { CATEGORY_SLUG_MAP } from "@/lib/data/mockHardware";
import styles from "./BannerEditor.module.css";

type DestinationType = "category" | "product" | "custom";
type ProductChoice = Pick<Product, "id" | "name" | "sku" | "images">;

const categories = [
  { href: "/components", name: "All components" },
  { href: "/prebuilts", name: "Prebuilt PCs" },
  ...Object.entries(CATEGORY_SLUG_MAP).map(([slug, category]) => ({ href: `/components/${slug}`, name: category.name })),
];

function destinationType(value: string): DestinationType {
  if (categories.some(category => category.href === value)) return "category";
  if (/^\/products\/[a-z0-9%_-]+$/i.test(value)) return "product";
  return "custom";
}

function productPath(product: ProductChoice) {
  return `/products/${encodeURIComponent(product.id)}`;
}

function ProductLabel({ product }: { product: ProductChoice }) {
  return (
    <>
      <span className={styles.productImage}>
        {product.images[0] ? <img src={product.images[0]} alt="" loading="lazy" /> : <Package size={19} aria-hidden="true" />}
      </span>
      <span className={styles.productName}>{product.name}<small>{product.sku}</small></span>
    </>
  );
}

function ProductDestination({ value, onChange }: { value: string; onChange: (href: string) => void }) {
  const [browsing, setBrowsing] = useState(!value);
  const [search, setSearch] = useState("");
  const term = search.trim();
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<{
    term: string; page: number; products: ProductChoice[]; totalPages: number; error?: boolean;
  } | null>(null);
  const [selected, setSelected] = useState<{ href: string; product: ProductChoice } | null>(null);
  const current = selected?.href === value ? selected.product : null;
  const currentResults = results?.term === term && results.page === page ? results : null;
  const changeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!value || current) return;
    const controller = new AbortController();
    fetch(`/api${value}`, { signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!controller.signal.aborted && response.ok && data.success) {
          setSelected({ href: value, product: data.product });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [value, current]);

  useEffect(() => {
    if (!browsing) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      const params = new URLSearchParams({ search: term, page: String(page), limit: "8" });
      try {
        const response = await fetch(`/api/products?${params}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error();
        if (!controller.signal.aborted) {
          setResults({ term, page, products: data.products, totalPages: data.pagination.totalPages });
        }
      } catch {
        if (!controller.signal.aborted) setResults({ term, page, products: [], totalPages: 0, error: true });
      }
    }, 180);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [browsing, term, page]);

  return (
    <div className={styles.destinationPicker}>
      {value && (
        <div className={styles.currentProduct}>
          <div className={styles.productLabel}>{current ? <ProductLabel product={current} /> : <span>{value}</span>}</div>
          <button ref={changeButton} type="button" aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>
            {browsing ? "Close picker" : "Change product"}
          </button>
        </div>
      )}
      {browsing && (
        <>
          <label>
            <span>Search products</span>
            <input type="search" autoFocus maxLength={120} placeholder="Search by name, brand or SKU" value={search}
              onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
              onChange={event => { setSearch(event.target.value); setPage(1); }} />
          </label>
          {!currentResults ? <p role="status">Loading products…</p>
            : currentResults.error ? <p role="alert">Could not load products. Try a different search.</p>
            : !currentResults.products.length ? <p role="status">No matching products.</p>
            : (
              <ul className={styles.productResults} aria-label="Matching products">
                {currentResults.products.map(product => (
                  <li key={product.id}>
                    <button className={styles.productLabel} type="button" aria-pressed={productPath(product) === value} onClick={() => {
                      const href = productPath(product);
                      setSelected({ href, product });
                      onChange(href);
                      setBrowsing(false);
                      requestAnimationFrame(() => changeButton.current?.focus());
                    }}>
                      <ProductLabel product={product} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          {currentResults && currentResults.totalPages > 1 && (
            <div className={styles.productPages}>
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <span>Page {page} of {currentResults.totalPages}</span>
              <button type="button" disabled={page >= currentResults.totalPages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function BannerDestinationPicker({ value, onChange }: { value: string; onChange: (href: string) => void }) {
  const [type, setType] = useState(() => destinationType(value));
  const previousLinks = useRef<Partial<Record<DestinationType, string>>>({});

  return (
    <div className={styles.destinationPicker}>
      <label>
        <span>Link to</span>
        <select value={type} onChange={event => {
          const next = event.target.value as DestinationType;
          previousLinks.current[type] = value;
          setType(next);
          onChange(previousLinks.current[next] ?? (next === "category" ? "/components" : ""));
        }}>
          <option value="category">Category</option>
          <option value="product">Product</option>
          <option value="custom">Custom link</option>
        </select>
      </label>
      {type === "category" && (
        <label>
          <span>Storefront category</span>
          <select value={value} onChange={event => onChange(event.target.value)}>
            {categories.map(category => <option key={category.href} value={category.href}>{category.name}</option>)}
          </select>
        </label>
      )}
      {type === "product" && <ProductDestination value={value} onChange={onChange} />}
      {type === "custom" && (
        <label>
          <span>Destination link</span>
          <input required value={value} placeholder="/builder or https://" onChange={event => onChange(event.target.value)} />
        </label>
      )}
    </div>
  );
}
