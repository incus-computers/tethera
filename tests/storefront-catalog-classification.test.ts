import { describe, expect, it } from "vitest";
import { catalogComponents, isPrebuiltProduct } from "@/lib/data/catalogComponents";
import { prebuiltFromProduct } from "@/lib/data/prebuiltCatalog";
import { PREBUILT_SYSTEMS } from "@/lib/data/mockHardware";

describe("A14 & A15: live catalog classification without mock merging", () => {
  it("A15: classifies only pre-built-systems / specs.prebuilt as prebuilt and keeps custom-category products in catalogComponents", () => {
    const monitor = {
      id: "mon-oled-27",
      sku: "MON-OLED-27",
      name: "ASUS ROG Swift 27 OLED",
      slug: "asus-rog-swift-27-oled",
      brand: "ASUS",
      category_slug: "monitors",
      pc_builder_slot: null,
      retail_price: 12500000,
      sale_price: null,
      images: ["/api/uploads/11111111-1111-4111-8111-111111111111.webp"],
      is_active: true,
      specs: {},
      stockCount: 4,
      inStock: true,
    } as any;

    const prebuilt = {
      id: "pb-custom-1",
      sku: "PB-01",
      name: "Incus Apex Rig",
      slug: "incus-apex-rig",
      brand: "Incus",
      category_slug: "pre-built-systems",
      pc_builder_slot: null,
      retail_price: 25000000,
      sale_price: null,
      images: [],
      is_active: true,
      specs: { prebuilt: true },
      stockCount: 2,
      inStock: true,
    } as any;

    expect(isPrebuiltProduct(monitor)).toBe(false);
    expect(isPrebuiltProduct(prebuilt)).toBe(true);

    const listed = catalogComponents([monitor, prebuilt]);
    expect(listed.map((i) => i.id)).toEqual(["mon-oled-27"]);
  });

  it("A14: prebuiltFromProduct never merges fields from hardcoded PREBUILT_SYSTEMS fixtures", () => {
    const fixtureId = PREBUILT_SYSTEMS[0].id;
    const mapped = prebuiltFromProduct({
      id: fixtureId,
      sku: "LIVE-PB-1",
      name: "Live Prebuilt Only",
      slug: "live-prebuilt-only",
      brand: "Incus",
      retail_price: 20000000,
      sale_price: null,
      images: [],
      is_active: true,
      specs: { "Processor (CPU)": "Live CPU" },
      stockCount: 1,
      inStock: true,
    } as any);

    expect(mapped.cpu).toBe("Live CPU");
    expect(mapped.gpu).toBe("");
    expect(mapped.description).toBe("");
    expect(mapped.highlights).toEqual([]);
  });
});
