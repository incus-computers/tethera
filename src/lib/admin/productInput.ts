import type { PcBuilderSlot, Product, ProductSpecs, ProductVariation } from "@/lib/db/types";
import { HARDWARE_SPEC_FIELDS, hardwareSpecValue } from "@/lib/data/hardwareSpecs";
import { AdminInputError, boolean, inputObject, MAX_QUANTITY, readFields, rupiah, text, wholeNumber } from "./input";

const SLOT_BY_CATEGORY: Record<string, PcBuilderSlot> = {
  cpu: "cpu", processors: "cpu", gpu: "gpu", "graphics-cards": "gpu", motherboards: "motherboard",
  cooling: "cooler", ram: "ram", memory: "ram", storage: "storage_primary", psu: "psu",
  "power-supplies": "psu", case: "case", cases: "case", "operating-systems": "os",
};
const SLOTS: ReadonlySet<string> = new Set<PcBuilderSlot>([
  ...Object.values(SLOT_BY_CATEGORY), "storage_secondary", "service", "mouse", "keyboard",
  "headphones", "mousepad", "other_peripherals",
]);
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export const MANAGED_PRODUCT_SPECS = new Set(["shipping", "assembled_shipping", "variations"]);

export function checkSalePrice(retail: number, sale: number | null | undefined, field = "sale_price") {
  if (sale != null && sale > retail) throw new AdminInputError(field, `${field} cannot exceed the regular price.`);
}

export function checkPublishedPrice(active: boolean, retail: number, sale: number | null | undefined, item: "product" | "variation") {
  if (active && (sale ?? retail) <= 0) {
    throw new AdminInputError("price", `Set a selling price above Rp 0 before publishing this ${item}.`);
  }
}

function quantity(value: unknown, field: string) {
  return wholeNumber(value, field, MAX_QUANTITY);
}

function keyText(value: unknown, field: string) {
  return text(value, field, 160);
}

function imageUrl(value: unknown, field: string) {
  const link = text(value, field, 2048);
  try {
    if (/[\s\\\u0000-\u001f]/.test(link)) throw new Error();
    if (/^\/(?!\/)/.test(link)) return link;
    const url = new URL(link);
    if (url.protocol === "https:" && !url.username && !url.password) return link;
  } catch { /* Invalid image link. */ }
  throw new AdminInputError(field, "Images must use an HTTPS URL or a local path.");
}

function readSpecs(value: unknown): ProductSpecs {
  const specs = inputObject(value, "Specifications");
  for (const key of Object.keys(specs)) {
    if (MANAGED_PRODUCT_SPECS.has(key)) {
      throw new AdminInputError(key, "Use the dedicated shipping or variation fields to change these details.");
    }
  }
  function validateJson(entry: unknown, depth: number) {
    if (depth > 12) throw new AdminInputError("specs", "Specifications are nested too deeply.");
    if (entry == null || typeof entry === "string" || typeof entry === "boolean" || (typeof entry === "number" && Number.isFinite(entry))) return;
    if (Array.isArray(entry)) {
      entry.forEach(item => validateJson(item, depth + 1));
      return;
    }
    for (const [key, nested] of Object.entries(inputObject(entry, "Specifications"))) {
      if (UNSAFE_KEYS.has(key) || key.includes("\0")) throw new AdminInputError("specs", "Invalid specification key.");
      validateJson(nested, depth + 1);
    }
  }
  validateJson(specs, 0);
  for (const field of HARDWARE_SPEC_FIELDS) {
    for (const key of [field.key, ...(field.aliases ?? [])]) {
      if (!Object.hasOwn(specs, key)) continue;
      const raw = specs[key];
      const value = raw === null ? null : hardwareSpecValue(field, raw);
      // Existing keyboard layouts share this field with motherboard sizes.
      if (value === undefined && field.key === "formFactor" && typeof raw === "string" && raw.trim() && raw.length <= 120) continue;
      if (value === undefined) throw new AdminInputError(key, `Enter a valid ${field.label.toLowerCase()}.`);
      specs[field.key] = value;
      if (key !== field.key) delete specs[key];
      break;
    }
  }
  return specs;
}

function readVariations(value: unknown): ProductVariation[] {
  if (!Array.isArray(value) || value.length > 100) throw new AdminInputError("variations", "Supply up to 100 variations.");
  const ids = new Set<string>(), skus = new Set<string>();
  return value.map(entry => {
    const variation = readFields(entry, {
      id: (v, f) => {
        const id = text(v, f, 100);
        if (/[:,]/.test(id)) throw new AdminInputError(f, "Enter a valid variation ID.");
        return id;
      },
      productId: keyText, sku: keyText, name: (v, f) => text(v, f, 200),
      revision: (v, f) => v === null ? null : text(v, f, 80),
      barcode: (v, f) => {
        if (v === null) return null;
        const code = text(v, f, 13);
        if (!/^(?:\d{8}|\d{12,13})$/.test(code)) throw new AdminInputError(f, "Enter an 8-, 12-, or 13-digit product barcode.");
        return code;
      },
      price: rupiah, originalPrice: rupiah, salePrice: rupiah, stockCount: quantity,
      isActive: boolean, image: imageUrl,
      attributes: (v) => Object.fromEntries(Object.entries(inputObject(v, "Variation attributes")).map(([key, value]) => {
        const attribute = text(key, "Attribute name", 100);
        if (UNSAFE_KEYS.has(attribute)) throw new AdminInputError("attributes", "Invalid variation attribute name.");
        return [attribute, text(value, "Attribute value", 200)];
      })),
    }, "Variation");
    const { id, name, price, sku, attributes, originalPrice, salePrice } = variation;
    if (!id || !sku || !name || price === undefined || !attributes || Object.keys(attributes).length === 0) {
      throw new AdminInputError("variations", "Each variation needs an ID, SKU, name, price and at least one attribute.");
    }
    if (ids.has(id) || (sku && skus.has(sku.toUpperCase()))) throw new AdminInputError("variations", "Variation IDs and SKUs must be unique.");
    ids.add(id);
    if (sku) skus.add(sku.toUpperCase());
    checkSalePrice(price, salePrice, "Variation sale price");
    if (originalPrice !== undefined) checkSalePrice(originalPrice, price, "Variation price");
    return { ...variation, id, name, price, attributes, productId: variation.productId ?? "", stockCount: variation.stockCount ?? 0 };
  });
}

export function readProductFields(value: unknown) {
  return readFields(value, {
    sku: keyText, barcode: (v, f) => v === null ? null : keyText(v, f),
    name: (v, f) => text(v, f, 200), brand: (v, f) => text(v, f, 120),
    description: (v, f) => v === null ? null : text(v, f, 30000, false),
    category_id: (v, f) => v === null ? null : keyText(v, f),
    category_slug: (v, f) => {
      const slug = text(v, f, 80).toLowerCase();
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new AdminInputError(f, "Choose a valid category.");
      return slug;
    },
    retail_price: rupiah, sale_price: (v, f) => v === null ? null : rupiah(v, f),
    cost_price: (v, f) => v === null ? null : rupiah(v, f),
    images: (v, f) => {
      if (!Array.isArray(v) || v.length > 30) throw new AdminInputError(f, "Supply up to 30 product images.");
      return v.map(entry => imageUrl(entry, f));
    },
    specs: readSpecs, variations: readVariations, warranty_months: quantity, is_active: boolean, serial_tracking_enabled: boolean,
    pc_builder_slot: (v, f) => {
      if (v === null) return null;
      const slot = v === "storage" ? "storage_primary" : text(v, f, 40);
      if (!SLOTS.has(slot)) throw new AdminInputError(f, "Choose a valid PC Builder slot.");
      return slot as PcBuilderSlot;
    },
  });
}

export function readProductCreation(input: unknown) {
  const { initial_stock, ...raw } = inputObject(input, "Product");
  const fields = readProductFields(raw);
  const { name, brand, sku } = fields;
  const retail_price = fields.retail_price ?? (fields.is_active === false ? 0 : undefined);
  if (!name || !brand || !sku || retail_price === undefined) {
    throw new AdminInputError("product", "Product name, brand, SKU, and retail price are required.");
  }
  checkSalePrice(retail_price, fields.sale_price);
  checkPublishedPrice(fields.is_active !== false, retail_price, fields.sale_price, "product");
  return { fields: { ...fields, name, brand, sku, retail_price },
    initialStock: initial_stock === undefined ? (fields.is_active === false || fields.variations?.length ? 0 : 10) : quantity(initial_stock, "initial_stock") };
}

export function productSlot(fields: Partial<Product>) {
  return fields.pc_builder_slot === undefined && fields.category_slug &&
    Object.prototype.hasOwnProperty.call(SLOT_BY_CATEGORY, fields.category_slug)
    ? SLOT_BY_CATEGORY[fields.category_slug]
    : fields.pc_builder_slot;
}
