import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fixtureCookie } from "./support/session";

vi.mock("server-only", () => ({}));

import { orderExportDates } from "@/lib/orders/exportDates";
import { GET } from "@/app/api/admin/orders/export/route";
import { GET as getOrder } from "@/app/api/admin/orders/[id]/route";
import { db, type OrderStatus } from "@/lib/db";
import { DatabaseError } from "@/lib/db/errors";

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
  const entity = "order_history_export";
  const request = (query: string, role = "SUPER_ADMIN") => new NextRequest(`${endpoint}?${query}`, {
    headers: { cookie: fixtureCookie(role) },
  });
  const auditFor = (response: Response) => db.auditLogs.findMany({
    request_id: response.headers.get("x-request-id")!, entity_type: entity,
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("requires a staff session and rejects invalid export filters", async () => {
    expect((await GET(new NextRequest(endpoint))).status).toBe(401);
    expect((await GET(request("period=custom&from=2024-03-01&to=2024-02-29"))).status).toBe(400);
    expect((await GET(request("scope=anything"))).status).toBe(400);
  });

  it.each(["CATALOG_MANAGER", "FULFILLMENT_OPERATOR", "SUPPORT_AGENT"])("keeps individual orders accessible to %s while denying CSV export", async role => {
    const [order] = await db.orders.findMany();
    const headers = { cookie: fixtureCookie(role) };
    const detail = await getOrder(new NextRequest(`http://localhost:3000/api/admin/orders/${order.id}`, { headers }), {
      params: { id: order.id },
    });
    expect(detail.status).toBe(200);
    expect((await detail.json()).order.id).toBe(order.id);
    const denied = await GET(request("period=today", role));
    expect(denied.status).toBe(403);
    expect(denied.headers.has("content-disposition")).toBe(false);
    expect(await auditFor(denied)).toHaveLength(0);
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
    const completedResponse = await GET(request(`${range}&scope=completed`));
    const completed = await completedResponse.text();
    expect(completed).toContain("EXPORT-COLLECTED");
    expect(completed).not.toContain("EXPORT-OPEN");
    for (const [response, scope, ids] of [[all, "all", ["EXPORT-COLLECTED", "EXPORT-OPEN"]],
      [completedResponse, "completed", ["EXPORT-COLLECTED"]]] as const) {
      const events = await auditFor(response);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ actor_id: "demo-super_admin", role: "SUPER_ADMIN", action: "ORDER_HISTORY_EXPORT" });
      expect(events[0].after_state).toEqual({
        period: "custom", from: "2024-02-28", to: "2024-02-29", start_at: "2024-02-27T17:00:00.000Z",
        end_before: "2024-02-29T17:00:00.000Z", scope, batch: 1, row_count: ids.length, order_ids: ids,
      });
    }
  });

  it("keeps CSV bytes out of the response when audit scope is missing from storage", async () => {
    vi.spyOn(db.auditLogs, "log").mockImplementationOnce(async row => ({
      ...row, id: "fixture-incomplete-audit", created_at: now.toISOString(), after_state: {},
    }));
    const response = await GET(request("period=today"));
    expect(response.status).toBe(503);
    expect(response.headers.has("content-disposition")).toBe(false);
  });

  it.each([false, true])("audits each CSV batch before releasing it when the second audit fails = %s", async failSecond => {
    const [template] = await db.orders.findMany();
    const orders = Array.from({ length: 501 }, (_, index) => {
      const id = `ORDER-CSV-${String(index).padStart(3, "0")}`;
      return { ...template, id, order_number: id, created_at: "2024-03-01T12:00:00Z" };
    });
    vi.spyOn(db.orders, "findMany").mockResolvedValue(orders);
    if (failSecond) {
      const log = db.auditLogs.log.bind(db.auditLogs);
      vi.spyOn(db.auditLogs, "log").mockImplementationOnce(log)
        .mockRejectedValueOnce(new DatabaseError("append", "admin_audit_logs"));
    }
    const response = await GET(request("period=custom&from=2024-03-01&to=2024-03-01"));
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain("ORDER-CSV-499");
    expect(first).not.toContain("ORDER-CSV-500");
    const [initial] = await auditFor(response);
    expect(initial.after_state).toMatchObject({ batch: 1, row_count: 500, order_ids: orders.slice(0, 500).map(order => order.id) });
    if (failSecond) {
      await expect(reader.read()).rejects.toBeInstanceOf(DatabaseError);
      expect(await auditFor(response)).toHaveLength(1);
    } else {
      expect(new TextDecoder().decode((await reader.read()).value)).toContain("ORDER-CSV-500");
      expect((await reader.read()).done).toBe(true);
      const events = await auditFor(response);
      expect(events).toHaveLength(2);
      const subsequent = events.find(event => event.action === "ORDER_HISTORY_EXPORT_BATCH")!;
      expect(subsequent.entity_id).toBe(initial.entity_id);
      expect(subsequent.after_state).toMatchObject({ batch: 2, row_count: 1, order_ids: ["ORDER-CSV-500"] });
    }
  });
});
