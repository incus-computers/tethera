import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { cpuHasIntegratedGraphics } from "@/lib/builder/buildRequirements";
import { emptySlots, replacementIssues } from "@/lib/builder/configuration";
import { prebuiltCartBaseline } from "@/lib/builder/cartParts";
import { getProductGalleryImages, getProductOverviewData } from "@/lib/data/mockHardware";
import { WhatsAppNotificationService } from "@/lib/notifications/whatsapp";
import { generateCatalogCsv } from "@/lib/csv/productCsv";
import { readPromotionCreation } from "@/lib/admin/promotionInput";
import { POST as validatePromoPOST } from "@/app/api/promotions/validate/route";
import { POST as rmaPOST } from "@/app/api/orders/rma/route";

describe("Remaining non-admin-UI audit gaps (A27-A51)", () => {
  it("A27: detects CPUs without integrated graphics, validates PSU wattage in replacementIssues, and removes mock prebuiltCartBaseline", () => {
    expect(cpuHasIntegratedGraphics({ integratedGraphics: false }, "AMD Ryzen 7 7800X3D")).toBe(false);
    expect(cpuHasIntegratedGraphics({}, "Intel Core i5-14600KF")).toBe(false);
    expect(cpuHasIntegratedGraphics({ integratedGraphics: "Intel UHD 770" }, "Intel Core i5-14600K")).toBe(true);
    expect(prebuiltCartBaseline("pb-titan-4090")).toBeNull();

    const slots = emptySlots();
    slots.cpu = { id: "cpu-1", name: "CPU", brand: "AMD", category: "Processors", slot: "cpu", price: 1000, inStock: true, stockCount: 5, image: "", specs: { tdpWatts: 170 } } as any;
    slots.gpu = { id: "gpu-1", name: "GPU", brand: "NVIDIA", category: "Graphics Cards", slot: "gpu", price: 2000, inStock: true, stockCount: 5, image: "", specs: { tdpWatts: 450 } } as any;
    const weakPsu = { id: "psu-1", name: "500W PSU", brand: "Test", category: "Power Supplies", slot: "psu", price: 500, inStock: true, stockCount: 5, image: "", specs: { wattage: 500 } } as any;
    expect(replacementIssues("psu", weakPsu, slots).length).toBeGreaterThan(0);
  });

  it("A30: does not pad product galleries with Unsplash stock photos or fabricate category warranty claims", () => {
    const gallery = getProductGalleryImages({ category: "Graphics Cards", images: ["/api/uploads/real-gpu.webp"] });
    expect(gallery).toEqual(["/api/uploads/real-gpu.webp"]);

    const overview = getProductOverviewData({
      id: "ram-1",
      name: "32GB DDR5 Kit",
      brand: "Corsair",
      category: "Memory (RAM)",
      price: 2000000,
      inStock: true,
      stockCount: 3,
      image: "",
      specs: {},
      description: "DDR5-6000 dual channel kit.",
    } as any);
    expect(overview.summary).toBe("DDR5-6000 dual channel kit.");
    expect(overview.paragraphs).toEqual([]);
    expect(overview.highlights).toEqual([]);
  });

  it("A33: derives WhatsApp inquiry links from configured storefront number and rejects placeholder numbers", () => {
    const configured = new WhatsAppNotificationService("0817-0815-555");
    const url = configured.generateProductInquiryUrl({
      productName: "RTX 5080",
      sku: "GPU-5080",
      price: "Rp 20.000.000",
      productUrl: "https://incus.id/products/gpu-5080",
    });
    expect(url).toMatch(/^https:\/\/wa\.me\/628170815555\?text=/);

    const placeholder = new WhatsAppNotificationService("6281234567890");
    expect(
      placeholder.generateBuilderInquiryUrl({
        buildSlug: "b1",
        buildUrl: "https://incus.id/builder",
        estimatedWattage: 650,
        totalPrice: "Rp 30.000.000",
      })
    ).toMatch(/^\/contact\?message=/);
  });

  it("A35: excludes pre-built-systems from catalog CSV export", () => {
    const csv = generateCatalogCsv(
      [
        { id: "p1", sku: "CPU-1", name: "CPU One", brand: "AMD", category_slug: "processors", retail_price: 5000000, is_active: true, specs: {} } as any,
        { id: "p2", sku: "PB-1", name: "Prebuilt One", brand: "Incus", category_slug: "pre-built-systems", retail_price: 25000000, is_active: true, specs: {} } as any,
      ],
      new Map()
    );
    expect(csv).toContain("CPU-1");
    expect(csv).not.toContain("PB-1");
  });

  it("A40: blocks cross-origin requests on POST /api/promotions/validate", async () => {
    const req = new NextRequest("http://localhost:3000/api/promotions/validate", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ code: "SAVE10", subtotal: 1000000 }),
    });
    const res = await validatePromoPOST(req);
    expect(res.status).toBe(403);
  });

  it("A46: rejects zero discount_value for percentage and fixed_amount promotions in readPromotionCreation", () => {
    expect(() =>
      readPromotionCreation({ code: "ZERO", title: "Zero Off", discount_type: "percentage", discount_value: 0 })
    ).toThrow(/greater than 0/i);
    expect(() =>
      readPromotionCreation({ code: "ZEROFIX", title: "Zero Fixed", discount_type: "fixed_amount", discount_value: 0 })
    ).toThrow(/greater than 0/i);
  });

  it("A49: validates RMA photo URLs via isAllowedImageUrl", async () => {
    const { isAllowedImageUrl } = await import("@/lib/media/imageUrl");
    expect(isAllowedImageUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedImageUrl("https://evil.example/a.png")).toBe(false);
    expect(isAllowedImageUrl("/api/uploads/12345678-1234-4123-8123-1234567890ab.webp")).toBe(true);
    const req = new NextRequest("http://localhost:3000/api/orders/rma", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orderNumber: "INC-2026-0001",
        email: "buyer@example.com",
        reason: "Defective",
        photos: ["javascript:alert(1)"],
      }),
    });
    const res = await rmaPOST(req);
    expect([400, 404]).toContain(res.status);
  });

  it("A10: validates and stores rich traceability fields in recordManualRefund and flags problem orders", async () => {
    const { recordManualRefund } = await import("@/lib/refunds/service");
    const { isOrderProblem } = await import("@/components/admin/FluxIssuesTab");
    const actor = { id: "admin-1", name: "Super Admin", role: "SUPER_ADMIN" as const, requestId: undefined, ip: undefined };

    await expect(
      recordManualRefund(
        {
          orderId: "ord-1",
          amount: 100000,
          reason: "VA refund",
          transferReference: "BIFAST-001",
          proofImageUrl: "javascript:alert(1)",
          requestKey: "11111111-1111-4111-8111-111111111111",
        },
        actor
      )
    ).rejects.toThrow(/Proof of transfer/i);

    await expect(
      recordManualRefund(
        {
          orderId: "ord-1",
          amount: 100000,
          reason: "VA refund",
          transferReference: "BIFAST-001",
          accountNumber: "!!invalid!!",
          requestKey: "22222222-2222-4222-8222-222222222222",
        },
        actor
      )
    ).rejects.toThrow(/Account number/i);

    const rmasByOrder = new Map([["ord-dispute", [{ id: "r1", rma_number: "RMA-1", order_id: "ord-dispute", status: "requested", reason: "DOA" }]]]);
    const opsByOrder = new Map();
    expect(isOrderProblem({ id: "ord-dispute", status: "delivered" }, rmasByOrder, opsByOrder)).toBe(true);
    expect(isOrderProblem({ id: "ord-clean", status: "delivered", refund_status: "none" }, rmasByOrder, opsByOrder)).toBe(false);
    expect(isOrderProblem({ id: "ord-partial", status: "delivered", refund_status: "partially_refunded" }, rmasByOrder, opsByOrder)).toBe(true);
  });

  it("A10 video proof: detects MP4/MOV and WebM magic bytes and rejects disguised files", async () => {
    const { detectVideoFormat } = await import("@/lib/media/videos");
    const { isVideoEvidenceUrl } = await import("@/lib/media/policy");

    const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    expect(detectVideoFormat(mp4)).toEqual({ ext: "mp4", contentType: "video/mp4" });

    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81]);
    expect(detectVideoFormat(webm)).toEqual({ ext: "webm", contentType: "video/webm" });

    const fakeScript = Buffer.from("<script>alert(1)</script>");
    expect(detectVideoFormat(fakeScript)).toBeNull();

    expect(isVideoEvidenceUrl("/api/uploads/12345678-1234-4123-8123-1234567890ab.mp4")).toBe(true);
    expect(isVideoEvidenceUrl("/api/uploads/12345678-1234-4123-8123-1234567890ab.webm")).toBe(true);
    expect(isVideoEvidenceUrl("/api/uploads/12345678-1234-4123-8123-1234567890ab.webp")).toBe(false);
  });

  it("A10 claim chat & return handoff: supports two-way messages and gates handoff until return_required approval", async () => {
    const { db } = await import("@/lib/db");
    const { postClaimMessage, listClaimMessagesByRma, setClaimResolution, setCustomerReturnHandoff } = await import("@/lib/refunds/claimChat");

    const rma = await db.rma.returnRequests.create({
      id: "rma-chat-test-1",
      rma_number: "RMA-CHAT-TEST-1",
      order_id: "ord-1002",
      customer_id: "cust-002",
      customer_email: "budi.builder@techcorp.id",
      status: "requested",
      reason: "wrong_item",
      customer_notes: "Received 32GB instead of 64GB RAM kit.",
      photos: [],
      requested_at: new Date().toISOString(),
    } as any);

    await postClaimMessage({ rmaId: rma.id, senderRole: "customer", senderName: "Budi Santoso", message: "Can I drop off the unopened 32GB kit at Mangga Dua?" });
    await postClaimMessage({ rmaId: rma.id, senderRole: "staff", senderName: "Incus Support", message: "Yes! Approving return_required so you can pick In-Person Drop-Off or Courier." });
    const msgs = await listClaimMessagesByRma(rma.id);
    expect(msgs.length).toBe(2);
    expect(msgs[0].sender_role).toBe("customer");
    expect(msgs[1].sender_role).toBe("staff");

    await expect(setCustomerReturnHandoff(rma.id, { method: "in_person" })).rejects.toThrow(/only available once/i);

    await db.rma.returnRequests.update(rma.id, { status: "approved" });
    await setClaimResolution(rma.id, "return_required");
    const updated: any = await setCustomerReturnHandoff(rma.id, { method: "courier", courier: "JNE", trackingNumber: "JNE99887766" });
    expect(updated.return_handoff_method).toBe("courier");
    expect(updated.return_courier).toBe("JNE");
    expect(updated.return_tracking_number).toBe("JNE99887766");
  });
});
