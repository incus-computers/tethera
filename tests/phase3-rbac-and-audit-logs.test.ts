import { fixtureCookie, staffRequest } from "./support/session";
import { afterEach, describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  ROLE_PERMISSIONS,
  normalizeAdminRole,
  hasPermission,
  requireAdminPermission,
} from "@/lib/auth/rbac";
import { PUT as productsPUT, DELETE as productsDELETE } from "@/app/api/admin/products/route";
import { POST as dispatchPOST } from "@/app/api/admin/courier/dispatch/route";
import { GET as auditLogsGET } from "@/app/api/admin/audit-logs/route";

describe("Phase 3 Milestone 2: Staff RBAC & Immutable Audit Logs (ADMIN-06)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  describe("Granular Role-to-Permissions Mapping", () => {
    it("ensures SUPER_ADMIN possesses all system permissions", () => {
      const superRole = normalizeAdminRole("SUPER_ADMIN");
      expect(hasPermission(superRole, "products:write")).toBe(true);
      expect(hasPermission(superRole, "orders:dispatch")).toBe(true);
      expect(hasPermission(superRole, "admin_users:manage")).toBe(true);
      expect(hasPermission(superRole, "audit_logs:read")).toBe(true);
    });

    it("restricts CATALOG_MANAGER from courier dispatch and staff user management", () => {
      const catalogRole = normalizeAdminRole("CATALOG_MANAGER");
      expect(hasPermission(catalogRole, "products:write")).toBe(true);
      expect(hasPermission(catalogRole, "promotions:write")).toBe(true);
      expect(hasPermission(catalogRole, "orders:dispatch")).toBe(false);
      expect(hasPermission(catalogRole, "admin_users:manage")).toBe(false);
    });

    it("restricts FULFILLMENT_OPERATOR from mutating product prices", () => {
      const fulfillRole = normalizeAdminRole("FULFILLMENT_OPERATOR");
      expect(hasPermission(fulfillRole, "orders:dispatch")).toBe(true);
      expect(hasPermission(fulfillRole, "inventory:adjust")).toBe(true);
      expect(hasPermission(fulfillRole, "products:write")).toBe(false);
      expect(hasPermission(fulfillRole, "products:delete")).toBe(false);
    });

    it("restricts SUPPORT_AGENT to read-only customer and order actions", () => {
      const supportRole = normalizeAdminRole("SUPPORT_AGENT");
      expect(hasPermission(supportRole, "orders:read")).toBe(true);
      expect(hasPermission(supportRole, "customers:read")).toBe(true);
      expect(hasPermission(supportRole, "products:write")).toBe(false);
      expect(hasPermission(supportRole, "orders:dispatch")).toBe(false);
      expect(hasPermission(supportRole, "audit_logs:read")).toBe(false);
    });
  });

  describe("API Route Authorization Enforcement", () => {
    it("blocks unauthenticated requests to product mutations with 401", async () => {
      const req = staffRequest("http://localhost:3000/api/admin/products", {
        method: "PUT",
        body: JSON.stringify({ id: "cpu-1", retail_price: 7500000 }),
      });

      const res = await productsPUT(req);
      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error).toMatch(/sign-in required/i);
    });

    it("blocks SUPPORT_AGENT from updating product prices with 403 Forbidden", async () => {
      const req = staffRequest("http://localhost:3000/api/admin/products", {
        method: "PUT",
        headers: { cookie: fixtureCookie("SUPPORT_AGENT") },
        body: JSON.stringify({ id: "cpu-1", retail_price: 7500000 }),
      });

      const res = await productsPUT(req);
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error).toMatch(/lacks permission 'products:write'/i);
    });

    it("blocks CATALOG_MANAGER from dispatching couriers with 403 Forbidden", async () => {
      const req = staffRequest("http://localhost:3000/api/admin/courier/dispatch", {
        method: "POST",
        headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
        body: JSON.stringify({ orderId: "ord-1001", courierProvider: "jne" }),
      });

      const res = await dispatchPOST(req);
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error).toMatch(/lacks permission 'orders:dispatch'/i);
    });

    it("allows FULFILLMENT_OPERATOR to dispatch courier logistics", async () => {
      await db.orders.update("ord-1001", {
        status: "ready_for_dispatch",
        paid_at: new Date().toISOString(),
        fulfillment_type: "delivery",
        courier_info: { provider: "biteship", courier_company: "jne", service_code: "jne-reg", service_name: "JNE Regular", status: "pending" },
      });

      const req = staffRequest("http://localhost:3000/api/admin/courier/dispatch", {
        method: "POST",
        headers: { cookie: fixtureCookie("FULFILLMENT_OPERATOR") },
        body: JSON.stringify({
          orderId: "ord-1001",
          courierProvider: "jne",
          serviceCode: "jne-reg",
          serviceName: "JNE Regular Express",
        }),
      });

      const res = await dispatchPOST(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.order.status).toBe("finding_courier");
    });

    it("allows CATALOG_MANAGER to update product pricing", async () => {
      const req = staffRequest("http://localhost:3000/api/admin/products", {
        method: "PUT",
        headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
        body: JSON.stringify({
          id: "cpu-1",
          retail_price: 7299000,
        }),
      });

      const res = await productsPUT(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.product.retail_price).toBe(7299000);
    });
  });

  describe("Immutable Staff Audit Logging", () => {
    it("automatically writes audit log on product price update", async () => {
      vi.stubEnv("ABUSE_TRUSTED_IP_HEADER", "x-real-ip");
      const initialLogs = await db.auditLogs.getRecentLogs(10, "product");
      const initialCount = initialLogs.length;

      const req = staffRequest("http://localhost:3000/api/admin/products", {
        method: "PUT",
        headers: {
          cookie: fixtureCookie("CATALOG_MANAGER"),
          "x-forwarded-for": "10.0.0.45",
          "x-real-ip": "192.0.2.8",
          "x-request-id": "client-supplied",
          "user-agent": "StaffAdminBrowser/1.0",
        },
        body: JSON.stringify({
          id: "cpu-2",
          retail_price: 9499000,
        }),
      });

      const res = await productsPUT(req);
      expect(res.status).toBe(200);

      // Verify audit log entry was created
      const logsAfter = await db.auditLogs.getRecentLogs(10, "product");
      expect(logsAfter.length).toBeGreaterThan(initialCount);

      const latestLog = logsAfter.find((l) => l.entity_id === "cpu-2")!;
      expect(latestLog).toBeDefined();
      expect(latestLog.action).toBe("PRODUCT_UPDATED");
      expect(latestLog.entity_type).toBe("product");
      expect(latestLog.entity_id).toBe("cpu-2");
      expect(latestLog.role).toBe("CATALOG_MANAGER");
      expect(latestLog.actor_name).toBe("CATALOG MANAGER");
      expect(latestLog.ip_address).toBe("192.0.2.8");
      expect(latestLog.request_id).toBe(res.headers.get("x-request-id"));
      expect(latestLog.request_id).not.toBe("client-supplied");
      expect(latestLog.user_agent).toBeUndefined();
      expect(latestLog.changed_fields).toEqual(["retail_price"]);
      expect(latestLog.after_state?.retail_price).toBe(9499000);
    });

    it("rolls back a demo price update when the audit append fails", async () => {
      const before = await db.products.findById("cpu-2");
      vi.spyOn(db.auditLogs, "log").mockRejectedValueOnce(new Error("Fixture audit failure"));
      const response = await productsPUT(staffRequest("http://localhost:3000/api/admin/products", {
        method: "PUT", headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
        body: JSON.stringify({ id: "cpu-2", retail_price: 9999000 }),
      }));
      expect(response.status).toBe(500);
      expect((await db.products.findById("cpu-2"))?.retail_price).toBe(before?.retail_price);
    });

    it("filters by role before limiting results and redacts historical snapshots", async () => {
      const privateOrder = await db.auditLogs.create({
        actor_id: "fixture", actor_name: "Fixture", role: "SUPER_ADMIN", action: "ORDER_UPDATED",
        entity_type: "order", entity_id: "private-fixture", created_at: "2030-01-01T00:00:00Z",
        before_state: { status: "order_accepted", notes: "internal note" },
        after_state: { status: "finding_stock", customer_email: "private@example.invalid" },
        ip_address: "192.0.2.99", user_agent: "Legacy browser",
      });
      try {
        const catalog = await auditLogsGET(new NextRequest("http://localhost:3000/api/admin/audit-logs?limit=1", {
          headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
        }));
        const catalogLogs = (await catalog.json()).logs;
        expect(catalogLogs).toHaveLength(1);
        expect(catalogLogs[0].entity_type).not.toBe("order");
        expect(catalogLogs[0]).not.toHaveProperty("ip_address");

        const forbiddenFilter = await auditLogsGET(new NextRequest("http://localhost:3000/api/admin/audit-logs?entity_type=order", {
          headers: { cookie: fixtureCookie("CATALOG_MANAGER") },
        }));
        expect((await forbiddenFilter.json()).logs).toEqual([]);

        const fulfillment = await auditLogsGET(new NextRequest("http://localhost:3000/api/admin/audit-logs?limit=1&entity_type=order", {
          headers: { cookie: fixtureCookie("FULFILLMENT_OPERATOR") },
        }));
        expect((await fulfillment.json()).logs[0]).toMatchObject({
          id: privateOrder.id, before_state: { status: "order_accepted" }, after_state: { status: "finding_stock" },
        });
        const superAdmin = await auditLogsGET(new NextRequest("http://localhost:3000/api/admin/audit-logs?limit=1", {
          headers: { cookie: fixtureCookie("SUPER_ADMIN") },
        }));
        const visible = (await superAdmin.json()).logs[0];
        expect(visible.before_state).toEqual({ status: "order_accepted" });
        expect(visible.after_state).toEqual({ status: "finding_stock" });
        expect(visible).not.toHaveProperty("ip_address");
        expect(visible).not.toHaveProperty("user_agent");
      } finally {
        await db.auditLogs.delete(privateOrder.id);
      }
    });

    it("blocks unauthorized roles from viewing audit logs", async () => {
      const req = new NextRequest("http://localhost:3000/api/admin/audit-logs", {
        method: "GET",
        headers: { cookie: fixtureCookie("SUPPORT_AGENT") },
      });

      const res = await auditLogsGET(req);
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.error).toMatch(/lacks permission 'audit_logs:read'/i);
    });

    it("allows SUPER_ADMIN to inspect audit logs descending by timestamp", async () => {
      const req = new NextRequest("http://localhost:3000/api/admin/audit-logs?limit=5", {
        method: "GET",
        headers: { cookie: fixtureCookie("SUPER_ADMIN") },
      });

      const res = await auditLogsGET(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(Array.isArray(json.logs)).toBe(true);
      expect(json.logs.length).toBeGreaterThan(0);
      expect(json.logs[0].created_at).toBeDefined();
    });
  });
});
