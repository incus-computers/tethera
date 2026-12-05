import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { POST as createProduct, PUT as updateProduct } from "@/app/api/admin/products/route";
import { POST as createPromotion, PUT as updatePromotion } from "@/app/api/admin/promotions/route";
import { db } from "@/lib/db";
import { parseProductCsv, validateBulkCsvRows } from "@/lib/csv/productCsv";
import { fixtureCookie, staffRequest } from "./support/session";
import { POST as adjustInventory } from "@/app/api/admin/inventory/route";
import { GET as productDetail } from "@/app/api/products/[id]/route";
import { readBuilderCatalog } from "@/lib/builder/catalog";
import { saveBuildSnapshot } from "@/lib/builder/savedBuilds";
import { priceBasket } from "@/lib/checkout/catalog";
import { NextRequest } from "next/server";

const request = (area: "products" | "promotions", method: "POST" | "PUT", body: Record<string, unknown>) =>
  staffRequest(`http://localhost/api/admin/${area}`, {
    method, headers: { cookie: fixtureCookie("CATALOG_MANAGER") }, body: JSON.stringify(body),
  });

function productFields() {
  const sku = "QA-" + randomUUID();
  return { name: sku, sku, brand: "Fixture", retail_price: 1000, sale_price: 750, cost_price: 0, initial_stock: 0 };
}

const bundle = { buy_sku: "CPU-AAA", buy_quantity: 2, get_sku: "RAM-BBB", get_discount_percent: 25.5 };

describe("admin catalog and promotion validation", () => {
  it("creates a product with its sale price, zero cost and zero initial stock", async () => {
    const response = await createProduct(request("products", "POST", productFields()));
    expect(response.status).toBe(200);
    const { product } = await response.json();
    expect(product).toMatchObject({ retail_price: 1000, sale_price: 750, cost_price: 0, stock_on_hand: 0 });
    expect((await db.inventory.getByProductAndStore(product.id))?.stock_on_hand).toBe(0);
  });

  it("rejects invalid inputs and read-only columns before saving a product", async () => {
    for (const invalid of [{ retail_price: -1 }, { retail_price: 999.50 }, { retail_price: "1000" },
      { sale_price: 1100 }, { initial_stock: 0.5 }, { created_at: "2026-01-01" }, { specs: { shipping: {} } }]) {
      const fields = { ...productFields(), ...invalid };
      expect((await createProduct(request("products", "POST", fields))).status).toBe(400);
      expect(await db.products.findOne({ sku: fields.sku })).toBeNull();
    }
  });

  it("saves unpriced drafts and rejects zero prices on published products and variations", async () => {
    const fields = productFields();
    const rejected = await createProduct(request("products", "POST", { ...fields, sale_price: 0 }));
    expect(rejected.status).toBe(400);
    expect(await db.products.findOne({ sku: fields.sku })).toBeNull();

    const saved = await createProduct(request("products", "POST", {
      ...fields, retail_price: undefined, sale_price: null, is_active: false,
    }));
    expect(saved.status).toBe(200);
    const { product } = await saved.json();
    expect(product).toMatchObject({ retail_price: 0, is_active: false });
    const put = (patch: Record<string, unknown>) => updateProduct(request("products", "PUT", { id: product.id, ...patch }));
    expect((await put({ is_active: true })).status).toBe(400);
    expect((await put({ is_active: true, retail_price: 1000 })).status).toBe(200);
    expect((await put({ sale_price: 0 })).status).toBe(400);

    const variant = { id: randomUUID(), sku: fields.sku + "-V", name: "Black", price: 0, attributes: { Colour: "Black" } };
    expect((await put({ name: "Must roll back", variations: [variant] })).status).toBe(400);
    expect((await db.products.findById(product.id))?.name).toBe(fields.name);
    expect((await put({ variations: [{ ...variant, isActive: false }] })).status).toBe(200);
    expect((await put({ variations: [{ ...variant, isActive: true }] })).status).toBe(400);
    expect((await put({ variations: [{ ...variant, isActive: true, price: 1000 }] })).status).toBe(200);
  });

  it("checks a product price patch against the saved sale and keeps inventory separate", async () => {
    const { product } = await (await createProduct(request("products", "POST", productFields()))).json();
    const put = (fields: Record<string, unknown>) => updateProduct(request("products", "PUT", { id: product.id, ...fields }));
    expect((await put({ retail_price: 500 })).status).toBe(400);
    expect((await put({ stock_on_hand: 4, name: "Uncommitted" })).status).toBe(400);
    expect((await db.inventory.getByProductAndStore(product.id))?.stock_on_hand).toBe(0);
    expect((await db.products.findById(product.id))?.retail_price).toBe(1000);
    expect((await put({ retail_price: 500, sale_price: null })).status).toBe(200);
  });

  it("uses saved specs and canonical variant SKU, price and stock across the storefront, builder and checkout", async () => {
    const fields = productFields();
    const created = await createProduct(request("products", "POST", { ...fields, category_slug: "ram",
      specs: { ram_type: "ddr-5", memory_type: "DIMM", speed: "6000 MT/s" } }));
    expect(created.status).toBe(200);
    const { product } = await created.json();
    const variant = { id: randomUUID(), name: "32 GB", sku: `${fields.sku}-32`, price: 2000, salePrice: 1700,
      attributes: { Capacity: "32 GB" }, barcode: "0123456789012", revision: "Rev 1.1", stockCount: 50 };
    const put = (body: Record<string, unknown>) => updateProduct(request("products", "PUT", { id: product.id, ...body }));
    const detail = async () => (await productDetail(new NextRequest(`http://localhost/api/products/${product.id}`),
      { params: Promise.resolve({ id: product.id }) })).json();
    const update = await put({ variations: [variant] });
    expect(update.status).toBe(200);
    expect((await update.json()).product.variations[0]).toMatchObject({ id: variant.id, barcode: variant.barcode, stockCount: 0 });
    const adjust = (newStockOnHand: number) => adjustInventory(staffRequest("http://localhost/api/admin/inventory", {
      method: "POST", headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
      body: JSON.stringify({ productId: product.id, variantId: variant.id, newStockOnHand, reasonCode: "MANUAL_AUDIT" }),
    }));
    expect((await adjust(3)).status).toBe(200);
    const revised = { ...variant, price: 1950, salePrice: 1650, revision: "Rev 1.2", stockCount: 0 };
    expect((await put({ variations: [revised] })).status).toBe(200);
    const { product: listed } = await detail();
    expect(listed.specs).toMatchObject({ ramType: "DDR5", memoryType: "Desktop Memory", speed: "6000 MT/s" });
    expect(listed.variations[0]).toMatchObject({ sku: variant.sku, revision: revised.revision, stockCount: 3, salePrice: 1650 });
    expect(listed.variations[0]).not.toHaveProperty("barcode");
    const candidate = (await readBuilderCatalog()).find(part => part.variationId === variant.id);
    expect(candidate).toMatchObject({ price: 1650, stockCount: 3, specs: { ramType: "DDR5" } });
    expect(await saveBuildSnapshot({ parts: { ram: candidate!.id }, serviceId: "srv-standard" })).toMatch(/^INC-/);
    const basket = { items: [{ productId: product.id, variantId: variant.id, quantity: 2 }], builds: [], address: null };
    expect((await priceBasket(basket)).subtotal).toBe(3300);
    expect((await put({ name: "Should roll back", removedVariantIds: [variant.id] })).status).toBe(409);
    expect((await db.products.findById(product.id))?.name).toBe(fields.name);
    expect((await adjust(0)).status).toBe(200);
    expect((await put({ removedVariantIds: [variant.id] })).status).toBe(200);
    expect((await detail()).product).toMatchObject({ inStock: false, variations: [] });
    await expect(priceBasket(basket)).rejects.toMatchObject({ status: 409 });
  });

  it("supports grouped rupiah in CSV and rejects invalid optional prices", () => {
    const csv = 'sku,name,category,retail_price,sale_price,cost_price\nFIXTURE,Sample,CPU,Rp 1.000,0,0';
    const valid = validateBulkCsvRows(parseProductCsv(csv).rows, new Set());
    expect(valid.isValid).toBe(true);
    expect(valid.preview[0]).toMatchObject({ retailPrice: 1000, salePrice: 0, costPrice: 0 });
    for (const price of ["4.25", "junk123", "-10", "2000"]) {
      const invalid = validateBulkCsvRows(parseProductCsv(csv.replace("1.000,0,0", `1.000,${price},0`)).rows, new Set());
      expect(invalid.errors).toEqual([expect.objectContaining({ rowNumber: 2, field: "sale_price" })]);
    }
  });

  it("accepts a complete bundle, mirrors schedules and respects zero usage limits", async () => {
    const response = await createPromotion(request("promotions", "POST", {
      code: "bundle-" + randomUUID(), title: "Fixture", discount_type: "buy_x_get_y", buy_x_get_y: bundle,
      starts_at: "2027-02-01", ends_at: "2027-02-01", usage_limit: 0, max_uses_per_user: 0,
    }));
    expect(response.status).toBe(200);
    const { promotion } = await response.json();
    expect(promotion).toMatchObject({
      buy_x_get_y: bundle, usage_limit: 0, max_global_uses: 0, max_uses_per_user: 0,
      starts_at: "2027-01-31T17:00:00.000Z", start_date: "2027-01-31T17:00:00.000Z",
      ends_at: "2027-02-01T16:59:59.999Z", end_date: "2027-02-01T16:59:59.999Z",
    });
    const cleared = await updatePromotion(request("promotions", "PUT", { id: promotion.id, usage_limit: null }));
    expect((await cleared.json()).promotion).toMatchObject({ usage_limit: null, max_global_uses: null });
  });

  it("rejects incomplete bundles, invalid dates, caps, and counter changes", async () => {
    for (const invalid of [{ discount_type: "buy_x_get_y" }, { discount_type: "buy_x_get_y", buy_x_get_y: { ...bundle, buy_quantity: 0 } },
      { discount_value: 100.01 }, { discount_value: 2.125 }, { max_global_uses: -1 }, { usage_count: 30 },
      { starts_at: "2027-02-30" }, { starts_at: "2027-02-02", ends_at: "2027-02-01" }]) {
      const response = await createPromotion(request("promotions", "POST", {
        code: randomUUID(), title: "Fixture", discount_type: "percentage", discount_value: 10, ...invalid,
      }));
      expect(response.status).toBe(400);
    }
  });

  it("rejects a partial promotion edit that would invalidate the stored rule", async () => {
    const { promotion } = await (await createPromotion(request("promotions", "POST", {
      code: randomUUID(), title: "Fixture", discount_type: "fixed_amount", discount_value: 1000,
      starts_at: "2027-02-01", ends_at: "2027-02-03",
    }))).json();
    for (const patch of [{ discount_type: "percentage" }, { ends_at: "2027-01-01" }, { total_discount_given: 50 }]) {
      expect((await updatePromotion(request("promotions", "PUT", { id: promotion.id, ...patch }))).status).toBe(400);
    }
    expect(await db.promotions.findById(promotion.id)).toMatchObject({ discount_type: "fixed_amount", discount_value: 1000 });
  });
});
