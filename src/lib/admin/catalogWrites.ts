import "server-only";
import type { NextRequest } from "next/server";
import type { AdminUser } from "@/lib/auth/adminAuth";
import { auditIdentity, staffAuditActor, staffRpcCall } from "@/lib/admin/audit";
import { AdminInputError } from "@/lib/admin/input";
import { checkPublishedPrice } from "@/lib/admin/productInput";
import { DatabaseError, db, getServerSupabase, type Product, type ProductVariantRow, type ProductVariation, type Promotion } from "@/lib/db";
import { normalizeProduct } from "@/lib/db/repositories/products.repository";
import { FLAGSHIP_STORE_ID } from "@/lib/db/repositories/stores.repository";
import type { DynamicBannerSlide } from "@/lib/db/types";
import { BaseRepository } from "@/lib/db/repositories/base.repository";
import { adjustStock, StockAdjustmentError } from "@/lib/inventory/adjustments";
import { demoTransaction } from "@/lib/inventory/demoTransaction";

type Rows = { product: Product; promotion: Promotion; banner: DynamicBannerSlide };
type Operation = "create" | "update" | "delete";
const repositories: { [K in keyof Rows]: BaseRepository<Rows[K]> } = {
  product: db.products, promotion: db.promotions, banner: db.banners,
};

const parentStockConflict = "Adjust parent stock to zero before adding the first variant.";
const variantStockConflict = "Adjust variant stock to zero before retiring it.";

async function saveDemoVariants(productId: string, variations: ProductVariation[], removedIds: string[], priceIds: string[] | undefined, actor: ReturnType<typeof staffAuditActor>) {
  const repository = new BaseRepository<ProductVariantRow>("product_variants");
  const variants = await repository.findMany({ product_id: productId });
  if (variations.length && !variants.some(variant => variant.is_active)) {
    const balances = await db.inventory.findMany({ product_id: productId });
    if (balances.some(row => row.stock_on_hand > 0 || row.stock_reserved > 0)) throw new StockAdjustmentError(parentStockConflict, 409);
  }
  for (const entry of variations) {
    if (!entry.sku) throw new DatabaseError("saveVariant", "product_variants", "22023");
    const idOwner = await repository.findById(entry.id);
    const skuOwner = await repository.findOne({ sku: entry.sku });
    if ((idOwner && idOwner.product_id !== productId) || (skuOwner && skuOwner.product_id !== productId)) {
      throw new DatabaseError("saveVariant", "product_variants", "23505");
    }
    const variant = idOwner ?? skuOwner;
    if (skuOwner && skuOwner.id !== variant?.id) throw new DatabaseError("saveVariant", "product_variants", "23505");
    const legacySale = entry.salePrice === undefined && entry.originalPrice !== undefined && entry.originalPrice > entry.price;
    const savePrice = !variant || !priceIds || priceIds.includes(entry.id);
    const values = {
      sku: entry.sku, name: entry.name, attributes: entry.attributes, image_url: entry.image ?? null,
      revision: entry.revision === undefined ? variant?.revision ?? null : entry.revision,
      barcode: entry.barcode === undefined ? variant?.barcode ?? null : entry.barcode,
      is_active: entry.isActive ?? variant?.is_active ?? true,
      price: savePrice ? (legacySale ? entry.originalPrice! : entry.price) : variant.price,
      sale_price: savePrice ? (legacySale ? entry.price : entry.salePrice ?? null) : variant.sale_price ?? null,
    };
    if (!values.is_active && variant && (variant.stock_quantity > 0 || variant.reserved_quantity > 0)) throw new StockAdjustmentError(variantStockConflict, 409);
    const changed = (Object.keys(values) as (keyof typeof values)[]).filter(key => JSON.stringify(variant?.[key]) !== JSON.stringify(values[key]));
    if (!variant || changed.some(key => key === "price" || key === "sale_price" || key === "is_active")) {
      checkPublishedPrice(values.is_active, values.price, values.sale_price, "variation");
    }
    if (!changed.length) continue;
    if (variant) await repository.update(variant.id, { ...values, updated_at: new Date().toISOString() });
    else {
      await repository.create({ ...values, id: entry.id, product_id: productId, attribute_type: "Configuration",
        attribute_value: entry.name, stock_quantity: 0, reserved_quantity: 0, weight_grams: 500 });
    }
    const action = !variant ? "VARIANT_CREATED" : variant.is_active && !values.is_active ? "VARIANT_RETIRED" :
      changed.every(key => key === "price" || key === "sale_price") ? "VARIANT_PRICE_UPDATED" : "VARIANT_UPDATED";
    await db.auditLogs.log({
      ...auditIdentity(actor, actor.role), action, entity_type: "product", entity_id: productId,
      before_state: variant ? { ...variant, variant_id: variant.id, retail_price: variant.price } : null,
      after_state: { ...values, variant_id: variant?.id ?? entry.id, retail_price: values.price },
      changed_fields: changed.map(key => key === "price" ? "retail_price" : key),
    });
  }
  for (const id of removedIds) {
    const variant = variants.find(row => row.id === id);
    if (!variant) continue;
    if (variant.stock_quantity > 0 || variant.reserved_quantity > 0) throw new StockAdjustmentError(variantStockConflict, 409);
    if (!variant.is_active) continue;
    await repository.update(id, { is_active: false, updated_at: new Date().toISOString() });
    await db.auditLogs.log({
      ...auditIdentity(actor, actor.role), action: "VARIANT_RETIRED", entity_type: "product", entity_id: productId,
      before_state: { variant_id: id, is_active: true }, after_state: { variant_id: id, is_active: false }, changed_fields: ["is_active"],
    });
  }
}

export async function writeCatalog<K extends keyof Rows>(
  entity: K,
  operation: Operation,
  id: string,
  patch: Partial<Rows[K]>,
  user: AdminUser,
  req: NextRequest,
  { initialStock, variantPriceIds, removedVariantIds = [] }: { initialStock?: number; variantPriceIds?: string[]; removedVariantIds?: string[] } = {},
): Promise<Rows[K] | null> {
  const actor = staffAuditActor(req, user);
  const client = getServerSupabase();
  if (client) {
    const stock = initialStock === undefined ? null : {
      productId: id, storeId: FLAGSHIP_STORE_ID, newStockOnHand: initialStock, expectedStock: 0, reasonCode: "RESTOCK",
    };
    const { data, error } = await client.rpc(...staffRpcCall("write_staff_catalog", {
      p_entity: entity, p_operation: operation, p_id: id,
      p_patch: { ...patch, ...(variantPriceIds && { variantPriceIds }), ...(removedVariantIds.length && { removedVariantIds }) }, p_stock: stock,
    }, actor));
    if (error?.code === "PT409" && [parentStockConflict, variantStockConflict].includes(error.message)) throw new StockAdjustmentError(error.message, 409);
    if (error?.code === "PT422") throw new AdminInputError("price", error.message);
    if (error) throw new DatabaseError("writeCatalog", entity, error.code);
    if (!data) return null;
    return (entity === "product" ? normalizeProduct(data) : data) as Rows[K];
  }

  return demoTransaction(async () => {
    const repository = repositories[entity];
    const before = operation === "create" ? null : await repository.findById(id);
    if (operation !== "create" && !before) return null;

    const { variations, ...productFields } = entity === "product" ? patch as Partial<Product> : { variations: undefined, ...patch };
    const categoryId = entity === "product" ? (patch as Partial<Product>).category_id : null;
    if (categoryId && !await db.categories.findById(categoryId)) throw new DatabaseError("writeCatalog", "products", "23503");
    const fields = productFields as Partial<Rows[K]>;
    if (entity === "product" && operation !== "delete") {
      const previous = before as Product | null;
      const next = { ...previous, ...fields } as Product;
      if (!previous || next.retail_price !== previous.retail_price || next.sale_price !== previous.sale_price || next.is_active !== previous.is_active) {
        checkPublishedPrice(next.is_active !== false, next.retail_price, next.sale_price, "product");
      }
    }
    let after: Rows[keyof Rows] | null = null;
    if (operation === "delete") {
      if (!await repository.delete(id)) return null;
    } else if (operation === "create") {
      after = await repository.create({ ...(entity === "product" && { created_at: new Date().toISOString() }), ...fields, id });
    } else {
      const productSpecPatch = entity === "product" && (patch as Partial<Product>).specs;
      const updates = productSpecPatch ? { ...fields, specs: { ...(before as Product).specs, ...productSpecPatch } } : fields;
      after = await repository.update(id, updates);
      if (!after) return null;
    }
    if (initialStock !== undefined) {
      await adjustStock({ productId: id, newStockOnHand: initialStock, expectedStock: 0, reasonCode: "RESTOCK" }, user, req);
    }
    if (variations?.length || removedVariantIds.length) await saveDemoVariants(id, variations ?? [], removedVariantIds, variantPriceIds, actor);
    if (entity === "product" && after && removedVariantIds.length) {
      const legacy = (after as Product).specs?.variations;
      if (Array.isArray(legacy)) {
        const remaining = legacy.filter(entry => !removedVariantIds.includes(entry.id));
        if (remaining.length !== legacy.length) {
          after = await db.products.update(id, { variations: remaining });
        }
      }
    }
    const oldRecord = before as Record<string, unknown> | null;
    const newRecord = after as Record<string, unknown> | null;
    const changed = oldRecord && newRecord ? Object.keys(patch)
      .filter(key => key !== "updated_at" && JSON.stringify(oldRecord[key]) !== JSON.stringify(newRecord[key])).sort() : [];
    if (operation !== "update" || changed.length) {
      const action = { create: "CREATED", update: "UPDATED", delete: "DELETED" }[operation];
      const snapshot = (record: Record<string, unknown> | null) => operation === "update" && record
        ? Object.fromEntries(changed.map(key => [key, record[key]]))
        : record;
      await db.auditLogs.log({
        ...auditIdentity(actor, user.role), action: `${entity.toUpperCase()}_${action}`, entity_type: entity, entity_id: id,
        before_state: snapshot(oldRecord), after_state: snapshot(newRecord), changed_fields: changed,
      });
    }
    return (after ?? before) as Rows[K];
  });
}
