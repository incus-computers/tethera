import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST as bannerPOST, PUT as bannerPUT, DELETE as bannerDELETE } from "@/app/api/admin/banners/route";
import { readProductCreation, readProductFields } from "@/lib/admin/productInput";
import { ALLOWED_REMOTE_IMAGE_HOSTS, isAllowedImageUrl } from "@/lib/media/imageUrl";
import { fixtureCookie, staffRequest } from "./support/session";
import nextConfig from "../next.config.mjs";

const ORIGIN = "http://localhost:3000";

function bannerReq(method: "POST" | "PUT" | "DELETE", body?: unknown, query = "") {
  const cookie = fixtureCookie("SUPER_ADMIN");
  return staffRequest(`${ORIGIN}/api/admin/banners${query}`, {
    method,
    headers: { cookie, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }) as NextRequest;
}

describe("A13 & A16: banner validation and image host allowlist alignment", () => {
  it("blocks javascript:/data: XSS links, unknown fields, and disallowed image hosts on banner POST/PUT", async () => {
    // XSS cta_link
    expect((await bannerPOST(bannerReq("POST", {
      title: "XSS Banner",
      cta_link: "javascript:alert(1)",
    }))).status).toBe(400);

    // XSS secondary_cta_link
    expect((await bannerPOST(bannerReq("POST", {
      title: "XSS Secondary",
      cta_link: "/components",
      secondary_cta_link: "data:text/html,<script>alert(1)</script>",
    }))).status).toBe(400);

    // Disallowed external image host (not in next.config.mjs)
    expect((await bannerPOST(bannerReq("POST", {
      title: "Bad Image Host",
      type: "image",
      cta_link: "/components",
      image_url: "https://evil-cdn.example.com/banner.jpg",
    }))).status).toBe(400);

    // Mass assignment unknown field
    expect((await bannerPOST(bannerReq("POST", {
      title: "Mass Assign",
      cta_link: "/components",
      id: "forged-id",
    }))).status).toBe(400);

    // Out-of-bounds display_order
    expect((await bannerPOST(bannerReq("POST", {
      title: "Bad Order",
      cta_link: "/components",
      display_order: -5,
    }))).status).toBe(400);

    // Valid banner creation uses UUID IDs and accepts local upload paths
    const createdA = await bannerPOST(bannerReq("POST", {
      title: "Valid Banner A",
      type: "image",
      cta_link: "/components",
      secondary_cta_link: "https://incus.example.com/promo",
      image_url: "/api/uploads/11111111-1111-4111-8111-111111111111.webp",
      display_order: 2,
    }));
    expect(createdA.status).toBe(200);
    const dataA = await createdA.json();
    expect(dataA.banner.id).toMatch(/^banner-[0-9a-f-]{36}$/);

    // PUT blocks javascript: XSS and unknown fields
    expect((await bannerPUT(bannerReq("PUT", {
      id: dataA.banner.id,
      cta_link: "javascript:void(0)",
    }))).status).toBe(400);
    expect((await bannerPUT(bannerReq("PUT", {
      id: dataA.banner.id,
      unknown_col: "nope",
    }))).status).toBe(400);

    // DELETE returns 404 for nonexistent banner, 200 for real banner
    expect((await bannerDELETE(bannerReq("DELETE", undefined, "?id=banner-does-not-exist"))).status).toBe(404);
    expect((await bannerDELETE(bannerReq("DELETE", undefined, `?id=${dataA.banner.id}`))).status).toBe(200);
  });

  it("aligns product image validation with next.config.mjs remotePatterns", () => {
    const configHosts = new Set(
      (nextConfig.images?.remotePatterns ?? []).map((p: { hostname: string }) => p.hostname.toLowerCase()),
    );
    expect(Array.from(ALLOWED_REMOTE_IMAGE_HOSTS).sort()).toEqual(Array.from(configHosts).sort());

    expect(isAllowedImageUrl("/api/uploads/abc.webp")).toBe(true);
    expect(isAllowedImageUrl("https://images.unsplash.com/photo-123")).toBe(true);
    expect(isAllowedImageUrl("https://unlisted-supplier-cdn.example.com/gpu.jpg")).toBe(false);

    expect(() =>
      readProductCreation({
        name: "Test GPU",
        sku: "GPU-IMG-1",
        brand: "ASUS",
        retail_price: 1000000,
        images: ["https://unlisted-supplier-cdn.example.com/gpu.jpg"],
      }),
    ).toThrow(/allowed HTTPS image host/i);

    expect(() =>
      readProductFields({
        images: ["https://images.unsplash.com/photo-123", "/api/uploads/test.webp"],
      }),
    ).not.toThrow();
  });
});
