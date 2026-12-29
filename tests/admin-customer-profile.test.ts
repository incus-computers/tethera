import { describe, expect, it } from "vitest";
import { GET as getCustomerProfile } from "@/app/api/admin/customers/[id]/route";
import { fixtureCookie, staffRequest } from "./support/session";

const origin = "http://localhost";
function staffGet(id: string, role: string) {
  return staffRequest(`${origin}/api/admin/customers/${encodeURIComponent(id)}`, {
    method: "GET",
    headers: { cookie: fixtureCookie(role) },
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("GET /api/admin/customers/[id]", () => {
  it("returns registered customer profile, orders, and warranty coverage for authorized roles", async () => {
    const res = await getCustomerProfile(staffGet("cust-002", "SUPER_ADMIN"), ctx("cust-002"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.customer.id).toBe("cust-002");
    expect(data.customer.is_registered).toBe(true);
    expect(data.orders.length).toBeGreaterThanOrEqual(1);
    expect(data.warranties.length).toBeGreaterThanOrEqual(1);
    const firstWarranty = data.warranties[0];
    expect(firstWarranty.orderNumber).toBe("INC20260902");
    expect(firstWarranty.status).toBe("active");
    expect(firstWarranty.daysRemaining).toBeGreaterThan(0);
    expect(firstWarranty.expiresAt).toBeTruthy();
    expect(data.orders[0].pickup_code).toBeUndefined();
  });

  it("falls back to order details for non-registered customer IDs like demo ord-1006", async () => {
    const res = await getCustomerProfile(staffGet("cust-006", "SUPPORT_AGENT"), ctx("cust-006"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.customer.full_name).toBe("Grace Tan");
    expect(data.customer.is_registered).toBe(false);
    expect(data.orders.length).toBe(1);
    expect(data.warranties.length).toBeGreaterThanOrEqual(1);
  });

  it("returns 404 for unknown customer IDs and 403 for roles without customers:read", async () => {
    const denied = await getCustomerProfile(staffGet("cust-002", "FULFILLMENT_OPERATOR"), ctx("cust-002"));
    expect(denied.status).toBe(403);

    const missing = await getCustomerProfile(staffGet("cust-does-not-exist", "SUPER_ADMIN"), ctx("cust-does-not-exist"));
    expect(missing.status).toBe(404);
  });
});
