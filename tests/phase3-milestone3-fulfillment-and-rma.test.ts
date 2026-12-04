import { randomUUID } from "crypto";
import { fixtureCookie, staffRequest } from "./support/session";
// @ts-ignore
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  GET as fulfillmentsGET,
  POST as fulfillmentsPOST,
} from "@/app/api/admin/fulfillments/route";
import {
  GET as customerRmaGET,
  POST as customerRmaPOST,
} from "@/app/api/orders/rma/route";
import {
  GET as adminRmaGET,
  PUT as adminRmaPUT,
  POST as adminRmaPOST,
} from "@/app/api/admin/rma/route";

describe("Phase 3 Milestone 3: Split Fulfillment & RMA Return / Refund Engine", () => {
  describe("Multi-Carrier Split Fulfillment (/api/admin/fulfillments)", () => {
    it("blocks SUPPORT_AGENT lacking orders:dispatch with 403 Forbidden", async () => {
      const req = staffRequest("http://localhost:3000/api/admin/fulfillments", {
        method: "POST",
        headers: { cookie: fixtureCookie("SUPPORT_AGENT") },
        body: JSON.stringify({
          orderId: "ord-1002",
          carrier: "sicepat",
          items: [{ orderItemId: "item-3", quantity: 1 }],
        }),
      });

      const res = await fulfillmentsPOST(req);
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error).toMatch(/lacks permission 'orders:dispatch'/i);
    });

    it.each([undefined, "quote", "book"])("routes retired split delivery action %s to whole-order dispatch", async action => {
      const before = await db.fulfillments.getFulfillmentsByOrder("ord-1002");
      const req = staffRequest("http://localhost:3000/api/admin/fulfillments", {
        method: "POST",
        headers: { cookie: fixtureCookie("FULFILLMENT_OPERATOR") },
        body: JSON.stringify({ action, orderId: "ord-1002", carrier: "jne", items: [{ orderItemId: "item-3", quantity: 1 }] }),
      });
      const response = await fulfillmentsPOST(req);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: expect.stringMatching(/whole order/i) });
      expect(await db.fulfillments.getFulfillmentsByOrder("ord-1002")).toEqual(before);
    });

    it("retrieves historical fulfillments and line-item allocations via GET", async () => {
      await db.fulfillments.createSplitFulfillment("ord-1002", {
        carrier: "jne", serviceCode: "reg", waybillId: "HISTORICAL-WAYBILL", items: [{ orderItemId: "item-3", quantity: 1 }],
      });
      const req = new NextRequest(
        "http://localhost:3000/api/admin/fulfillments?orderId=ord-1002",
        {
          method: "GET",
          headers: { cookie: fixtureCookie("FULFILLMENT_OPERATOR") },
        }
      );

      const res = await fulfillmentsGET(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(Array.isArray(json.fulfillments)).toBe(true);
      expect(json.fulfillments.length).toBeGreaterThan(0);
      expect(json.fulfillments[0].items.length).toBeGreaterThan(0);
    });
  });

  describe("Customer Return Request RMA Submission (/api/orders/rma)", () => {
    it("rejects RMA submission when customer email does not match order record", async () => {
      const req = new NextRequest("http://localhost:3000/api/orders/rma", {
        method: "POST",
        body: JSON.stringify({
          orderNumber: "TET-2026-0901",
          email: "wrong.email@domain.com",
          reason: "defective_hardware",
        }),
      });

      const res = await customerRmaPOST(req);
      expect(res.status).toBe(404);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error).toMatch(/not found/i);
    });

    it("creates RMA return request for authentic customer order", async () => {
      await db.orders.update("ord-1001",{paid_at:new Date().toISOString()});
      const order = await db.orders.findById("ord-1001");
      expect(order).toBeDefined();

      const req = new NextRequest("http://localhost:3000/api/orders/rma", {
        method: "POST",
        headers: {cookie:fixtureCookie("alex.gamer@example.com")},
        body: JSON.stringify({
          orderNumber: order!.order_number,
          email: order!.customer_email,
          reason: "defective_hardware",
          customerNotes: "GPU artifacting during 3D gaming load.",
        }),
      });

      const res = await customerRmaPOST(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.returnRequest.rma_number).toMatch(/^RMA-/);
      expect(json.returnRequest.status).toBe("requested");

      // Verify customer can query their active return request
      const getReq = new NextRequest(
        `http://localhost:3000/api/orders/rma?orderNumber=${order!.order_number}&email=${order!.customer_email}`,
        { method: "GET",headers:{cookie:fixtureCookie("alex.gamer@example.com")} }
      );
      const getRes = await customerRmaGET(getReq);
      expect(getRes.status).toBe(200);
      const getJson = await getRes.json();
      expect(getJson.returnRequests.length).toBeGreaterThan(0);
    });
  });

  describe("Staff RMA Management & Financial Refund Processing (/api/admin/rma)", () => {
    let createdRmaId: string;

    it("allows staff to list and update RMA status to approved", async () => {
      const listReq = new NextRequest("http://localhost:3000/api/admin/rma", {
        method: "GET",
        headers: { cookie: fixtureCookie("SUPPORT_AGENT") },
      });

      const listRes = await adminRmaGET(listReq);
      expect(listRes.status).toBe(200);
      const listJson = await listRes.json();
      expect(listJson.returnRequests.length).toBeGreaterThan(0);

      const targetRma = listJson.returnRequests[0];
      createdRmaId = targetRma.id;

      // Staff transitions RMA status to approved
      const putReq = staffRequest("http://localhost:3000/api/admin/rma", {
        method: "PUT",
        headers: { cookie: fixtureCookie("SUPER_ADMIN") },
        body: JSON.stringify({
          rmaId: createdRmaId,
          status: "approved",
          adminNotes: "Return authorized. Customer instructed to ship item to Flagship Store.",
        }),
      });

      const putRes = await adminRmaPUT(putReq);
      expect(putRes.status).toBe(200);
      const putJson = await putRes.json();
      expect(putJson.success).toBe(true);
      expect(putJson.returnRequest.status).toBe("approved");
    });

    it("processes a dummy refund without automatically restocking or completing inspection", async () => {
      // Find order to refund (e.g. ord-1001)
      const order = await db.orders.findById("ord-1001");
      expect(order).toBeDefined();

      const initialInv = await db.inventory.getByProductAndStore("cpu-1");
      const initialStock = initialInv?.stock_on_hand || 0;

      const refundReq = staffRequest("http://localhost:3000/api/admin/rma", {
        method: "POST",
        headers: {
          cookie: fixtureCookie("SUPER_ADMIN"),
          "x-forwarded-for": "10.0.0.8",
          "Idempotency-Key":randomUUID(),
        },
        body: JSON.stringify({
          orderId: order!.id,
          returnRequestId: createdRmaId,
          amount: order!.total,
          reason: "Approved RMA replacement credit",
          restockInventory: false,
        }),
      });

      const refundRes = await adminRmaPOST(refundReq);
      expect(refundRes.status).toBe(200);
      const refundJson = await refundRes.json();
      expect(refundJson.success).toBe(true);
      expect(refundJson.refund.amount).toBe(order!.total);
      expect(refundJson.orderStatus).toBe("refunded");

      // Verify order status is updated to refunded
      const updatedOrder = await db.orders.findById(order!.id);
      expect(updatedOrder?.status).toBe("refunded");

      // Verify inventory was restocked (on hand increased)
      const afterInv = await db.inventory.getByProductAndStore("cpu-1");
      expect(afterInv?.stock_on_hand).toBe(initialStock);

      // Verify linked RMA was completed
      const updatedRma = await db.rma.returnRequests.findById(createdRmaId);
      expect(updatedRma?.status).toBe("approved");

      // Verify audit log recorded REFUND_CONFIRMED
      const auditLogs = await db.auditLogs.getRecentLogs(5, "refund");
      expect(auditLogs.length).toBeGreaterThan(0);
      expect(auditLogs[0].action).toBe("REFUND_CONFIRMED");
    });
  });
});
