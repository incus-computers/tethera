"use client";

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type PointerEvent,
} from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowUpRight,
  ChevronRight,
  Check,
  Minus,
  Download,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import styles from "./ProductSelectionCheckbox.module.css";
import { FluxBulkCsvModal } from "./FluxBulkCsvModal";
import { CreateProductCategoryDialog } from "./CreateProductCategoryDialog";
import { DeleteProductCategoryDialog } from "./DeleteProductCategoryDialog";
import type { usePagedCollection } from "@/components/ui/CollectionPager";
import { adminProductCategoryKey, HARDWARE_CATEGORIES } from "@/lib/data/adminHardwareCategories";
import { isCustomProductCategory } from "@/lib/data/productCategories";
import { PRODUCT_TEXT_SORTS } from "@/lib/admin/productSort";
import { useProductCategories } from "@/lib/data/useProductCategories";
import type { Pagination } from "@/lib/db/pagination";
import type { Category, Product, ProductVariation } from "@/lib/db/types";
import { formatRupiah } from "@/lib/utils/currency";

function SelectionCheckbox({
  indeterminate = false,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { indeterminate?: boolean }) {
  return (
    <label
      className={styles.control}
      onClick={(event) => event.stopPropagation()}
    >
      <input
        {...props}
        type="checkbox"
        className={styles.input}
        ref={(input) => {
          if (input) input.indeterminate = indeterminate;
        }}
      />
      <Check aria-hidden="true" className={styles.check} strokeWidth={3} />
      <Minus aria-hidden="true" className={styles.mixed} strokeWidth={3} />
    </label>
  );
}

type CatalogProduct = Product & {
  stock_on_hand?: number;
  stock_reserved?: number;
  stock_available?: number;
  stockCount?: number;
  stock?: number;
};

type FluxProductsTabProps = {
  products: CatalogProduct[];
  collection: Pick<
    ReturnType<typeof usePagedCollection>,
    "query" | "setQuery" | "meta" | "stats" | "loading" | "error" | "reload"
  >;
  canEdit?: boolean;
  onOpenNewProductModal: () => void;
  onDeleteProduct: (productId: string) => void;
};

const columns = [
  { title: "Product", width: 600, min: 235 },
  { title: "Category", width: 150, min: 120 },
  { title: "Price", width: 125, min: 125 },
  { title: "On Hand", width: 85, min: 80 },
  { title: "Reserved", width: 85, min: 80 },
  { title: "Stock Status", width: 110, min: 110 },
] as const;
const control =
  "min-h-[44px] rounded-md border border-white/15 bg-[#12141A] px-3 text-sm text-zinc-200";
const cell = "px-3 py-3";
const numberCell = `${cell} whitespace-nowrap text-left tabular-nums`;

function ProductPageControls({ meta, loading, position, onPage }: {
  meta: Pagination;
  loading: boolean;
  position: "top" | "bottom";
  onPage: (page: number) => void;
}) {
  if (meta.totalPages <= 1) return null;
  return (
    <nav aria-label={`Product pages at ${position}`} className="flex flex-wrap items-center justify-end gap-3 text-sm text-zinc-400">
      <span role={position === "top" ? "status" : undefined}>Page {meta.page} of {meta.totalPages}</span>
      <button type="button" className={`${control} disabled:opacity-40`}
        disabled={loading || meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
        Previous
      </button>
      <button type="button" className={`${control} disabled:opacity-40`}
        disabled={loading || meta.page >= Math.min(10000, meta.totalPages)} onClick={() => onPage(meta.page + 1)}>
        Next
      </button>
    </nav>
  );
}

export function getProductPrimaryImage(prod: any): string {
  if (
    Array.isArray(prod.images) &&
    prod.images.length > 0 &&
    typeof prod.images[0] === "string" &&
    prod.images[0].trim()
  ) {
    return prod.images[0];
  }
  if (typeof prod.image === "string" && prod.image.trim()) {
    return prod.image;
  }
  if (typeof prod.image_url === "string" && prod.image_url.trim()) {
    return prod.image_url;
  }
  if (typeof prod.images === "string" && prod.images.trim()) {
    return prod.images;
  }
  return "";
}

export function getProductCategoryLabel(prod: any): string {
  const raw = (
    prod.category_slug ||
    prod.category ||
    prod.pc_builder_slot ||
    prod.slot ||
    ""
  )
    .toLowerCase()
    .trim();

  if (raw.includes("cpu") || raw.includes("processor"))
    return "Processors (CPUs)";
  if (raw.includes("gpu") || raw.includes("graphic"))
    return "Graphics Cards (GPUs)";
  if (raw.includes("motherboard") || raw.includes("mobo"))
    return "Motherboards";
  if (raw.includes("cool") || raw.includes("fan")) return "Cooling & Fans";
  if (raw.includes("ram") || raw.includes("memory")) return "Memory (RAM)";
  if (
    raw.includes("storage") ||
    raw.includes("ssd") ||
    raw.includes("hdd") ||
    raw.includes("drive")
  )
    return "Solid State Storage (SSD)";
  if (raw.includes("case") || raw.includes("chassis"))
    return "PC Cases / Chassis";
  if (raw.includes("power") || raw.includes("psu") || raw.includes("supply"))
    return "Power Supplies (PSU)";

  if (raw) {
    return raw
      .replace(/[-_]/g, " ")
      .replace(/\b\w/g, (c: string) => c.toUpperCase());
  }

  return "Component";
}

function stockFor(product: CatalogProduct) {
  const active =
    product.variations?.filter(
      (variant) => variant.isActive === true && variant.stockOnHand != null,
    ) ?? [];
  if (active.length)
    return {
      onHand: active.reduce(
        (sum, variant) => sum + (variant.stockOnHand ?? 0),
        0,
      ),
      reserved: active.reduce(
        (sum, variant) => sum + (variant.stockReserved ?? 0),
        0,
      ),
      available: active.reduce((sum, variant) => sum + variant.stockCount, 0),
    };
  const onHand =
    product.stock_on_hand ?? product.stockCount ?? product.stock ?? 0;
  const reserved = product.stock_reserved ?? 0;
  return {
    onHand,
    reserved,
    available: product.stock_available ?? Math.max(0, onHand - reserved),
  };
}

function StockStatus({
  available,
  inactive,
}: {
  available?: number;
  inactive?: boolean;
}) {
  if (inactive) return <span className="text-zinc-400">Inactive</span>;
  if (available === undefined)
    return <span className="text-zinc-400">Untracked</span>;
  const status =
    available === 0
      ? { label: "Out of stock", color: "text-rose-300" }
      : available < 5
        ? { label: "Low stock", color: "text-amber-300" }
        : { label: "In stock", color: "text-[#52E394]" };
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap ${status.color}`}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
      {status.label}
    </span>
  );
}

function sellingPrice(variant: ProductVariation) {
  return variant.salePrice ?? variant.price;
}

export function FluxProductsTab({
  products,
  collection,
  canEdit = true,
  onOpenNewProductModal,
  onDeleteProduct,
}: FluxProductsTabProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState("discount");
  const [bulkPercentage, setBulkPercentage] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [bulkError, setBulkError] = useState("");
  const [bulkMessage, setBulkMessage] = useState("");
  const [search, setSearch] = useState(collection.query.search);
  const category = collection.query.category ?? "";
  const stockFilter = collection.query.stock ?? "";
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const { categories: savedCategories, addCategory, removeCategory } = useProductCategories();
  const [categoryToDelete, setCategoryToDelete] = useState<Category | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const deletableCategories = new Map(savedCategories.filter(isCustomProductCategory).map(entry => [entry.slug, entry]));
  const selectedDeletableCategory = deletableCategories.get(category);
  const [widths, setWidths] = useState<number[]>(() =>
    columns.map((column) => column.width),
  );

  function setCategory(key: string) {
    collection.setQuery(previous => ({ ...previous, category: key, page: 1 }));
  }

  function setStockFilter(key: string) {
    collection.setQuery(previous => ({ ...previous, stock: key, page: 1 }));
  }

  function changePage(page: number) {
    collection.setQuery(previous => ({ ...previous, page }));
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }

  const hardwareLabels = new Map<string, string>(HARDWARE_CATEGORIES.map(({ slug }) =>
    [slug, getProductCategoryLabel({ category_slug: slug })]));
  const categoryLabels = new Map<string, string>([["", "All products"], ...Array.from(hardwareLabels)]);
  for (const { slug, name } of savedCategories) {
    if (!categoryLabels.has(slug)) categoryLabels.set(slug, name);
  }
  const savedSlugs = new Set(savedCategories.map(entry => entry.slug));
  const categoryKey = (slug: string) => adminProductCategoryKey(slug, savedSlugs);
  const categorySlugs: string[] = collection.stats?.categorySlugs ?? [];
  for (const slug of categorySlugs) {
    const key = categoryKey(slug);
    if (!categoryLabels.has(key)) categoryLabels.set(key, key.replace(/[-_]/g, " ").replace(/\b\w/g, letter => letter.toUpperCase()));
  }
  const visible = collection.loading ? [] : products;

  const selectedProducts = visible.filter((product) =>
    selectedIds.includes(product.id),
  );
  const allSelected =
    visible.length > 0 && selectedProducts.length === visible.length;
  useEffect(() => {
    setSelectedIds([]);
    setConfirmDelete(false);
    setExpandedId(null);
  }, [category, stockFilter, collection.query.page, collection.query.search, collection.query.sort]);

  async function applyBulkAction() {
    if (bulkBusy || !selectedProducts.length) return;
    setBulkError("");
    setBulkMessage("");
    const percentage = Number(bulkPercentage);
    if (
      bulkAction === "discount" &&
      (!bulkPercentage ||
        !Number.isFinite(percentage) ||
        percentage <= 0 ||
        percentage >= 100 ||
        Math.abs(percentage * 100 - Math.round(percentage * 100)) > 1e-8)
    ) {
      setBulkError(
        "Enter a percentage greater than 0 and less than 100, with at most two decimal places.",
      );
      return;
    }
    if (bulkAction === "delete" && !confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBulkBusy(true);
    try {
      const response = await fetch("/api/admin/products/bulk/actions", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: selectedProducts.map((product) => product.id),
          action: bulkAction,
          ...(bulkAction === "discount" ? { percentage } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.success)
        throw new Error(
          result.detail ||
            result.error ||
            "Could not complete the bulk action.",
        );
      setSelectedIds([]);
      setConfirmDelete(false);
      setBulkMessage(
        bulkAction === "delete"
          ? `Deleted ${result.count} products.`
          : bulkAction === "deactivate"
            ? `Deactivated ${result.count} products from listings.`
            : `Applied ${percentage}% discount to ${result.count} products and their active variants.`,
      );
      await collection.reload();
    } catch (error) {
      setBulkError(
        error instanceof Error
          ? error.message
          : "Could not complete the bulk action.",
      );
    } finally {
      setBulkBusy(false);
    }
  }

  function resizeColumn(index: number, event: PointerEvent<HTMLSpanElement>) {
    event.preventDefault();
    const handle = event.currentTarget;
    const { clientX } = event;
    const width = handle.closest("th")?.offsetWidth ?? widths[index];
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = (move) =>
      setWidths((previous) =>
        previous.map((value, column) =>
          column === index
            ? Math.max(columns[index].min, width + move.clientX - clientX)
            : value,
        ),
      );
    handle.onlostpointercapture = () => {
      handle.onpointermove = null;
    };
  }

  function toggle(id: string) {
    setExpandedId((previous) => (previous === id ? null : id));
  }

  return (
    <section aria-label="Products and stock" className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={heading} tabIndex={-1} className="scroll-mt-24 text-2xl font-semibold tracking-tight text-white">
          Products &amp; Stock
        </h1>
        <div className="flex flex-wrap gap-2">
          <a
            href="/api/admin/products/bulk/export"
            className={`${control} inline-flex items-center gap-2`}
          >
            <Download className="h-4 w-4" /> Export CSV
          </a>
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className={`${control} inline-flex items-center gap-2`}
              >
                <Upload className="h-4 w-4" /> Bulk Import
              </button>
              <button type="button" onClick={() => setCategoryDialogOpen(true)} className={`${control} inline-flex items-center gap-2`}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Add category
              </button>
              <button
                type="button"
                onClick={onOpenNewProductModal}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-[#52E394] px-4 text-sm font-semibold text-[#0A0B0E] hover:brightness-110"
              >
                <Plus className="h-4 w-4" /> Add Product
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[150px_minmax(0,1fr)]">
        <nav
          aria-label="Product categories"
          className="hidden border-r border-white/10 pr-3 xl:block"
        >
          <p className="mb-2 flex min-h-[44px] items-center border-b-2 border-transparent px-2 text-sm font-medium text-zinc-400">
            Categories
          </p>
          {Array.from(categoryLabels, ([key, label]) => {
            const deletable = deletableCategories.get(key);
            return <div key={key} className="flex items-center gap-1">
              <button type="button" aria-pressed={category === key} onClick={() => setCategory(key)}
                className={`block min-h-9 min-w-0 flex-1 rounded-md px-2 py-1 text-left text-xs wrap-anywhere hover:bg-white/5 ${category === key ? "bg-[#1A1D24] text-[#37baf2]" : "text-zinc-300"}`}>
                {label}
              </button>
              {canEdit && deletable && <button type="button" aria-label={`Delete category ${label}`} title={`Delete category ${label}`}
                onClick={() => setCategoryToDelete(deletable)}
                className="grid size-8 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-rose-500/10 hover:text-rose-300">
                <Trash2 size={15} aria-hidden="true" />
              </button>}
            </div>;
          })}
        </nav>

        <div className="min-w-0 space-y-4">
          <div
            className="flex flex-wrap gap-4 border-b border-white/10"
            aria-label="Stock filters"
          >
            {[["", "All products"], ["low", "Low stock"], ["out", "Out of stock"]].map(([key, label]) => (
              <button
                type="button"
                key={key}
                aria-pressed={stockFilter === key}
                onClick={() => setStockFilter(key)}
                className={`min-h-[44px] border-b-2 text-sm ${stockFilter === key ? "border-[#37baf2] text-white" : "border-transparent text-zinc-400 hover:text-white"}`}
              >
                {label}
              </button>
            ))}
          </div>

          <form
              className="flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                collection.setQuery({
                  ...collection.query,
                  page: 1,
                  search: search.trim(),
                });
              }}
            >
              <label
                className={`${control} flex min-w-[220px] flex-1 items-center gap-2 sm:max-w-md`}
              >
                <Search className="h-4 w-4 text-zinc-400" />
                <input
                  aria-label="Search products"
                  placeholder="Search by product name, brand or SKU"
                  maxLength={120}
                  className="w-full bg-transparent outline-none"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <button type="submit" className={control}>
                Search
              </button>
              {collection.query.search && (
                <button
                  type="button"
                  className={control}
                  onClick={() => {
                    setSearch("");
                    collection.setQuery({
                      ...collection.query,
                      search: "",
                      page: 1,
                    });
                  }}
                >
                  Clear search
                </button>
              )}
              <select
                className={`${control} xl:hidden`}
                aria-label="Product category"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
              >
                {Array.from(categoryLabels, ([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
              {canEdit && selectedDeletableCategory && <button type="button" className={`${control} inline-flex items-center gap-2 xl:hidden`}
                onClick={() => setCategoryToDelete(selectedDeletableCategory)}>
                <Trash2 size={15} aria-hidden="true" /> Delete category
              </button>}
              <select
                className={`${control} sm:ml-auto`}
                aria-label="Sort products"
                value={collection.query.sort}
                onChange={(event) =>
                  collection.setQuery({
                    ...collection.query,
                    sort: event.target.value,
                    page: 1,
                  })
                }
              >
                <option value="date-desc">Newest first</option>
                <option value="date-asc">Oldest first</option>
                <option value="total-desc">Highest price first</option>
                <option value="total-asc">Lowest price first</option>
                {PRODUCT_TEXT_SORTS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
          </form>

          {collection.error && (
            <p role="alert" className="text-sm text-rose-300">
              {collection.error}
            </p>
          )}
          {canEdit && selectedProducts.length > 0 && (
            <div className="space-y-3 rounded-lg border border-white/10 bg-[#12141A] p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-white">
                  {selectedProducts.length} selected
                </span>
                <select
                  aria-label="Bulk action"
                  className={control}
                  value={bulkAction}
                  disabled={bulkBusy}
                  onChange={(event) => {
                    setBulkAction(event.target.value);
                    setConfirmDelete(false);
                    setBulkError("");
                  }}
                >
                  <option value="discount">Percentage discount</option>
                  <option value="deactivate">Deactivate from listings</option>
                  <option value="delete">Delete products</option>
                </select>
                {bulkAction === "discount" && (
                  <label className="inline-flex items-center gap-2 text-sm text-zinc-300">
                    <span>Discount %</span>
                    <input
                      aria-label="Discount percentage"
                      type="number"
                      min="0.01"
                      max="99.99"
                      step="0.01"
                      value={bulkPercentage}
                      disabled={bulkBusy}
                      onChange={(event) =>
                        setBulkPercentage(event.target.value)
                      }
                      className={`${control} w-24`}
                    />
                  </label>
                )}
                <button
                  type="button"
                  onClick={applyBulkAction}
                  disabled={bulkBusy}
                  className={`${control} ${confirmDelete ? "text-rose-300" : "text-[#37baf2]"} disabled:opacity-50`}
                >
                  {bulkBusy
                    ? "Applying..."
                    : confirmDelete
                      ? "Confirm deletion"
                      : "Apply"}
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  className={control}
                  onClick={() => {
                    setSelectedIds([]);
                    setConfirmDelete(false);
                  }}
                >
                  Clear selection
                </button>
              </div>
              {bulkAction === "discount" && (
                <p className="text-xs text-zinc-400">
                  Calculated from regular prices. Applies to selected products
                  and their active variants.
                </p>
              )}
              {confirmDelete && (
                <p className="text-sm text-rose-300">
                  Permanently delete {selectedProducts.length} selected
                  products? This cannot be undone.
                </p>
              )}
            </div>
          )}
          {bulkError && (
            <p role="alert" className="text-sm text-rose-300">
              {bulkError}
            </p>
          )}
          {bulkMessage && (
            <p role="status" className="text-sm text-[#52E394]">
              {bulkMessage}
            </p>
          )}
          <ProductPageControls position="top" meta={collection.meta} loading={collection.loading} onPage={changePage} />
          <div
            className="relative overflow-x-auto rounded-lg border border-white/10"
            aria-busy={collection.loading}
          >
            <table
              className="w-full table-fixed text-left text-sm text-zinc-200"
              style={{
                minWidth:
                  (canEdit ? 152 : 112) +
                  widths.reduce((sum, width) => sum + width, 0),
              }}
            >
              <colgroup>
                {canEdit && <col style={{ width: 40 }} />}
                {widths.map((width, index) => (
                  <col key={columns[index].title} style={{ width }} />
                ))}
                <col style={{ width: 112 }} />
              </colgroup>
              <thead className="bg-[#12141A] text-xs sm:text-sm font-semibold text-zinc-400">
                <tr>
                  {canEdit && (
                    <th scope="col" className="pl-1">
                      <SelectionCheckbox
                        aria-label="Select all products on this page"
                        checked={allSelected}
                        disabled={bulkBusy || !visible.length}
                        indeterminate={
                          selectedProducts.length > 0 && !allSelected
                        }
                        onChange={(event) => {
                          setSelectedIds(
                            event.target.checked
                              ? visible.map((product) => product.id)
                              : [],
                          );
                          setConfirmDelete(false);
                        }}
                      />
                    </th>
                  )}
                  {columns.map((column, index) => (
                    <th
                      key={column.title}
                      scope="col"
                      className="relative px-3 py-3 text-left"
                    >
                      {column.title}
                      <span
                        aria-hidden
                        className="absolute inset-y-0 right-0 w-2 cursor-col-resize touch-none hover:bg-[#37baf2]/20"
                        title="Drag to resize column (double-click to reset)"
                        onPointerDown={(event) => resizeColumn(index, event)}
                        onDoubleClick={() =>
                          setWidths((previous) =>
                            previous.map((value, i) =>
                              i === index ? column.width : value,
                            ),
                          )
                        }
                      />
                    </th>
                  ))}
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {visible.map((product) => {
                  const variants = product.variations ?? [];
                  const open = expandedId === product.id;
                  const href = `/admin/products/${encodeURIComponent(product.id)}`;
                  const image = getProductPrimaryImage(product);
                  const { onHand, reserved, available } = stockFor(product);
                  const variantPrices = variants
                    .filter((variant) => variant.isActive !== false)
                    .map(sellingPrice)
                    .filter(Number.isFinite);
                  const price = variantPrices.length
                    ? Math.min(...variantPrices)
                    : (product.sale_price ?? product.retail_price);
                  return (
                    <Fragment key={product.id}>
                      <tr
                        onClick={
                          variants.length ? () => toggle(product.id) : undefined
                        }
                        className={`${variants.length ? "cursor-pointer" : ""} ${open ? "bg-[#12141A]" : "hover:bg-white/[0.03]"}`}
                      >
                        {canEdit && (
                          <td className="pl-1">
                            <SelectionCheckbox
                              aria-label={`Select ${product.name}`}
                              checked={selectedIds.includes(product.id)}
                              disabled={bulkBusy}
                              onClick={(event) => event.stopPropagation()}
                              onChange={(event) => {
                                setSelectedIds((previous) =>
                                  event.target.checked
                                    ? [...previous, product.id]
                                    : previous.filter(
                                        (id) => id !== product.id,
                                      ),
                                );
                                setConfirmDelete(false);
                              }}
                            />
                          </td>
                        )}
                        <td className={cell}>
                          <div className="flex items-center gap-3">
                            <div className="relative grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-md bg-[#1A1D24]">
                              {image ? (
                                <Image
                                  src={image}
                                  alt=""
                                  fill
                                  sizes="40px"
                                  className="object-cover"
                                />
                              ) : (
                                <Package className="h-4 w-4 text-zinc-400" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <Link
                                href={href}
                                onClick={(event) => event.stopPropagation()}
                                className="break-words font-normal text-white hover:text-[#37baf2] hover:underline text-sm sm:text-base"
                              >
                                {product.name}
                              </Link>
                              <div className="break-words text-xs text-zinc-400">
                                {product.sku}
                              </div>
                              {variants.length > 0 && (
                                <div className="text-xs text-[#37baf2]">
                                  {variants.length}{" "}
                                  {variants.length === 1
                                    ? "variant"
                                    : "variants"}
                                </div>
                              )}
                            </div>
                            {variants.length > 0 && (
                              <button
                                type="button"
                                aria-expanded={open}
                                aria-label={`${open ? "Collapse" : "Expand"} variants for ${product.name}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  toggle(product.id);
                                }}
                                className="ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-md hover:bg-white/10"
                              >
                                <ChevronRight
                                  className={`h-4 w-4 transition-transform ${open ? "rotate-90" : ""}`}
                                />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className={`${cell} text-zinc-300`}>
                          {categoryLabels.get(categoryKey(product.category_slug ?? "")) ?? getProductCategoryLabel(product)}
                        </td>
                        <td className={numberCell}>
                          {variantPrices.length > 0 && (
                            <span className="mr-1 text-xs text-zinc-400">
                              From
                            </span>
                          )}
                          {formatRupiah(price)}
                        </td>
                        <td className={numberCell}>{onHand}</td>
                        <td className={`${numberCell} text-zinc-400`}>
                          {reserved}
                        </td>
                        <td className={`${cell} text-xs`}>
                          <StockStatus
                            available={available}
                            inactive={product.is_active === false}
                          />
                        </td>
                        <td>
                          {canEdit && (
                            <div className="flex items-center gap-1 px-2">
                              <Link
                                href={href}
                                aria-label={`Edit ${product.name}`}
                                title="Edit product"
                                onClick={(event) => event.stopPropagation()}
                                className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/5 hover:text-[#37baf2]"
                              >
                                <Pencil className="h-4 w-4" />
                              </Link>
                              <button
                                type="button"
                                aria-label={`Delete ${product.name}`}
                                title="Delete product"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onDeleteProduct(product.id);
                                }}
                                className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/5 hover:text-rose-300"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                      {open &&
                        variants.map((variant) => (
                          <tr key={variant.id} className="bg-[#121820] text-sm">
                            {canEdit && <td />}
                            <td className={`${cell} pl-7`}>
                              <Link
                                href={`${href}#variant-${encodeURIComponent(variant.id)}`}
                                className="inline-flex items-center gap-1.5 font-medium hover:text-[#37baf2] hover:underline"
                              >
                                {variant.name}{" "}
                                <ArrowUpRight className="h-3 w-3 shrink-0 text-[#37baf2]" />
                              </Link>
                              <div className="break-words text-xs text-zinc-400">
                                {variant.sku}
                              </div>
                            </td>
                            <td className={`${cell} text-xs text-zinc-400`}>
                              Variant
                            </td>
                            <td className={numberCell}>
                              {formatRupiah(sellingPrice(variant))}
                            </td>
                            <td className={numberCell}>
                              {variant.stockOnHand ?? "?"}
                            </td>
                            <td className={`${numberCell} text-zinc-400`}>
                              {variant.stockReserved ?? "?"}
                            </td>
                            <td className={`${cell} text-xs`}>
                              <StockStatus
                                available={
                                  variant.stockOnHand === undefined
                                    ? undefined
                                    : variant.stockCount
                                }
                                inactive={variant.isActive === false}
                              />
                            </td>
                            <td />
                          </tr>
                        ))}
                    </Fragment>
                  );
                })}
                {!visible.length && (
                  <tr>
                    <td
                      colSpan={canEdit ? 8 : 7}
                      className="p-8 text-center text-zinc-400"
                    >
                      {collection.loading
                        ? "Loading products?"
                        : "No matching products."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <ProductPageControls position="bottom" meta={collection.meta} loading={collection.loading} onPage={changePage} />
        </div>
      </div>

      {importOpen && (
        <FluxBulkCsvModal onClose={() => setImportOpen(false)} onSuccess={() => void collection.reload()} />
      )}
      {categoryDialogOpen && <CreateProductCategoryDialog onClose={() => setCategoryDialogOpen(false)} onCreated={category => {
        addCategory(category);
        setCategory(category.slug);
      }} />}
      {categoryToDelete && <DeleteProductCategoryDialog category={categoryToDelete} onClose={() => setCategoryToDelete(null)} onDeleted={slug => {
        removeCategory(slug);
        if (category === slug) setCategory("");
        setCategoryToDelete(null);
      }} />}
    </section>
  );
}
export default FluxProductsTab;
