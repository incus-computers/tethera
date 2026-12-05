import { fixtureCookie, staffRequest } from "./support/session";
// @ts-ignore
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  normalizeCategory,
  parseProductCsv,
  generateCatalogCsv,
  generateSampleCsvTemplate,
  validateBulkCsvRows,
} from "@/lib/csv/productCsv";
import { encodeCsvCell, encodeCsvRow } from "@/lib/csv/spreadsheetCsv";
import type { Product } from "@/lib/db/types";

describe("P2.1 Bulk Catalog CSV Engine", () => {
  describe("Category Normalization", () => {
    it("maps common human friendly names to canonical internal slugs", () => {
      expect(normalizeCategory("CPU")).toBe("cpu");
      expect(normalizeCategory("Processor")).toBe("cpu");
      expect(normalizeCategory("GPU")).toBe("gpu");
      expect(normalizeCategory("Graphics Card")).toBe("gpu");
      expect(normalizeCategory("VGA")).toBe("gpu");
      expect(normalizeCategory("Motherboard")).toBe("motherboards");
      expect(normalizeCategory("Mobo")).toBe("motherboards");
      expect(normalizeCategory("RAM")).toBe("ram");
      expect(normalizeCategory("Memory")).toBe("ram");
      expect(normalizeCategory("Power Supply")).toBe("power-supplies");
      expect(normalizeCategory("PSU")).toBe("power-supplies");
      expect(normalizeCategory("Cooler")).toBe("cooling");
      expect(normalizeCategory("AIO")).toBe("cooling");
      expect(normalizeCategory("Case")).toBe("cases");
      expect(normalizeCategory("Chassis")).toBe("cases");
      expect(normalizeCategory("SSD")).toBe("storage");
      expect(normalizeCategory("Storage")).toBe("storage");
      expect(normalizeCategory("Operating System")).toBe("operating-systems");
    });

    it("returns null for unrecognized category names", () => {
      expect(normalizeCategory("Random Widgets")).toBeNull();
      expect(normalizeCategory("")).toBeNull();
    });
  });

  describe("CSV Serializer and Parser", () => {
    it("escapes spreadsheet text prefixes, including whitespace and full-width characters", () => {
      for (const label of ["=label", "+label", "-label", "@label", "  =label", "\u200B+label",
        "   \tlabel", "\rlabel", "\nlabel", "\0label", " ＝label", "＋label", "－label", "＠label"]) {
        expect(encodeCsvCell(label)).toBe(`"'${label}"`);
      }
      expect(encodeCsvRow([-1200, 0, 15.5, "-1200", null, undefined])).toBe("-1200,0,15.5,\"'-1200\",,");
      expect(encodeCsvRow(['Label, part; name', 'A "quoted" label', 'First line\r\nSecond line']))
        .toBe('"Label, part; name","A ""quoted"" label","First line\r\nSecond line"');
    });

    it("round-trips protected catalog values, newlines and dynamically named columns", () => {
      const fixture: Product = {
        id: "part", slug: "part", sku: "-SKU", name: "  +Product name", brand: "'Brand",
        category_slug: "cpu", retail_price: 125000, cost_price: 70000, images: [], warranty_months: 24, is_active: true,
        description: 'First line, "quoted"; text\r\nSecond line # updated',
        specs: { 'label, "series"': "  @config", weight: 12 },
      };
      const csv = generateCatalogCsv([fixture], new Map());
      expect(csv).toContain(',"spec_label, ""series""",spec_weight,_incus_text_encoding');
      expect(csv).toContain(`"'-SKU",,"'  +Product name",,"''Brand",cpu,125000,,70000,0`);
      expect(csv).toContain(",12,apostrophe-v1");
      expect(parseProductCsv(csv).rows).toMatchObject([{
        sku: "-SKU", name: "+Product name", brand: "'Brand", description: fixture.description,
        'spec_label, "series"': "@config", spec_weight: "12",
      }]);
      expect(validateBulkCsvRows(parseProductCsv(csv).rows, new Set(["-SKU"])).preview[0])
        .toMatchObject({ sku: "-SKU", isExistingProduct: true, retailPrice: 125000 });
    });

    it("preserves original apostrophes in third-party and legacy CSV imports", () => {
      expect(parseProductCsv("sku,name\r\nPART,'+Display label\r\n").rows)
        .toEqual([{ sku: "PART", name: "'+Display label" }]);
    });

    it("generates a valid sample CSV starter template with prefixed spec columns", () => {
      const template = generateSampleCsvTemplate();
      expect(template).toContain("sku,parent_sku,name,variant_name,brand,category,retail_price,sale_price,cost_price,stock_on_hand,stock_delta,status,description");
      expect(template).toContain("spec_socket");
      expect(template).toContain("spec_cores");
      const validation = validateBulkCsvRows(parseProductCsv(template).rows, new Set());
      expect(validation.errors).toEqual([]);
      expect(validation.preview.every(row => !row.parentSku && row.warrantyMonths === 24)).toBe(true);
    });

    it("parses CSV rows handling quoted text and whitespace", () => {
      const rawCsv = `sku,parent_sku,name,variant_name,brand,category,retail_price,sale_price,cost_price,stock_on_hand,stock_delta,status,description,spec_socket,spec_cores
CPU-AMD-9800X3D,,AMD Ryzen 7 9800X3D,,AMD,CPU,8999000,,7200000,25,,ACTIVE,"High performance 8-core gaming processor, with 3D V-Cache.",AM5,8 Cores
`;
      const parsed = parseProductCsv(rawCsv);
      expect(parsed.rows.length).toBe(1);
      const row = parsed.rows[0];
      expect(row.sku).toBe("CPU-AMD-9800X3D");
      expect(row.name).toBe("AMD Ryzen 7 9800X3D");
      expect(row.category).toBe("CPU");
      expect(row.spec_socket).toBe("AM5");
      expect(row.spec_cores).toBe("8 Cores");
      expect(row.description).toContain("with 3D V-Cache.");
    });
  });

  describe("All-or-Nothing Pre-Flight Validator", () => {
    it("imports whole stock quantities from spreadsheet formatting and human-readable headers", () => {
      const csv = [
        "SKU;Name;Category Name;Retail Price;Stock On Hand",
        "A;Power supply;Power Supplies (PSU);100000;12.0",
        "B;SSD;Solid State Storage (SSD);100000;12,00",
        "C;Case;PC Cases / Chassis;100000;1.234,00",
        "D;Mouse;Mice;100000;+1\u202f234",
        "E;Mousepad;Mousepads;100000;'0",
      ].join("\r\n");
      const { errors, preview } = validateBulkCsvRows(parseProductCsv(csv).rows, new Set());
      expect(errors).toEqual([]);
      expect(preview[0].brand).toBe("Incus");
      expect(preview.map(({ stockOnHand, categorySlug }) => [stockOnHand, categorySlug])).toEqual([
        [12, "power-supplies"], [12, "storage"], [1234, "cases"], [1234, "mouse"], [0, "mousepad"],
      ]);
    });

    it("keeps stock validation and prevents extra CSV columns from shifting inventory values", () => {
      const headers = "sku,name,category,retail_price,stock_on_hand\n";
      const row = "TEST,Processor,Processors (CPUs),100000,";
      const validate = (input: string) => validateBulkCsvRows(parseProductCsv(headers + row + input).rows, new Set());
      expect(validate('"1,250"').preview[0].stockOnHand).toBe(1250);
      for (const value of ["-1", "12.5", "0.001", "2147483648", "NaN"]) {
        expect(validate(value).errors[0]).toMatchObject({ field: "stock_on_hand" });
      }
      expect(() => validate("1,250")).toThrow("CSV row 2 has more columns than the header");
    });

    it("matches registered categories by name or slug and rejects unregistered ones", () => {
      const category = { id: "cat-network-adapters", slug: "network-adapters", name: "Network Adapters", sort_order: 100, pc_builder_slot: null };
      const row = { sku: "ADAPTER", name: "USB Network Adapter", retail_price: "150000" };
      const result = validateBulkCsvRows([
        { ...row, category: category.name },
        { ...row, sku: "ADAPTER-2", category: category.slug },
        { ...row, sku: "ADAPTER-3", category: "Network / Adapters" },
      ], new Set(), [category]);
      expect(result.isValid).toBe(true);
      expect(result.preview.map(({ categoryId, categorySlug, categorySlot }) => ({ categoryId, categorySlug, categorySlot })))
        .toEqual(Array(3).fill({ categoryId: category.id, categorySlug: category.slug, categorySlot: null }));
      expect(validateBulkCsvRows([{ ...row, category: category.slug }], new Set()).errors[0]).toMatchObject({ field: "category" });
    });

    it("passes validation for valid hardware rows with spec columns", () => {
      const rows = [
        {
          sku: "CPU-9800X3D",
          name: "Ryzen 7 9800X3D",
          brand: "AMD",
          category: "CPU",
          retail_price: "8999000",
          stock_on_hand: "20",
          spec_socket: "AM5",
        },
        {
          sku: "RAM-VEN-32",
          name: "Corsair Vengeance 32GB",
          brand: "Corsair",
          category: "RAM",
          retail_price: "2199000",
          stock_delta: "10",
          spec_speed: "DDR5-6000",
        },
      ];

      const validation = validateBulkCsvRows(rows, new Set(["CPU-9800X3D"]));
      expect(validation.isValid).toBe(true);
      expect(validation.errors.length).toBe(0);
      expect(validation.preview.length).toBe(2);
      expect(validation.preview[0].isExistingProduct).toBe(true);
      expect(validation.preview[0].specs.socket).toBe("AM5");
      expect(validation.preview[1].isExistingProduct).toBe(false);
      expect(validation.preview[1].stockDelta).toBe(10);
    });

    it("fails validation if any row has missing required fields or invalid prices", () => {
      const rows = [
        {
          sku: "VALID-SKU-1",
          name: "Valid Hardware",
          category: "CPU",
          retail_price: "5000000",
        },
        {
          sku: "", // Missing SKU
          name: "Missing SKU Product",
          category: "GPU",
          retail_price: "12000000",
        },
        {
          sku: "BAD-PRICE",
          name: "Bad Price Item",
          category: "RAM",
          retail_price: "-50000", // Negative price
        },
      ];

      const validation = validateBulkCsvRows(rows, new Set());
      expect(validation.isValid).toBe(false);
      expect(validation.errors.length).toBe(2);
      expect(validation.errors.some((e) => e.rowNumber === 3 && e.field === "sku")).toBe(true);
      expect(validation.errors.some((e) => e.rowNumber === 4 && e.field === "retail_price")).toBe(true);
    });

    it("rejects duplicate SKUs present within the same CSV upload batch", () => {
      const rows = [
        { sku: "DUPLICATE-SKU", name: "Product A", category: "CPU", retail_price: "1000000" },
        { sku: "DUPLICATE-SKU", name: "Product B", category: "CPU", retail_price: "2000000" },
      ];

      const validation = validateBulkCsvRows(rows, new Set());
      expect(validation.isValid).toBe(false);
      expect(validation.errors.some((e) => e.message.includes("Duplicate SKU"))).toBe(true);
    });

    it("rejects rows with conflicting stock columns or invalid numbers", () => {
      const rows = [
        {
          sku: "CONFLICT-STOCK",
          name: "Conflicting Stock Item",
          category: "PSU",
          retail_price: "1500000",
          stock_on_hand: "15",
          stock_delta: "5", // Specifying both conflicting columns is invalid
        },
      ];

      const validation = validateBulkCsvRows(rows, new Set());
      expect(validation.isValid).toBe(false);
      expect(validation.errors[0].message).toContain("both 'stock_on_hand' and 'stock_delta'");
    });

    it("enforces variant integrity requiring variant_name when parent_sku is supplied", () => {
      const rows = [
        {
          sku: "VAR-ROW-1",
          parent_sku: "PARENT-01",
          name: "Parent Product",
          variant_name: "", // Missing variant name
          category: "RAM",
          retail_price: "2000000",
        },
      ];

      const validation = validateBulkCsvRows(rows, new Set());
      expect(validation.isValid).toBe(false);
      expect(validation.errors[0].field).toBe("variant_name");
    });
  });

  describe("Bulk Export API Endpoint (/api/admin/products/bulk/export)", () => {
    it("blocks unauthenticated requests with 401 Unauthorized", async () => {
      const { GET: exportGET } = await import("@/app/api/admin/products/bulk/export/route");
      const { NextRequest } = await import("next/server");
      const req = new NextRequest("http://localhost:3000/api/admin/products/bulk/export");
      const res = await exportGET(req);
      expect(res.status).toBe(401);
    });

    it("allows CATALOG_MANAGER to download the complete catalog as CSV", async () => {
      const { GET: exportGET } = await import("@/app/api/admin/products/bulk/export/route");
      const { NextRequest } = await import("next/server");
      const req = new NextRequest("http://localhost:3000/api/admin/products/bulk/export", {
        headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
      });
      const res = await exportGET(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/csv");
      expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="incus-catalog-export-\d{8}\.csv"$/);
      const text = await res.text();
      expect(text).toContain("sku,parent_sku,name,variant_name,brand,category");
      expect(text).toContain("AMD-100-100000910WOF");
    });

    it("serves starter CSV template when ?template=true is requested", async () => {
      const { GET: exportGET } = await import("@/app/api/admin/products/bulk/export/route");
      const { NextRequest } = await import("next/server");
      const req = new NextRequest("http://localhost:3000/api/admin/products/bulk/export?template=true", {
        headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
      });
      const res = await exportGET(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-disposition")).toBe('attachment; filename="incus-catalog-sample-template.csv"');
      const text = await res.text();
      expect(text).toContain("CPU-AMD-9800X3D");
      expect(text).toContain("spec_socket");
    });
  });

  describe("Bulk Import API Endpoint (/api/admin/products/bulk/import)", () => {
    it("blocks SUPPORT_AGENT lacking products:write with 403 Forbidden", async () => {
      const { POST: importPOST } = await import("@/app/api/admin/products/bulk/import/route");
      const { NextRequest } = await import("next/server");
      const req = staffRequest("http://localhost:3000/api/admin/products/bulk/import", {
        method: "POST",
        headers: { cookie: fixtureCookie("SUPPORT_AGENT") },
        body: JSON.stringify({ csvContent: "sku,name,category,retail_price\nCPU-TEST,Test,CPU,1000\n" }),
      });
      const res = await importPOST(req);
      expect(res.status).toBe(403);
    });

    it("halts entire batch with 422 and commits 0 changes if any row has validation errors", async () => {
      const { POST: importPOST } = await import("@/app/api/admin/products/bulk/import/route");
      const { NextRequest } = await import("next/server");
      const { db } = await import("@/lib/db");

      // Batch with 1 good row and 1 invalid row
      const badCsv = `sku,name,category,retail_price,stock_on_hand
NEW-GOOD-ITEM-1,Good Item 1,CPU,5000000,10
BAD-ROW-ITEM-2,Bad Item 2,UnknownCategory,-9999,5
`;
      const req = staffRequest("http://localhost:3000/api/admin/products/bulk/import", {
        method: "POST",
        headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
        body: JSON.stringify({ csvContent: badCsv }),
      });

      const res = await importPOST(req);
      expect(res.status).toBe(422);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.errors.length).toBeGreaterThan(0);

      // Verify that even the good item was NOT created
      const goodProduct = await db.products.findOne({ sku: "NEW-GOOD-ITEM-1" });
      expect(goodProduct).toBeNull();
    });

    it("creates products and replays CSV movements without adding stock twice", async () => {
      const { POST: importPOST } = await import("@/app/api/admin/products/bulk/import/route");
      const { NextRequest } = await import("next/server");
      const { db } = await import("@/lib/db");

      const testSkuNew = `CPU-BULK-NEW-${Date.now()}`;
      const testSkuExisting = "AMD-100-100000910WOF"; // existing 7800X3D

      const initialInv = await db.inventory.getByProductAndStore("cpu-1");
      const initialStock = initialInv?.stock_on_hand || 14;

      const validCsv = `sku,parent_sku,name,variant_name,brand,category,retail_price,sale_price,cost_price,stock_on_hand,stock_delta,status,description,spec_socket,spec_cores
${testSkuNew},,NextGen Flagship CPU,,AMD,CPU,9999000,,7999000,30,,ACTIVE,Brand new processor from CSV batch,AM5,16 Cores
${testSkuExisting},,AMD Ryzen 7 7800X3D 8-Core 16-Thread Processor,,AMD,CPU,7199000,,,,+10,ACTIVE,Stock adjustment via CSV delta,,,
`;

      const requestKey = `batch-${Date.now()}`;
      const request = () => staffRequest("http://localhost:3000/api/admin/products/bulk/import", {
        method: "POST",
        headers: {
          cookie: fixtureCookie("CATALOG_MANAGER"),
          "Idempotency-Key": requestKey,
          "x-forwarded-for": "10.0.4.88",
          "user-agent": "StaffBulkUploader/2.0",
        },
        body: JSON.stringify({ csvContent: validCsv }),
      });

      const res = await importPOST(request());
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.summary.created).toBe(1);
      expect(json.summary.updated).toBe(1);

      // Verify new product was created with specs
      const newProduct = await db.products.findOne({ sku: testSkuNew });
      expect(newProduct).toBeDefined();
      expect(newProduct?.name).toBe("NextGen Flagship CPU");
      expect(newProduct?.specs?.socket).toBe("AM5");
      expect(newProduct?.specs?.cores).toBe("16 Cores");

      // Verify existing product stock delta (+10) was applied
      const updatedInv = await db.inventory.getByProductAndStore("cpu-1");
      expect(updatedInv?.stock_on_hand).toBe(initialStock + 10);

      // Verify inventory adjustment ledger recorded RESTOCK entry
      const ledgerMovements = await db.inventoryLedger.getMovementsByProduct("cpu-1");
      const restockEntry = ledgerMovements.find((m) => m.delta_quantity === 10);
      expect(restockEntry).toBeDefined();
      expect(restockEntry?.reason_code).toBe("RESTOCK");

      // Verify audit log entry was written
      const auditLogs = await db.auditLogs.getRecentLogs(10, "catalog");
      const bulkLog = auditLogs.find((l) => l.action === "BULK_CATALOG_IMPORT");
      expect(bulkLog).toBeDefined();
      expect(bulkLog?.actor_name).toBe("CATALOG MANAGER");
      expect(bulkLog?.after_state?.summary?.created).toBe(1);

      const replay = await importPOST(request());
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual(json);
      expect((await db.inventory.getByProductAndStore("cpu-1"))?.stock_on_hand).toBe(initialStock + 10);
      expect((await db.inventoryLedger.getMovementsByProduct("cpu-1")).map(row => row.id)).toEqual(ledgerMovements.map(row => row.id));
      expect(await db.products.findMany({ sku: testSkuNew })).toHaveLength(1);

      const staleCsv = `sku,name,brand,category,retail_price,stock_on_hand,stock_expected
${testSkuExisting},Stale count,AMD,CPU,7199000,${initialStock + 5},${initialStock}`;
      const stale = await importPOST(staffRequest("http://localhost:3000/api/admin/products/bulk/import", {
        method: "POST",
        headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
        body: JSON.stringify({ csvContent: staleCsv }),
      }));
      expect(stale.status).toBe(409);
      expect((await db.inventory.getByProductAndStore("cpu-1"))?.stock_on_hand).toBe(initialStock + 10);
      expect((await db.products.findById("cpu-1"))?.name).not.toBe("Stale count");
    });

    it("imports blank fields safely and accepts explicit zero and CLEAR", async () => {
      const { POST, DELETE } = await import("@/app/api/admin/products/bulk/import/route");
      const { db } = await import("@/lib/db");
      const header = "sku,name,category,retail_price,sale_price,cost_price,stock_on_hand,status,warranty_months";
      const url = "http://localhost:3000/api/admin/products/bulk/import";
      const cookie = fixtureCookie("CATALOG_MANAGER");
      const submit = (key: string, rows: string) => POST(staffRequest(url, {
        method: "POST",
        headers: { cookie, "Idempotency-Key": key },
        body: JSON.stringify({ csvContent: header + "\n" + rows }),
      }));
      const imported = await submit("fixture-safe-defaults", [
        "SAFE-BLANK,Missing fields,cpu,100000,,,,,",
        "SAFE-INCOMPLETE,Missing warranty,cpu,100000,,,4,ACTIVE,",
        "SAFE-EXPLICIT,Explicit zero,cpu,100000,90000,60000,0,ACTIVE,0",
        "SAFE-PRESERVE,Start in draft,cpu,100000,80000,50000,5,DRAFT,12",
      ].join("\n"));
      expect(imported.status).toBe(200);
      expect((await imported.json()).summary.stockAdjusted).toBe(3);

      const blank = (await db.products.findOne({ sku: "SAFE-BLANK" }))!;
      const incomplete = (await db.products.findOne({ sku: "SAFE-INCOMPLETE" }))!;
      const explicit = (await db.products.findOne({ sku: "SAFE-EXPLICIT" }))!;
      const existing = (await db.products.findOne({ sku: "SAFE-PRESERVE" }))!;
      expect(blank).toMatchObject({ is_active: false, warranty_months: 0, cost_price: null });
      expect(await db.inventory.getByProductAndStore(blank.id)).toBeNull();
      expect(incomplete).toMatchObject({ is_active: false, warranty_months: 0 });
      expect(explicit).toMatchObject({ is_active: true, warranty_months: 0 });
      expect((await db.inventory.getByProductAndStore(explicit.id))?.stock_on_hand).toBe(0);

      const preserve = await submit("fixture-preserve", "SAFE-PRESERVE,Rename,cpu,100000,,,,,");
      expect(preserve.status).toBe(200);
      expect((await preserve.json()).summary.stockAdjusted).toBe(0);
      expect(await db.products.findById(existing.id)).toMatchObject({
        name: "Rename", is_active: false, warranty_months: 12, sale_price: 80000, cost_price: 50000,
      });
      expect((await db.inventory.getByProductAndStore(existing.id))?.stock_on_hand).toBe(5);

      const tooLow = await submit("fixture-conflicting-price", "SAFE-PRESERVE,Rename,cpu,70000,,,,,");
      expect(tooLow.status).toBe(400);
      const cleared = await submit("fixture-clear", "SAFE-PRESERVE,Rename,cpu,70000,CLEAR,CLEAR,0,,0");
      expect(cleared.status).toBe(200);
      const { importId } = await cleared.json();
      expect(await db.products.findById(existing.id)).toMatchObject({ warranty_months: 0, sale_price: null, cost_price: null });
      expect((await db.inventory.getByProductAndStore(existing.id))?.stock_on_hand).toBe(0);

      const undone = await DELETE(staffRequest(`${url}?id=${importId}`, { method: "DELETE", headers: { cookie } }));
      expect(undone.status).toBe(200);
      expect(await db.products.findById(existing.id)).toMatchObject({ warranty_months: 12, sale_price: 80000, cost_price: 50000 });
      expect((await db.inventory.getByProductAndStore(existing.id))?.stock_on_hand).toBe(5);
    });

    it("restores the demo to its prior state if a later stock write fails", async () => {
      const { POST } = await import("@/app/api/admin/products/bulk/import/route");
      const { db } = await import("@/lib/db");
      const before = await db.products.findById("cpu-1");
      const balance = await db.inventory.getByProductAndStore("cpu-1");
      const newSku = "ATOMIC-ROLLBACK-DEMO";
      const priorLogs = await db.auditLogs.getRecentLogs(10, "catalog");
      const originalLedger = await db.inventoryLedger.getMovementsByProduct("cpu-1");
      const csvContent = `sku,name,category,retail_price,stock_on_hand,stock_expected
${newSku},Atomic demo new part,cpu,120000,12,
${before?.sku},Atomic demo late error,cpu,${before?.retail_price},90,${(balance?.stock_on_hand ?? 0) + 1}
`;
      const response = await POST(staffRequest("http://localhost:3000/api/admin/products/bulk/import", {
        method: "POST", headers: { cookie: fixtureCookie("CATALOG_MANAGER"), "Idempotency-Key": "fixture-atomic-failure" },
        body: JSON.stringify({ csvContent }),
      }));
      expect(response.status).toBe(409);
      expect(await db.products.findOne({ sku: newSku })).toBeNull();
      expect(await db.products.findById("cpu-1")).toEqual(before);
      expect(await db.inventory.getByProductAndStore("cpu-1")).toEqual(balance);
      expect(await db.inventoryLedger.getMovementsByProduct("cpu-1")).toEqual(originalLedger);
      expect(await db.auditLogs.getRecentLogs(10, "catalog")).toEqual(priorLogs);
    });
  });
});
