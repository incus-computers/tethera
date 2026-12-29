import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as biteshipWebhookPOST } from "@/app/api/webhooks/biteship/route";
import { getWarehouseOrigin, isPlaceholderOriginContact, TETHERA_WAREHOUSE_ORIGIN } from "@/lib/shipping/biteship";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("A8 & A9: validated warehouse origin and Biteship webhook handshake", () => {
  it("A8: removes legacy placeholder contact and fails closed in connected mode when origin is unconfigured or placeholder", () => {
    expect(isPlaceholderOriginContact(TETHERA_WAREHOUSE_ORIGIN.contactPhone, TETHERA_WAREHOUSE_ORIGIN.contactEmail)).toBe(false);
    expect(isPlaceholderOriginContact("+6281288990011", "dispatch@tethera.id")).toBe(true);

    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("DISPATCH_ORIGIN_JSON", "");
    expect(() => getWarehouseOrigin()).toThrow(/DISPATCH_ORIGIN_JSON/i);

    vi.stubEnv("DISPATCH_ORIGIN_JSON", JSON.stringify({
      contactName: "Legacy",
      contactPhone: "+6281288990011",
      contactEmail: "dispatch@tethera.id",
      address: "Mangga Dua Mall Lt. 3 No. 36",
      postalCode: 10730,
    }));
    expect(() => getWarehouseOrigin()).toThrow(/non-placeholder/i);

    vi.stubEnv("DISPATCH_ORIGIN_JSON", JSON.stringify({
      contactName: "Incus Computers Dispatch",
      contactPhone: "+628170815555",
      contactEmail: "incuscomputers@gmail.com",
      address: "Mangga Dua Mall Lt. 3 No. 36",
      postalCode: 10730,
    }));
    expect(getWarehouseOrigin()).toMatchObject({
      contactName: "Incus Computers Dispatch",
      contactPhone: "+628170815555",
      postalCode: 10730,
    });
  });

  it("A9: accepts authenticated empty-body and {} Biteship installation handshakes while rejecting unauthenticated ones", async () => {
    const unauth = await biteshipWebhookPOST(new NextRequest("http://localhost:3000/api/webhooks/biteship", {
      method: "POST",
      headers: { "x-biteship-token": "wrong-token" },
    }));
    expect(unauth.status).toBe(401);

    const emptyBody = await biteshipWebhookPOST(new NextRequest("http://localhost:3000/api/webhooks/biteship", {
      method: "POST",
      headers: { "x-biteship-token": "demo-webhook-only" },
    }));
    expect(emptyBody.status).toBe(200);
    expect(await emptyBody.json()).toEqual({ success: true, verified: true });

    const emptyJson = await biteshipWebhookPOST(new NextRequest("http://localhost:3000/api/webhooks/biteship", {
      method: "POST",
      headers: { "x-biteship-token": "demo-webhook-only", "content-type": "application/json" },
      body: "{}",
    }));
    expect(emptyJson.status).toBe(200);
    expect(await emptyJson.json()).toEqual({ success: true, verified: true });
  });
});
