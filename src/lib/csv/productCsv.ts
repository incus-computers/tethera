import type { Category, PcBuilderSlot, Product, StoreInventory } from "../db/types";
import { AdminInputError, MAX_QUANTITY, rupiah } from "@/lib/admin/input";
import { checkSalePrice, MANAGED_PRODUCT_SPECS } from "@/lib/admin/productInput";
import { encodeCsvRow, needsSpreadsheetEscape, type CsvCell } from "./spreadsheetCsv";
import { PREBUILT_CATEGORY } from "@/lib/data/prebuiltComponents";
import { HARDWARE_CATEGORIES } from "@/lib/data/adminHardwareCategories";
import { categorySlugFromName } from "@/lib/data/productCategories";

const TEXT_ENCODING_COLUMN = "_incus_text_encoding";
const TEXT_ENCODING_VERSION = "apostrophe-v1";

export interface CsvRowError {
  rowNumber: number;
  sku: string;
  field: string;
  message: string;
}

export interface CsvImportPreviewItem {
  rowNumber: number;
  sku: string;
  parentSku?: string | null;
  name: string;
  variantName?: string | null;
  brand: string;
  brandProvided?: boolean;
  categorySlug: string;
  categoryName?: string;
  categoryId?: string;
  categorySlot?: PcBuilderSlot | null;
  retailPrice: number;
  salePrice?: number | null;
  costPrice?: number | null;
  stockOnHand?: number | null;
  stockDelta?: number | null;
  expectedStock?: number;
  status?: "ACTIVE" | "DRAFT" | "ARCHIVED";
  warrantyMonths?: number;
  description?: string | null;
  specs: Record<string, string>;
  isExistingProduct: boolean;
}

// Canonical category aliases dictionary
const CATEGORY_ALIASES: Record<string, string> = {
  cpu: "cpu",
  processor: "cpu",
  processors: "cpu",
  gpu: "gpu",
  vga: "gpu",
  "graphics card": "gpu",
  "graphics cards": "gpu",
  graphic: "gpu",
  motherboard: "motherboards",
  motherboards: "motherboards",
  mobo: "motherboards",
  ram: "ram",
  memory: "ram",
  "power supply": "power-supplies",
  "power supplies": "power-supplies",
  psu: "power-supplies",
  cooling: "cooling",
  cooler: "cooling",
  coolers: "cooling",
  aio: "cooling",
  case: "cases",
  cases: "cases",
  chassis: "cases",
  storage: "storage",
  ssd: "storage",
  hdd: "storage",
  "hard drive": "storage",
  "operating system": "operating-systems",
  "operating systems": "operating-systems",
  os: "operating-systems",
  peripheral: "peripherals",
  peripherals: "peripherals",
  headset: "peripherals",
  monitor: "monitors",
  monitors: "monitors",
  "other peripherals": "other-peripherals",
  "prebuilt systems": PREBUILT_CATEGORY,
};

const categoriesByAlias = new Map(Object.entries(CATEGORY_ALIASES).map(([name, slug]) => [categorySlugFromName(name), slug]));
const hardwareBySlug = new Map<string, (typeof HARDWARE_CATEGORIES)[number]>(HARDWARE_CATEGORIES.map(category => [category.slug, category]));
for (const category of HARDWARE_CATEGORIES) {
  categoriesByAlias.set(category.slug, category.slug);
  categoriesByAlias.set(categorySlugFromName(category.name), category.slug);
}

/**
 * Normalizes human-friendly category names to canonical database slugs
 */
export function normalizeCategory(input?: string | null): string | null {
  return input ? categoriesByAlias.get(categorySlugFromName(input)) ?? null : null;
}

/**
 * Robust RFC 4180 CSV line parser supporting quoted commas and escaped quotes
 */
export function parseCsvLine(line: string, delimiter = ","): string[] {
  const values: string[] = [];
  let cur = "";
  let inQuotes = false;
  let i = 0;

  while (i < line.length) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
        cur += '"';
        i += 2;
        continue;
      }
      inQuotes = !inQuotes;
      i++;
      continue;
    }

    if (char === delimiter && !inQuotes) {
      values.push(cur.trim());
      cur = "";
      i++;
      continue;
    }

    cur += char;
    i++;
  }

  values.push(cur.trim());
  return values;
}

/**
 * Parses full CSV text into headers and an array of record objects
 */
export function parseProductCsv(csvContent: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const lines: string[] = [];
  let start = 0;
  let inQuotes = false;
  for (let index = 0; index < csvContent.length; index++) {
    const character = csvContent[index];
    if (character === '"') {
      if (inQuotes && csvContent[index + 1] === '"') index++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && (character === "\r" || character === "\n")) {
      const record = csvContent.slice(start, index).trim();
      if (record) lines.push(record);
      if (character === "\r" && csvContent[index + 1] === "\n") index++;
      start = index + 1;
    }
  }
  const lastRecord = csvContent.slice(start).trim();
  if (lastRecord) lines.push(lastRecord);

  if (lines.length === 0) {
    return { headers: [], rows: [] };
  }

  if (inQuotes) throw new AdminInputError("csv", "The CSV contains an unclosed quote. Check the affected cell and export the file again.");

  const commaHeaders = parseCsvLine(lines[0]);
  const semicolonHeaders = parseCsvLine(lines[0], ";");
  const delimiter = semicolonHeaders.length > commaHeaders.length ? ";" : ",";
  const rawHeaders = delimiter === ";" ? semicolonHeaders : commaHeaders;
  const normalizedHeaders = rawHeaders.map(header => {
    const lower = header.toLowerCase().trim();
    return lower.startsWith("spec_") ? lower : lower.replace(/[\s-]+/g, "_");
  });
  const namedHeaders = normalizedHeaders.filter(Boolean);
  if (new Set(namedHeaders).size !== namedHeaders.length) {
    throw new AdminInputError("csv", "The CSV contains duplicate column names. Keep one column for each field.");
  }
  const encodingIndex = normalizedHeaders.indexOf(TEXT_ENCODING_COLUMN);
  const headers = normalizedHeaders.filter(header => header !== TEXT_ENCODING_COLUMN);

  const rows: Record<string, string>[] = [];

  for (let idx = 1; idx < lines.length; idx++) {
    const values = parseCsvLine(lines[idx], delimiter);
    if (values.slice(normalizedHeaders.length).some(Boolean)) {
      throw new AdminInputError("csv", `CSV row ${idx + 1} has more columns than the header. Put quotes around values that contain the column separator.`);
    }
    const row: Record<string, string> = {};
    const encoded = encodingIndex >= 0 && values[encodingIndex] === TEXT_ENCODING_VERSION;

    normalizedHeaders.forEach((header, colIndex) => {
      if (header === TEXT_ENCODING_COLUMN) return;
      const value = values[colIndex] ?? "";
      row[header] = encoded && value.startsWith("'") && needsSpreadsheetEscape(value.slice(1))
        ? value.slice(1).trim()
        : value;
    });

    rows.push(row);
  }

  return { headers, rows };
}

/**
 * Generates an empty sample starter CSV template for warehouse staff
 */
export function generateSampleCsvTemplate(): string {
  const headers = [
    "sku",
    "parent_sku",
    "name",
    "variant_name",
    "brand",
    "category",
    "retail_price",
    "sale_price",
    "cost_price",
    "stock_on_hand",
    "stock_delta",
    "status",
    "description",
    "warranty_months",
    "spec_socket",
    "spec_cores",
    "spec_boost_clock",
    "spec_tdp",
    "spec_form_factor",
    "spec_wattage",
    "spec_speed",
  ];

  const sampleRows = [
    [
      "CPU-AMD-9800X3D",
      "",
      "AMD Ryzen 7 9800X3D",
      "",
      "AMD",
      "CPU",
      8999000,
      "",
      7200000,
      25,
      "",
      "ACTIVE",
      "High-performance 8-core gaming processor with 3D V-Cache.",
      24,
      "AM5",
      "8 Cores / 16 Threads",
      "5.2 GHz",
      "120W",
      "",
      "",
      "",
    ],
    [
      "RAM-VEN-BLK-32",
      "",
      "Corsair Vengeance DDR5 Black 32GB",
      "",
      "Corsair",
      "RAM",
      2199000,
      "",
      1750000,
      15,
      "",
      "ACTIVE",
      "Low profile DDR5 desktop memory module.",
      24,
      "",
      "",
      "",
      "",
      "",
      "",
      "DDR5-6000",
    ],
    [
      "RAM-VEN-WHT-32",
      "",
      "Corsair Vengeance DDR5 White 32GB",
      "",
      "Corsair",
      "RAM",
      2299000,
      "",
      1800000,
      10,
      "",
      "ACTIVE",
      "Low profile DDR5 desktop memory module in pure white.",
      24,
      "",
      "",
      "",
      "",
      "",
      "",
      "DDR5-6000",
    ],
  ];

  return [encodeCsvRow(headers), ...sampleRows.map(encodeCsvRow)].join("\n") + "\n";
}

/**
 * Exports complete catalog products and inventory as a clean CSV string
 */
export function generateCatalogCsv(
  products: Product[],
  inventoryMap: Map<string, StoreInventory>
): string {
  // Collect all unique spec keys across all products
  const specKeySet = new Set<string>();
  products.forEach((p) => {
    if (p.specs && typeof p.specs === "object") {
      Object.keys(p.specs).forEach((k) => {
        if (!MANAGED_PRODUCT_SPECS.has(k) && ["string", "number", "boolean"].includes(typeof p.specs[k])) specKeySet.add(k);
      });
    }
  });

  const sortedSpecKeys = Array.from(specKeySet).sort();
  const specHeaders = sortedSpecKeys.map((k) => `spec_${k}`);

  const baseHeaders = [
    "sku",
    "parent_sku",
    "name",
    "variant_name",
    "brand",
    "category",
    "retail_price",
    "sale_price",
    "cost_price",
    "stock_on_hand",
    "stock_delta",
    "status",
    "description",
  ];

  const allHeaders = [...baseHeaders, "stock_expected", "warranty_months", ...specHeaders];
  const dataLines: string[] = [];
  let hasEscapedText = false;

  products.filter((prod) => prod.category_slug !== "pre-built-systems").forEach((prod) => {
    const inv = inventoryMap.get(prod.id);
    // Product CSVs cannot set a parent balance for products stocked by variant.
    const stockOnHand = prod.variations?.some(variant => variant.isActive !== false) ? "" : inv?.stock_on_hand ?? 0;
    const baseRow = [
      prod.sku,
      "",
      prod.name,
      "",
      prod.brand,
      prod.category_slug,
      prod.retail_price,
      prod.sale_price ?? "",
      prod.cost_price ?? "",
      stockOnHand,
      "", // stock_delta empty on export
      prod.is_active ? "ACTIVE" : "DRAFT",
      prod.description ?? "",
      stockOnHand,
      prod.warranty_months ?? "",
    ];

    const specValues = sortedSpecKeys.map((k): CsvCell => {
      const val = prod.specs?.[k];
      return typeof val === "string" || typeof val === "number" || typeof val === "boolean" ? val : "";
    });

    const row = [...baseRow, ...specValues];
    if (!hasEscapedText) hasEscapedText = row.some(value => typeof value === "string" && needsSpreadsheetEscape(value));
    dataLines.push(encodeCsvRow(row));
  });

  if (hasEscapedText) {
    // The marker lets the importer recover original text without guessing for third-party CSVs.
    allHeaders.push(TEXT_ENCODING_COLUMN);
  }
  const lines = hasEscapedText ? dataLines.map(line => `${line},${TEXT_ENCODING_VERSION}`) : dataLines;
  return [encodeCsvRow(allHeaders), ...lines].join("\n") + "\n";
}

/**
 * Strict All-or-Nothing pre-flight validator for bulk product CSV rows
 */
function csvRupiah(raw: string, field: string): number {
  const amount = raw.replace(/^rp\.?\s*/i, "");
  if (!/^\d+$/.test(amount) && !/^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(amount)) {
    throw new AdminInputError(field, `${field} must be a non-negative whole rupiah amount.`);
  }
  return rupiah(Number(amount.replace(/[.,]/g, "")), field);
}

function csvStockQuantity(raw: string, allowNegative = false): number | null {
  const text = raw.normalize("NFKC").replace(/[\u200B\uFEFF]/g, "").trim().replace(/^'\s*/, "");
  const negative = /^[-\u2212]/.test(text);
  if (negative && !allowNegative) return null;
  const unsigned = text.replace(/^[+\-\u2212]/, "");
  const grouped = unsigned.match(/^([1-9]\d{0,2}([., ])\d{3}(?:\2\d{3})*)(?:([.,])0+)?$/);
  const decimal = unsigned.match(/^(\d+)(?:[.,]0+)?$/);
  const digits = grouped && grouped[2] !== grouped[3] ? grouped[1].replace(/[., ]/g, "") : decimal?.[1];
  if (!digits) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value <= MAX_QUANTITY ? (negative ? -value : value) : null;
}

export function validateBulkCsvRows(
  rows: Record<string, any>[],
  existingSkus: Set<string>,
  categories: readonly Category[] = [],
): {
  isValid: boolean;
  errors: CsvRowError[];
  preview: CsvImportPreviewItem[];
} {
  const errors: CsvRowError[] = [];
  const preview: CsvImportPreviewItem[] = [];
  const seenSkusInBatch = new Set<string>();
  const categoriesBySlug = new Map(categories.map(category => [category.slug.toLowerCase(), category]));
  const categoryNameKey = (name: string) => name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const categoriesByName = new Map(categories.map(category => [categoryNameKey(category.name), category]));
  const categoriesByNormalizedName = new Map<string, Category | null>();
  for (const category of categories) {
    const key = categorySlugFromName(category.name);
    if (key) categoriesByNormalizedName.set(key, categoriesByNormalizedName.has(key) ? null : category);
  }

  rows.forEach((row, index) => {
    const rowNumber = index + 2; // +1 for 0-index, +1 for header row
    const sku = (row.sku || "").trim().toUpperCase();
    const name = (row.name || "").trim();
    const categoryRaw = (row.category || row.category_name || row.category_slug || "").trim();
    const retailPriceRaw = (row.retail_price || row.price || "").trim();
    const stockOnHandRaw = (row.stock_on_hand || row.on_hand || "").trim();
    const stockDeltaRaw = (row.stock_delta || "").trim();
    const expectedStockRaw = (row.stock_expected || "").trim();
    const parentSku = (row.parent_sku || "").trim().toUpperCase() || null;
    const variantName = (row.variant_name || "").trim() || null;

    // 1. Mandatory SKU Check
    if (!sku) {
      errors.push({
        rowNumber,
        sku: "UNKNOWN",
        field: "sku",
        message: `Row ${rowNumber}: 'sku' is required and cannot be blank.`,
      });
    } else if (seenSkusInBatch.has(sku)) {
      errors.push({
        rowNumber,
        sku,
        field: "sku",
        message: `Row ${rowNumber}: Duplicate SKU '${sku}' found within the uploaded CSV file.`,
      });
    } else {
      seenSkusInBatch.add(sku);
    }

    // 2. Mandatory Name Check
    if (!name) {
      errors.push({
        rowNumber,
        sku: sku || `ROW-${rowNumber}`,
        field: "name",
        message: `Row ${rowNumber}: 'name' is required.`,
      });
    }

    // 3. Category Validation
    const categoryText = categoryNameKey(categoryRaw);
    const categoryKey = categorySlugFromName(categoryRaw);
    const registeredCategory = categoriesBySlug.get(categoryText) ?? categoriesByName.get(categoryText)
      ?? categoriesBySlug.get(categoryKey) ?? categoriesByNormalizedName.get(categoryKey);
    const normalizedCat = registeredCategory?.slug ?? normalizeCategory(categoryRaw);
    const catalogCategory = normalizedCat ? categoriesBySlug.get(normalizedCat.toLowerCase()) : undefined;
    const hardwareCategory = normalizedCat ? hardwareBySlug.get(normalizedCat) : undefined;
    if (!normalizedCat || normalizedCat === PREBUILT_CATEGORY) {
      errors.push({
        rowNumber,
        sku: sku || `ROW-${rowNumber}`,
        field: "category",
        message: normalizedCat === PREBUILT_CATEGORY
          ? `Row ${rowNumber}: Use the product editor for prebuilt PCs so their individual components are preserved.`
          : `Row ${rowNumber}: Unrecognized category '${categoryRaw}'. Use a category from Products & Stock or add it there first.`,
      });
    }

    // 4. Retail Price Validation
    const readPrice = (raw: string, field: string) => {
      try {
        return csvRupiah(raw, field);
      } catch (error) {
        if (!(error instanceof AdminInputError)) throw error;
        errors.push({ rowNumber, sku: sku || `ROW-${rowNumber}`, field, message: `Row ${rowNumber}: ${error.message}` });
        return null;
      }
    };
    const retailPrice = readPrice(retailPriceRaw, "retail_price");
    const readOptionalPrice = (field: "sale_price" | "cost_price") => {
      const raw = (row[field] || "").trim();
      if (!raw) return undefined;
      return raw.toUpperCase() === "CLEAR" ? null : readPrice(raw, field);
    };
    const salePrice = readOptionalPrice("sale_price");
    const costPrice = readOptionalPrice("cost_price");
    if (retailPrice !== null) {
      try {
        checkSalePrice(retailPrice, salePrice);
      } catch (error) {
        if (!(error instanceof AdminInputError)) throw error;
        errors.push({ rowNumber, sku, field: error.field, message: `Row ${rowNumber}: ${error.message}` });
      }
    }

    // 5. Dual-Mode Stock Column Validation
    let stockOnHand: number | null = null;
    let stockDelta: number | null = null;

    if (stockOnHandRaw.length > 0 && stockDeltaRaw.length > 0) {
      errors.push({
        rowNumber,
        sku: sku || `ROW-${rowNumber}`,
        field: "stock_on_hand",
        message: `Row ${rowNumber}: You cannot specify both 'stock_on_hand' and 'stock_delta' on the same row. Provide one or the other.`,
      });
    } else {
      if (stockOnHandRaw.length > 0) {
        const val = csvStockQuantity(stockOnHandRaw);
        if (val === null) {
          errors.push({
            rowNumber,
            sku: sku || `ROW-${rowNumber}`,
            field: "stock_on_hand",
            message: `Row ${rowNumber}: Stock on hand must be a whole number from 0 to ${MAX_QUANTITY}. Read '${stockOnHandRaw}'.`,
          });
        } else {
          stockOnHand = val;
        }
      }

      if (stockDeltaRaw.length > 0) {
        const val = csvStockQuantity(stockDeltaRaw, true);
        if (val === null) {
          errors.push({
            rowNumber,
            sku: sku || `ROW-${rowNumber}`,
            field: "stock_delta",
            message: `Row ${rowNumber}: 'stock_delta' must be a valid integer. Got '${stockDeltaRaw}'.`,
          });
        } else {
          stockDelta = val;
        }
      }
    }

    let expectedStock: number | undefined;
    if (stockOnHand !== null && expectedStockRaw) {
      const value = csvStockQuantity(expectedStockRaw);
      if (value === null) {
        errors.push({
          rowNumber, sku, field: "stock_expected",
          message: `Row ${rowNumber}: 'stock_expected' must be a non-negative integer.`,
        });
      } else {
        expectedStock = value;
      }
    }

    // 6. Variant Integrity
    if (parentSku && !variantName) {
      errors.push({
        rowNumber,
        sku: sku || `ROW-${rowNumber}`,
        field: "variant_name",
        message: `Row ${rowNumber}: Row has 'parent_sku' ('${parentSku}') but is missing 'variant_name'. Specify the variant label (e.g. 'Black 32GB').`,
      });
    }

    // 7. Extract dynamic prefixed spec_* columns
    const specs: Record<string, string> = {};
    Object.keys(row).forEach((header) => {
      if (header.startsWith("spec_")) {
        const specKey = header.replace(/^spec_/, "").trim();
        const specVal = row[header].trim();
        if (["__proto__", "constructor", "prototype"].includes(specKey)) {
          errors.push({ rowNumber, sku, field: header, message: `Row ${rowNumber}: Invalid specification key.` });
        } else if (specKey && specVal && !MANAGED_PRODUCT_SPECS.has(specKey)) {
          specs[specKey] = specVal;
        }
      }
    });

    const statusRaw = (row.status || "").trim().toUpperCase();
    if (statusRaw && !["ACTIVE", "DRAFT", "ARCHIVED"].includes(statusRaw)) {
      errors.push({ rowNumber, sku, field: "status", message: `Row ${rowNumber}: Use ACTIVE, DRAFT, or ARCHIVED.` });
    }
    const status = statusRaw === "ACTIVE" || statusRaw === "DRAFT" || statusRaw === "ARCHIVED" ? statusRaw : undefined;
    const warrantyRaw = (row.warranty_months || "").trim();
    const warrantyMonths = warrantyRaw ? csvStockQuantity(warrantyRaw) : undefined;
    if (warrantyMonths === null) {
      errors.push({ rowNumber, sku, field: "warranty_months", message: `Row ${rowNumber}: Warranty months must be a non-negative whole number. Use 0 for no warranty.` });
    }

    preview.push({
      rowNumber,
      sku,
      parentSku,
      name,
      variantName,
      brand: row.brand?.trim() || "Incus",
      brandProvided: Boolean(row.brand?.trim()),
      categorySlug: normalizedCat || "components",
      categoryName: hardwareCategory?.name ?? catalogCategory?.name ?? normalizedCat ?? undefined,
      ...(catalogCategory && { categoryId: catalogCategory.id }),
      categorySlot: hardwareCategory ? hardwareCategory.slot : catalogCategory ? catalogCategory.pc_builder_slot ?? null : undefined,
      retailPrice: retailPrice ?? 0,
      salePrice,
      costPrice,
      stockOnHand,
      stockDelta,
      expectedStock,
      status,
      warrantyMonths: warrantyMonths ?? undefined,
      description: (row.description || "").trim() || null,
      specs,
      isExistingProduct: existingSkus.has(sku),
    });
  });

  return {
    isValid: errors.length === 0,
    errors,
    preview,
  };
}
