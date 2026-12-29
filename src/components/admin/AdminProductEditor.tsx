"use client";

import styles from "./AdminProductEditor.module.css";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PrebuiltComponentsEditor } from "./PrebuiltComponentsEditor";
import { PREBUILT_SYSTEMS } from "@/lib/data/mockHardware";
import { PREBUILT_CATEGORY } from "@/lib/data/prebuiltComponents";
import { AdminThemeToggle } from "./AdminTheme";
import Image from "next/image";
import { ArrowLeft, Plus, Tag } from "lucide-react";
import { CreateProductCategoryDialog } from "./CreateProductCategoryDialog";
import { ProductGalleryManager } from "./ProductGalleryManager";
import { PackageProfileEditor } from "./PackageProfileEditor";
import { ProductVariationsManager } from "./ProductVariationsManager";
import { ProductHardwareSpecs } from "./ProductHardwareSpecs";
import { ProductSerialTracking } from "./ProductSerialTracking";
import { ProductInventoryEditor } from "./ProductInventoryEditor";
import { PurchaseCosts } from "./PurchaseCosts";
import { RichTextEditor } from "@/components/ui/RichTextEditor";
import { HARDWARE_CATEGORIES } from "@/lib/data/adminHardwareCategories";
import { useProductCategories } from "@/lib/data/useProductCategories";
import {
  checkSalePrice,
  readProductCreation,
  readProductFields,
} from "@/lib/admin/productInput";
import { formatRupiah } from "@/lib/utils/currency";
import { MAX_CATALOG_IDR } from "@/lib/admin/input";
import type { Product, ProductVariation, ProductSpecs } from "@/lib/db/types";

function editableProduct(product: Product) {
  return {
    ...product,
    specs: {
      ...product.specs,
      ...(product.category_slug === PREBUILT_CATEGORY &&
      !product.specs?.builderParts &&
      PREBUILT_SYSTEMS.some((system) => system.id === product.id)
        ? {
            builderParts: PREBUILT_SYSTEMS.find(
              (system) => system.id === product.id,
            )!.builderParts,
          }
        : {}),
    },
    images: product.images ?? [],
    cost_price: product.cost_price ?? null,
    sale_price: product.sale_price ?? null,
    variations: product.variations ?? [],
  };
}

export function AdminProductEditor({
  product,
  canEdit,
  canReadStock,
  canAdjustStock,
  creating = false,
  onCancel,
}: {
  creating?: boolean;
  onCancel?: () => void;
  product: Product;
  canEdit: boolean;
  canReadStock: boolean;
  canAdjustStock: boolean;
}) {
  const [editingProduct, setEditingProduct] = useState(() =>
    editableProduct(product),
  );
  const originalProduct = useRef(editingProduct);
  const { categories, addCategory } = useProductCategories();
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const categoryOptions = new Map(categories.map(({ id, slug, name, pc_builder_slot }) =>
    [slug, { id, slug, name, slot: pc_builder_slot ?? null }]));
  for (const category of HARDWARE_CATEGORIES) {
    categoryOptions.set(category.slug, { ...category, id: categoryOptions.get(category.slug)?.id ?? "" });
  }
  const isPrebuilt = editingProduct.category_slug === PREBUILT_CATEGORY;
  const [hardwareSpecEdits, setHardwareSpecEdits] = useState<ProductSpecs>({});
  const router = useRouter();
  const [initialStock, setInitialStock] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const variantIds = originalProduct.current.variations
    .map((variant) => variant.id)
    .sort()
    .join(":");

  useEffect(() => {
    const anchor = window.location.hash.slice(1);
    if (anchor.startsWith("variant-"))
      document.getElementById(anchor)?.scrollIntoView({ block: "center" });
  }, []);

  function selectCategory(slug: string) {
    const category = categoryOptions.get(slug);
    if (!category) return;
    setEditingProduct(previous => ({
      ...previous,
      category_id: category.id || null,
      category_slug: slug,
      pc_builder_slot: category.slot,
    }));
  }

  function setVariantPrice(
    variant: ProductVariation,
    fields: Partial<Pick<ProductVariation, "price" | "salePrice">>,
  ) {
    const updated = {
      ...variant,
      price: variant.originalPrice ?? variant.price,
      salePrice:
        variant.salePrice ??
        (variant.originalPrice ? variant.price : undefined),
      originalPrice: undefined,
      ...fields,
    };
    setEditingProduct((previous) => ({
      ...previous,
      variations: previous.variations.map((entry) =>
        entry.id === variant.id ? updated : entry,
      ),
    }));
  }

  const handleSaveProductEdit = async () => {
    if (saving || !canEdit) return;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      if (creating) {
        const { id, slug, created_at, ...draft } = editingProduct;
        const payload = {
          ...draft,
          retail_price: Number.isNaN(draft.retail_price) ? undefined : draft.retail_price,
          specs: {
            ...hardwareSpecEdits,
            ...(isPrebuilt ? { prebuilt: true } : {}),
          },
          initial_stock: initialStock,
        };
        readProductCreation(payload);
        const response = await fetch("/api/admin/products", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const result = await response.json();
        if (!response.ok || !result.success)
          throw new Error(
            result.detail || result.error || "Could not create product.",
          );
        router.push(`/admin/products/${encodeURIComponent(result.product.id)}`);
        return;
      }
      const editable = [
        "name",
        "brand",
        "sku",
        "category_id",
        "category_slug",
        "pc_builder_slot",
        "retail_price",
        "cost_price",
        "sale_price",
        "description",
        "images",
        "variations",
        "warranty_months",
        "serial_tracking_enabled",
        "is_active",
      ] as const;
      const changes: Record<string, unknown> = Object.fromEntries(
        editable
          .filter(
            (field) =>
              editingProduct[field] !== undefined &&
              editingProduct[field] !== originalProduct.current?.[field],
          )
          .map((field) => [field, editingProduct[field]]),
      );
      if (Object.keys(hardwareSpecEdits).length)
        changes.specs = hardwareSpecEdits;
      const savedVariations = originalProduct.current?.variations;
      const originalVariations: ProductVariation[] = Array.isArray(
        savedVariations,
      )
        ? savedVariations
        : [];
      const currentVariations: ProductVariation[] = Array.isArray(
        editingProduct.variations,
      )
        ? editingProduct.variations
        : [];
      const removedVariantIds = originalVariations
        .filter(
          (entry) =>
            !currentVariations.some((variant) => variant.id === entry.id),
        )
        .map((entry) => entry.id);
      if (changes.variations)
        changes.variations = currentVariations
          .filter((variant) => !originalVariations.includes(variant))
          .map(({ stockOnHand, stockReserved, ...fields }) =>
            Object.fromEntries(
              Object.entries(fields).filter(([, value]) => value !== undefined),
            ),
          );
      if (!Object.keys(changes).length && !removedVariantIds.length) {
        setNotice("No changes to save.");
        return;
      }
      const productFields = readProductFields(changes);
      if (
        productFields.retail_price !== undefined ||
        productFields.sale_price !== undefined
      ) {
        checkSalePrice(editingProduct.retail_price, editingProduct.sale_price);
      }
      const variantPriceIds = productFields.variations
        ?.filter((variant) => {
          const original = originalVariations.find(
            (entry) => entry.id === variant.id,
          );
          return (
            !original ||
            original.price !== variant.price ||
            original.salePrice !== variant.salePrice ||
            original.originalPrice !== variant.originalPrice
          );
        })
        .map((variant) => variant.id);
      const res = await fetch("/api/admin/products", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: editingProduct.id,
          ...productFields,
          variantPriceIds,
          removedVariantIds,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setNotice("Product changes saved.");
        const saved = editableProduct(data.product);
        originalProduct.current = saved;
        setEditingProduct(saved);
        setHardwareSpecEdits({});
      } else {
        setError(data.detail || data.error || "Failed to save product");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save product");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#0A0B0E] px-4 py-6 text-white sm:px-8 lg:px-10">
      <div className="mx-auto max-w-[1440px]">
        <Link
          onClick={
            onCancel
              ? (event) => {
                  event.preventDefault();
                  onCancel();
                }
              : undefined
          }
          href="/admin?tab=products"
          className="mb-5 inline-flex min-h-[44px] items-center gap-2 text-sm text-[#37baf2] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Products &amp; Stock
        </Link>
        <div className="sticky top-0 z-20 mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0A0B0E] py-3">
          <div className="flex min-w-0 items-center gap-4">
            {editingProduct.images[0] && (
              <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#12141A]">
                <Image
                  src={editingProduct.images[0]}
                  alt=""
                  fill
                  sizes="56px"
                  className="object-cover"
                />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="break-words text-2xl font-semibold tracking-tight">
                {creating ? "Add Product" : editingProduct.name}
              </h1>
              <p className="mt-1 break-words text-sm text-zinc-400">
                {editingProduct.sku}
              </p>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <AdminThemeToggle />
            {canEdit && (
              <button
                type="button"
                onClick={handleSaveProductEdit}
                disabled={saving}
                className="min-h-[44px] rounded-md bg-[#52E394] px-4 text-sm font-semibold text-[#0A0B0E] disabled:opacity-50"
              >
                {saving
                  ? "Saving…"
                  : creating
                    ? "Create Product"
                    : "Save product details"}
              </button>
            )}
          </div>
          {notice && (
            <p role="status" className="w-full text-sm text-[#52E394]">
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="w-full text-sm text-rose-300">
              {error}
            </p>
          )}
        </div>
        {creating && (
          <label className="mb-6 block space-y-2 text-sm text-zinc-300">
            <span>Listing type</span>
            <select
              aria-label="Listing type"
              value={isPrebuilt ? "prebuilt" : "component"}
              onChange={(event) => {
                if (event.target.value !== "prebuilt")
                  setHardwareSpecEdits((previous) => {
                    const { builderParts, prebuilt, systemType, ...rest } =
                      previous;
                    return rest;
                  });
                setEditingProduct((previous) => ({
                  ...previous,
                  category_id: categoryOptions.get(event.target.value === "prebuilt" ? PREBUILT_CATEGORY : "cpu")?.id || null,
                  category_slug:
                    event.target.value === "prebuilt"
                      ? PREBUILT_CATEGORY
                      : "cpu",
                  pc_builder_slot:
                    event.target.value === "prebuilt" ? null : "cpu",
                  brand:
                    event.target.value === "prebuilt" && !previous.brand
                      ? "INCUS"
                      : previous.brand,
                }));
              }}
              className="block min-h-[44px] w-full max-w-md rounded-xl border border-white/10 bg-[#12141A] px-4 text-white"
            >
              <option value="component">Component / accessory</option>
              <option value="prebuilt">Prebuilt PC</option>
            </select>
          </label>
        )}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_210px]">
          <div className={styles.content}>
            <fieldset
              disabled={!canEdit || saving}
              className="min-w-0 space-y-8"
            >
              <section className={styles.section}>
                {/* Section 4: Product Gallery Manager */}
                <div id="media" className="scroll-mt-32">
                  <span className={styles.sectionTitle}>Media and Images</span>
                  <ProductGalleryManager
                    images={editingProduct.images}
                    onChange={(images) =>
                      setEditingProduct((previous) => ({ ...previous, images }))
                    }
                    onUploadSuccess={setNotice}
                  />
                </div>
              </section>
              <section id="product-details" className="scroll-mt-32">
                <div className="space-y-2">
                  <label className={styles.sectionTitle}>Product Name</label>
                  <input
                    type="text"
                    aria-label="Product Name"
                    value={editingProduct.name}
                    onChange={(e) =>
                      setEditingProduct({
                        ...editingProduct,
                        name: e.target.value,
                      })
                    }
                    className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-400 transition-colors"
                  />
                </div>
              </section>
              <section className={styles.section}>
                {/* Section 3: Rich Description */}
                <div id="description" className="scroll-mt-32">
                  <span className={styles.sectionTitle}>
                    Product Description
                  </span>
                  <div className="bg-[#12141A] border border-white/10 rounded-2xl p-6 sm:p-7 space-y-4">
                    <RichTextEditor
                      value={editingProduct.description || ""}
                      onChange={(description) =>
                        setEditingProduct((previous) => ({
                          ...previous,
                          description,
                        }))
                      }
                      availableImages={editingProduct.images}
                      minHeight="260px"
                    />
                  </div>
                </div>
              </section>
              {isPrebuilt ? (
                <section id="pc-components" className="scroll-mt-32 space-y-4">
                  <h2 className={styles.sectionTitle}>PC Components</h2>
                  <PrebuiltComponentsEditor
                    specs={{ ...editingProduct.specs, ...hardwareSpecEdits }}
                    onChange={(patch) =>
                      setHardwareSpecEdits((previous) => ({
                        ...previous,
                        ...patch,
                      }))
                    }
                  />
                </section>
              ) : (
                <>
                  {" "}
                  <section className={styles.section}>
                    {/* Section 5: Product Variations Manager */}
                    <div id="variants" className="scroll-mt-32 space-y-3">
                      <span className={styles.sectionTitle}>
                        Product Variations
                      </span>
                      <ProductVariationsManager
                        productId={editingProduct.id}
                        isCpu={editingProduct.pc_builder_slot === "cpu"}
                        inventoryManagedSeparately={!creating}
                        variations={editingProduct.variations}
                        parentImages={editingProduct.images}
                        onChange={(variations) =>
                          setEditingProduct((previous) => ({
                            ...previous,
                            variations,
                          }))
                        }
                      />
                    </div>
                  </section>
                </>
              )}
              <section id="catalog-details" className="scroll-mt-32 space-y-6">
                <h2 className={styles.sectionTitle}>Product Details</h2>
                <div className="grid gap-6 md:grid-cols-2">
                  {" "}
                  <div>
                    <label className="block text-sm font-semibold text-zinc-400 mb-2">
                      Brand
                    </label>
                    <input
                      type="text"
                      aria-label="Brand"
                      value={editingProduct.brand}
                      onChange={(e) =>
                        setEditingProduct({
                          ...editingProduct,
                          brand: e.target.value,
                        })
                      }
                      className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-400 transition-colors"
                    />
                  </div>
                  <label className="space-y-2 text-sm font-semibold text-zinc-400">
                    <span>Warranty (months)</span>
                    <input type="number" min={0} step={1} value={Number.isFinite(editingProduct.warranty_months) ? editingProduct.warranty_months : ""}
                      onChange={event => setEditingProduct(previous => ({ ...previous, warranty_months: event.target.valueAsNumber }))}
                      className="block min-h-[44px] w-full rounded-xl border border-white/10 bg-[#0A0B0E] px-4 text-white" />
                    <span className="block font-normal text-zinc-500">Enter 0 for no warranty.</span>
                  </label>
                </div>
                {/* Category Selector & SKU */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <label htmlFor="product-category" className="text-sm font-semibold text-zinc-400">Product category</label>
                      {canEdit && <button type="button" onClick={() => setCategoryDialogOpen(true)}
                        className="inline-flex items-center gap-1 text-sm text-[#37baf2] hover:underline">
                        <Plus size={15} aria-hidden="true" /> Add category
                      </button>}
                    </div>
                    <select
                      id="product-category"
                      value={editingProduct.category_slug || ""}
                      onChange={event => selectCategory(event.target.value)}
                      className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-zinc-400 transition-colors"
                    >
                      {!categoryOptions.has(editingProduct.category_slug || "") && (
                        <option value={editingProduct.category_slug || ""}>
                          {editingProduct.category_slug || "Choose a category"}
                        </option>
                      )}
                      {Array.from(categoryOptions.values()).map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <span className="text-sm text-zinc-500 mt-2 block">
                      Assigned Builder Slot:{" "}
                      <strong className="text-zinc-300 font-medium">
                        {editingProduct.pc_builder_slot || "none"}
                      </strong>
                    </span>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-zinc-400 mb-2">
                      SKU
                    </label>
                    <input
                      type="text"
                      aria-label="SKU"
                      value={editingProduct.sku}
                      onChange={(e) =>
                        setEditingProduct({
                          ...editingProduct,
                          sku: e.target.value,
                        })
                      }
                      className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-400 transition-colors"
                    />
                  </div>
                  <label className="space-y-2 text-sm font-semibold text-zinc-400">
                    <span>Visibility</span>
                    <select
                      value={editingProduct.is_active ? "published" : "hidden"}
                      onChange={(event) =>
                        setEditingProduct({
                          ...editingProduct,
                          is_active: event.target.value === "published",
                        })
                      }
                      className="block min-h-[44px] w-full rounded-xl border border-white/10 bg-[#0A0B0E] px-4 text-white"
                    >
                      <option value="published">Published</option>
                      <option value="hidden">Hidden</option>
                    </select>
                  </label>
                </div>
              </section>
              <section className={styles.section}>
                {/* Section 2: Pricing & Inventory */}
                <div id="pricing" className="scroll-mt-32">
                  <span className={styles.sectionTitle}>Pricing & Stock</span>
                  <div className="bg-[#12141A] border border-white/10 rounded-2xl p-6 sm:p-7 space-y-6">
                    {creating && (
                      <label className="block space-y-2 text-sm text-zinc-400">
                        <span>
                          {isPrebuilt
                            ? "Complete PCs in stock"
                            : "Initial stock"}
                        </span>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={initialStock}
                          onChange={(event) =>
                            setInitialStock(event.target.valueAsNumber)
                          }
                          className="block min-h-[44px] w-full rounded-xl border border-white/10 bg-[#0A0B0E] px-4 text-white"
                        />
                      </label>
                    )}
                    {/* Retail Price and Stock on Hand */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div>
                        <label className="block text-sm font-semibold text-zinc-400 mb-2">
                          Retail Price (Original MSRP)
                        </label>
                        <input
                          type="text"
                          aria-label="Retail Price (Original MSRP)"
                          inputMode="numeric"
                          value={
                            Number.isFinite(editingProduct.retail_price)
                              ? editingProduct.retail_price.toLocaleString(
                                  "id-ID",
                                )
                              : ""
                          }
                          onChange={(event) => {
                            const raw = event.target.value.replaceAll(".", "");
                            if (!/^\d*$/.test(raw)) return;
                            setEditingProduct((previous) => ({
                              ...previous,
                              retail_price: raw === "" ? (creating ? NaN : 0) : Number(raw),
                            }));
                          }}
                          className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-400 transition-colors"
                        />
                        <p className="mt-2 text-xs text-zinc-400">Save as Hidden to keep an unpriced draft.</p>
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-zinc-400 mb-2">
                          Cost Price (HPP / Unit Cost)
                        </label>
                        <input
                          type="text"
                          aria-label="Cost Price (HPP / Unit Cost)"
                          inputMode="numeric"
                          placeholder="Optional (leave blank if unknown)"
                          value={
                            typeof editingProduct.cost_price === "number" && Number.isFinite(editingProduct.cost_price)
                              ? editingProduct.cost_price.toLocaleString("id-ID")
                              : ""
                          }
                          onChange={(event) => {
                            const raw = event.target.value.replaceAll(".", "");
                            if (!/^\d*$/.test(raw)) return;
                            setEditingProduct((previous) => ({
                              ...previous,
                              cost_price: raw === "" ? null : Number(raw),
                            }));
                          }}
                          className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-zinc-400 transition-colors"
                        />
                        <p className="mt-2 text-xs text-zinc-400">Snapshotted onto each order line at checkout for profit reporting.</p>
                      </div>
                    </div>

                    {/* Promotional Discount Fields */}
                    <div className="pt-6 border-t border-white/10 space-y-4">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-zinc-400 flex items-center gap-2">
                          <Tag className="w-3.5 h-3.5 text-zinc-400" />
                          <span>Promotional Discount and Sale Pricing</span>
                        </span>
                        {editingProduct.sale_price ? (
                          <button
                            type="button"
                            onClick={() =>
                              setEditingProduct({
                                ...editingProduct,
                                sale_price: null,
                              })
                            }
                            className="text-sm text-zinc-400 hover:text-rose-400 font-medium min-h-[44px] inline-flex items-center px-3 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 transition-colors"
                          >
                            Remove Discount
                          </button>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <label className="block text-sm font-semibold text-zinc-400 mb-2">
                            Discounted Sale Price (IDR)
                          </label>
                          <input
                            type="number"
                            placeholder="Leave empty for regular price"
                            aria-label="Discounted Sale Price (IDR)"
                            value={editingProduct.sale_price ?? ""}
                            onChange={(e) => {
                              const val = e.target.value
                                ? Number(e.target.value)
                                : null;
                              setEditingProduct({
                                ...editingProduct,
                                sale_price: val,
                              });
                            }}
                            className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-zinc-400 transition-colors"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-semibold text-zinc-400 mb-2">
                            Discount Percentage (%)
                          </label>
                          <input
                            type="number"
                            min="1"
                            max="99"
                            placeholder="e.g. 15"
                            value={
                              editingProduct.sale_price &&
                              editingProduct.retail_price &&
                              editingProduct.sale_price <
                                editingProduct.retail_price
                                ? Math.round(
                                    ((editingProduct.retail_price -
                                      editingProduct.sale_price) /
                                      editingProduct.retail_price) *
                                      100,
                                  )
                                : ""
                            }
                            onChange={(e) => {
                              const percent = Number(e.target.value);
                              if (
                                percent > 0 &&
                                percent < 100 &&
                                editingProduct.retail_price
                              ) {
                                const computedSale = Math.round(
                                  editingProduct.retail_price *
                                    (1 - percent / 100),
                                );
                                setEditingProduct({
                                  ...editingProduct,
                                  sale_price: computedSale,
                                });
                              } else if (!e.target.value) {
                                setEditingProduct({
                                  ...editingProduct,
                                  sale_price: null,
                                });
                              }
                            }}
                            className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-zinc-400 transition-colors"
                          />
                        </div>
                      </div>

                      {/* Live Discount Preview Text */}
                      {editingProduct.sale_price &&
                        editingProduct.retail_price &&
                        editingProduct.sale_price <
                          editingProduct.retail_price && (
                          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#0A0B0E] border border-white/10 text-sm">
                            <div className="flex items-center gap-3">
                              <span className="font-bold text-white text-sm">
                                {formatRupiah(editingProduct.sale_price)}
                              </span>
                              <span className="text-zinc-400 line-through text-sm">
                                {formatRupiah(editingProduct.retail_price)}
                              </span>
                              <span className="text-zinc-200 font-semibold px-2 py-0.5 rounded-md bg-white/10 border border-white/10 text-sm">
                                -
                                {Math.round(
                                  ((editingProduct.retail_price -
                                    editingProduct.sale_price) /
                                    editingProduct.retail_price) *
                                    100,
                                )}
                                % OFF
                              </span>
                            </div>
                            <span className="text-zinc-400 font-medium">
                              Customer saves{" "}
                              {formatRupiah(
                                editingProduct.retail_price -
                                  editingProduct.sale_price,
                              )}
                            </span>
                          </div>
                        )}
                    </div>
                  </div>
                </div>
              </section>
              <section className={styles.section}>
                {editingProduct.variations.length > 0 && (
                  <section
                    aria-label="Variant pricing"
                    className="overflow-x-auto rounded-lg border border-white/10 bg-[#12141A] p-5"
                  >
                    <h2 className={styles.sectionTitle}>Variant pricing</h2>
                    <table className="w-full min-w-[480px] text-left text-sm">
                      <thead className="text-sm text-zinc-400">
                        <tr>
                          <th scope="col" className="py-2">
                            Variant
                          </th>
                          <th scope="col" className="px-2">
                            Retail price (IDR)
                          </th>
                          <th scope="col" className="px-2">
                            Sale price (IDR)
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {editingProduct.variations.map((variant) => {
                          const retail = variant.originalPrice ?? variant.price;
                          const sale =
                            variant.salePrice ??
                            (variant.originalPrice ? variant.price : undefined);
                          return (
                            <tr
                              id={`variant-${encodeURIComponent(variant.id)}`}
                              key={variant.id}
                              className="scroll-mt-32 border-t border-white/10"
                            >
                              <th
                                scope="row"
                                className="py-3 pr-3 text-sm font-medium"
                              >
                                {variant.name}
                                <span className="block text-sm font-normal text-zinc-400">
                                  {variant.sku}
                                </span>
                              </th>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  aria-label={`Retail price for ${variant.name}`}
                                  min={0}
                                  max={MAX_CATALOG_IDR}
                                  value={Number.isFinite(retail) ? retail : ""}
                                  onChange={(event) =>
                                    setVariantPrice(variant, {
                                      price: event.target.valueAsNumber,
                                    })
                                  }
                                  className="min-h-[44px] w-full max-w-36 rounded-md border border-white/10 bg-[#0A0B0E] px-3 tabular-nums"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="number"
                                  aria-label={`Sale price for ${variant.name}`}
                                  min={0}
                                  max={MAX_CATALOG_IDR}
                                  placeholder="No sale"
                                  value={sale ?? ""}
                                  onChange={(event) =>
                                    setVariantPrice(variant, {
                                      salePrice: event.target.value
                                        ? event.target.valueAsNumber
                                        : undefined,
                                    })
                                  }
                                  className="min-h-[44px] w-full max-w-36 rounded-md border border-white/10 bg-[#0A0B0E] px-3 tabular-nums"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </section>
                )}
              </section>
            </fieldset>
            <section className={styles.section}>
              <div className="my-6 space-y-5">
                {canReadStock && (
                  <div
                    id="inventory"
                    className="scroll-mt-32 rounded-lg border border-white/10 bg-[#12141A] p-5"
                  >
                    <ProductInventoryEditor
                      key={variantIds}
                      productId={product.id}
                      canAdjust={canAdjustStock}
                      onSaved={() => setNotice("Stock saved.")}
                    />
                  </div>
                )}
                {canEdit && !creating && (
                  <PurchaseCosts productId={product.id} />
                )}
              </div>
            </section>
            <fieldset
              disabled={!canEdit || saving}
              className="min-w-0 space-y-8"
            >
              <section className={styles.section}>
                <ProductHardwareSpecs
                  slot={editingProduct.pc_builder_slot}
                  values={{ ...editingProduct.specs, ...hardwareSpecEdits }}
                  onChange={(key, value) =>
                    setHardwareSpecEdits((previous) => ({
                      ...previous,
                      [key]: value,
                    }))
                  }
                />
                <ProductSerialTracking
                  checked={editingProduct.serial_tracking_enabled === true}
                  onChange={(enabled) =>
                    setEditingProduct({
                      ...editingProduct,
                      serial_tracking_enabled: enabled,
                    })
                  }
                />
              </section>
              {!creating && (
                <section id="shipping" className={styles.section}>
                  <PackageProfileEditor
                    key={variantIds}
                    productId={editingProduct.id}
                  />
                </section>
              )}
            </fieldset>
          </div>
          <nav
            aria-label="Product editor sections"
            className="sticky top-32 hidden self-start rounded-lg border border-white/10 bg-[#12141A] p-4 lg:block"
          >
            <ul className="space-y-1 text-base text-zinc-300">
              {[
                ["media", "Photos"],
                ["product-details", "Product name"],
                ["description", "Description"],
                isPrebuilt
                  ? ["pc-components", "PC Components"]
                  : ["variants", "Variations"],
                ["catalog-details", "Product Details"],
                ["pricing", "Pricing"],
                ...(canReadStock ? [["inventory", "Inventory"]] : []),
                ...(!creating ? [["shipping", "Shipping"]] : []),
              ].map(([id, label]) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="block rounded px-2 py-2 hover:bg-white/5 hover:text-[#37baf2]"
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </div>
      {categoryDialogOpen && <CreateProductCategoryDialog onClose={() => setCategoryDialogOpen(false)} onCreated={category => {
        addCategory(category);
        setEditingProduct(previous => ({ ...previous, category_id: category.id, category_slug: category.slug, pc_builder_slot: null }));
      }} />}
    </main>
  );
}

export function AdminProductCreator({ onCancel }: { onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      aria-label="Add Product"
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto border-0 bg-[#0A0B0E] p-0 text-white backdrop:bg-black/80"
    >
      <AdminProductEditor
        creating
        onCancel={onCancel}
        canEdit
        canReadStock={false}
        canAdjustStock={false}
        product={{
          id: "new",
          name: "",
          slug: "",
          brand: "",
          sku: "",
          category_slug: "cpu",
          pc_builder_slot: "cpu",
          retail_price: NaN,
          images: [],
          specs: {},
          variations: [],
          warranty_months: 24,
          is_active: true,
        }}
      />
    </dialog>
  );
}
