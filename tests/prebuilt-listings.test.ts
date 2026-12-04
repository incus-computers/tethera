import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { POST, PUT } from "@/app/api/admin/products/route";
import { db } from "@/lib/db";
import { publicCatalogProduct } from "@/lib/api/publicCatalog";
import {
  prebuiltBuilderUrl,
  resolveBuilderParts,
} from "@/lib/builder/configuration";
import { readBuilderCatalog } from "@/lib/builder/catalog";
import { PREBUILT_SYSTEMS } from "@/lib/data/mockHardware";
import { fixtureCookie, staffRequest } from "./support/session";

function request(method: string, body: unknown) {
  return staffRequest("http://localhost/api/admin/products", {
    method,
    headers: { cookie: fixtureCookie(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
function listing() {
  return {
    name: "Fixture prebuilt",
    sku: randomUUID(),
    brand: "INCUS",
    category_slug: "pre-built-systems",
    retail_price: 30000000,
    initial_stock: 1,
    specs: {
      systemType: "gaming",
      builderParts: { ...PREBUILT_SYSTEMS[0].builderParts },
    },
  };
}

describe("prebuilt PC listings", () => {
  it("saves selected components and exposes a customizable storefront listing", async () => {
    const input = listing();
    const response = await POST(request("POST", input));
    expect(response.status).toBe(200);
    const { product } = await response.json();
    expect(product.pc_builder_slot).toBeNull();
    expect(product.specs.prebuilt).toBe(true);
    expect(product.specs["Processor (CPU)"]).toContain("7800X3D");
    expect(product.specs.builderParts.ram).toContain("-var-");
    const catalog = await readBuilderCatalog();
    const publicProduct = publicCatalogProduct(product);
    expect(publicProduct.cpu).toContain("7800X3D");
    const url = prebuiltBuilderUrl(publicProduct);
    expect(url).toContain("/builder?");
    expect(
      resolveBuilderParts(
        new URL(url!, "http://localhost").searchParams.get("parts")!,
        catalog,
      ).rejected,
    ).toEqual([]);
    expect(
      (
        await db.products.getFacetedCatalog({
          categorySlug: "pre-built-systems",
          search: input.sku,
        })
      ).products.some((p) => p.id === product.id),
    ).toBe(true);

    const update = await PUT(
      request("PUT", {
        id: product.id,
        specs: { builderParts: { ...input.specs.builderParts, gpu: "gpu-2" } },
      }),
    );
    expect(update.status).toBe(200);
    expect((await update.json()).product.specs.builderParts.gpu).toBe("gpu-2");
  });

  it("rejects incomplete, incompatible, and invalid slot selections before writing", async () => {
    const input = listing();
    for (const parts of [
      {},
      { ...input.specs.builderParts, cpu: "mb-1" },
      { ...input.specs.builderParts, motherboard: "mb-3" },
    ]) {
      const response = await POST(
        request("POST", {
          ...input,
          sku: randomUUID(),
          specs: { builderParts: parts },
        }),
      );
      expect(response.status).toBe(400);
    }
  });
});
