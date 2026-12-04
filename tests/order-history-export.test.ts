import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fixtureCookie } from "./support/session";

vi.mock("server-only", () => ({}));

import { orderExportDates } from "@/lib/orders/exportDates";
import { GET } from "@/app/api/admin/orders/export/route";
import { db, type OrderStatus } from "@/lib/db";

const endpoint = "http://localhost:3000/api/admin/orders/export";
const now = new Date("2026-12-01T17:15:00Z");

describe("Order CSV date ranges", () => {
  it("uses Jakarta midnight and the previous calendar week and month", () => {
    expect(orderExportDates("today", null, null, now)).toEqual({
      from: "2026-12-02", to: "2026-12-02", startAt: "2026-12-01T17:00:00.000Z", endBefore: "2026-12-02T17:00:00.000Z",
    });
    expect(orderExportDates("last-week", null, null, now)).toMatchObject({ from: "2026-11-23", to: "2026-11-29" });
    expect(orderExportDates("last-month", null, null, now)).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(orderExportDates("last-month", null, null, new Date("2024-03-31T10:00:00Z")))
      .toMatchObject({ from: "2024-02-01", to: "2024-02-29" });
  });

  it("requires valid, ordered calendar dates for custom exports", () => {
    expect(() => orderExportDates("custom", "2024-02-30", "2024-03-01", now)).toThrow("valid calendar dates");
    expect(() => orderExportDates("custom", "2024-03-01", "2024-02-29", now)).toThrow("end date must be on or after");
    expect(() => orderExportDates("custom", "2024-02-29", null, now)).toThrow("both a start date and an end date");
  });
});

describe("Staff order history export", () => {
  const request = (query: string) => new NextRequest(`${endpoint}?${query}`, {
    headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
  });

  it("requires a staff session and rejects invalid export filters", async () => {
    expect((await GET(new NextRequest(endpoint))).status).toBe(401);
    expect((await GET(request("period=custom&from=2024-03-01&to=2024-02-29"))).status).toBe(400);
    expect((await GET(request("scope=anything"))).status).toBe(400);
  });

  it("exports both days of the selected range with the chosen scope and spreadsheet-safe values", async () => {
    const add = (id: string, created_at: string, status: OrderStatus) => db.orders.create({
      id, order_number: id, created_at, status, customer_name: "=1+1", customer_email: "do-not-export@example.test",
      customer_phone: "+628123456789", pickup_code: "9881", fulfillment_type: "click_and_collect",
      subtotal: 100000, assembly_fee: 0, shipping_fee: 0, discount_amount: 5000, total: 95000,
    });
    await add("EXPORT-BEFORE", "2024-02-27T16:59:59Z", "collected");
    await add("EXPORT-OPEN", "2024-02-27T17:00:00Z", "order_received");
    await add("EXPORT-COLLECTED", "2024-02-29T16:59:59Z", "collected");
    await add("EXPORT-AFTER", "2024-02-29T17:00:00Z", "collected");

    const range = "period=custom&from=2024-02-28&to=2024-02-29";
    const all = await GET(request(range));
    expect(all.status).toBe(200);
    expect(all.headers.get("content-disposition")).toBe('attachment; filename="incus-orders-2024-02-28-to-2024-02-29.csv"');
    const csv = await all.text();
    expect(csv).toContain("EXPORT-OPEN,2024-02-28 00:00:00");
    expect(csv).toContain("EXPORT-COLLECTED,2024-02-29 23:59:59");
    expect(csv).toContain(`"'=1+1"`);
    expect(csv).not.toMatch(/EXPORT-BEFORE|EXPORT-AFTER|do-not-export@example\.test|9881/);
    const completed = await (await GET(request(`${range}&scope=completed`))).text();
    expect(completed).toContain("EXPORT-COLLECTED");
    expect(completed).not.toContain("EXPORT-OPEN");
  });
});
