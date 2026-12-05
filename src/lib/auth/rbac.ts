import "server-only";
import { NextRequest } from "next/server";
import { verifyAdminClearance, AdminUser } from "./adminAuth";
import { AdminRole } from "../db/types";

export type AdminPermission =
  | "privacy:read"
  | "privacy:manage"
  | "operations:read"
  // Product Catalog
  | "products:read"
  | "products:write"
  | "products:delete"
  // Orders & Fulfillment Logistics
  | "orders:read"
  | "orders:write"
  | "orders:dispatch"
  | "orders:export"
  // Inventory
  | "inventory:read"
  | "inventory:adjust"
  | "purchasing:manage"
  // Promotions
  | "promotions:read"
  | "promotions:write"
  // Customer CRM
  | "customers:read"
  | "customers:write"
  | "customers:export"
  // Refunds & RMA
  | "refunds:read"
  | "refunds:write"
  | "returns:inspect"
  // Administration & Audit
  | "admin_users:manage"
  | "audit_logs:read"
  | "jobs:read"
  | "jobs:manage";

/**
 * Role to Granular Permissions Matrix (ADMIN-06)
 */
export const ROLE_PERMISSIONS: Record<AdminRole, AdminPermission[]> = {
  SUPER_ADMIN: [
    "privacy:read", "privacy:manage", "operations:read",
    "jobs:read", "jobs:manage",
    "products:read",
    "products:write",
    "products:delete",
    "orders:read",
    "orders:write",
    "orders:dispatch",
    "orders:export",
    "inventory:read",
    "inventory:adjust",
    "purchasing:manage",
    "promotions:read",
    "promotions:write",
    "customers:read",
    "customers:write",
    "customers:export",
    "refunds:read",
    "refunds:write",
    "returns:inspect",
    "admin_users:manage",
    "audit_logs:read",
  ],
  CATALOG_MANAGER: [
    "products:read",
    "products:write",
    "products:delete",
    "promotions:read",
    "promotions:write",
    "inventory:read",
    "inventory:adjust",
    "purchasing:manage",
    "orders:read",
    "audit_logs:read",
  ],
  FULFILLMENT_OPERATOR: [
    "jobs:read",
    "orders:read",
    "orders:write",
    "orders:dispatch",
    "inventory:read",
    "inventory:adjust",
    "products:read",
    "refunds:read",
    "returns:inspect",
    "audit_logs:read",
  ],
  SUPPORT_AGENT: [
    "jobs:read",
    "orders:read",
    "customers:read",
    "refunds:read",
    "products:read",
    "promotions:read",
  ],
};

/**
 * Normalizes string roles from tokens or legacy sessions to canonical AdminRole
 */
export function normalizeAdminRole(roleString?: string): AdminRole {
  if (!roleString) return "SUPPORT_AGENT";
  if (Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, roleString)) return roleString as AdminRole;
  return "SUPPORT_AGENT";
}

/**
 * Checks if a specific AdminRole possesses a given permission
 */
export function hasPermission(role: AdminRole | string, permission: AdminPermission): boolean {
  if (!Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, role)) return false;
  const canonicalRole = role as AdminRole;
  const permissions = ROLE_PERMISSIONS[canonicalRole] || [];
  return permissions.includes(permission);
}

/**
 * RBAC Route Middleware Guard: enforces that the requesting staff member possesses the required permission.
 */
export async function requireAdminPermission(
  req: NextRequest,
  permission: AdminPermission
): Promise<{ authorized: boolean; user?: AdminUser; status?: number; error?: string }> {
  const clearance = await verifyAdminClearance(req);

  if (!clearance.authorized || !clearance.user) {
    return {
      authorized: false,
      status: 401,
      error: clearance.error || "Administrative authentication clearance required.",
    };
  }

  const role = normalizeAdminRole(clearance.user.role);
  if (!hasPermission(role, permission)) {
    return {
      authorized: false,
      status: 403,
      error: `Forbidden: Staff role '${role}' lacks permission '${permission}'.`,
    };
  }

  return {
    authorized: true,
    user: clearance.user,
  };
}

/**
 * Authorizes admin request by required roles or permissions
 */
export async function authorizeAdminRequest(
  req: NextRequest,
  allowedRoles: AdminRole[] = ["SUPER_ADMIN"]
): Promise<{ authorized: boolean; user: AdminUser; role: AdminRole; error?: string }> {
  const clearance = await verifyAdminClearance(req);
  if (!clearance.authorized || !clearance.user) {
    return {
      authorized: false,
      user: {} as AdminUser,
      role: "SUPPORT_AGENT",
      error: clearance.error || "Administrative clearance required.",
    };
  }

  const role = normalizeAdminRole(clearance.user.role);
  if (role === "SUPER_ADMIN" || allowedRoles.includes(role)) {
    return {
      authorized: true,
      user: { ...clearance.user, role },
      role,
    };
  }

  return {
    authorized: false,
    user: { ...clearance.user, role },
    role,
    error: `Forbidden: role '${role}' lacks permission. Required: ${allowedRoles.join(", ")}`,
  };
}

/**
 * Records an immutable audit log entry for staff actions
 */
export async function recordAdminAuditLog(
  req: NextRequest,
  user: AdminUser,
  entry: {
    action: string;
    entityType: string;
    entityId: string;
    beforeState?: Record<string, any> | null;
    afterState?: Record<string, any> | null;
  }
) {
  const { auditLogRepository } = await import("@/lib/db/repositories/auditLog.repository");
  const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "127.0.0.1";
  const userAgent = req.headers.get("user-agent") || "unknown";

  return auditLogRepository.log({
    actor_id: user.id,
    actor_name: user.name,
    role: user.role,
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    before_state: entry.beforeState || null,
    after_state: entry.afterState || null,
    ip_address: ip,
    user_agent: userAgent,
  });
}

