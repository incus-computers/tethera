import "server-only";
import type { AdminUser } from "@/lib/auth/adminAuth";
import { clientNetwork } from "@/lib/operations/abuse";
import { requestContext } from "@/lib/operations/telemetry";
import type { AdminAuditLogRow } from "@/lib/db/types";

export function staffAuditActor(req: Request, user: Pick<AdminUser, "id" | "name" | "role">) {
  const network = clientNetwork(req.headers, process.env.ABUSE_TRUSTED_IP_HEADER);
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    requestId: requestContext.getStore()?.requestId,
    ip: network === "shared" ? undefined : network,
  };
}

export type StaffAuditActor = ReturnType<typeof staffAuditActor>;
export type AuditActor = StaffAuditActor | string;
export const auditActorId = (actor: AuditActor) => typeof actor === "string" ? actor : actor.id;

export function auditIdentity(actor: AuditActor, fallbackRole: string) {
  return typeof actor === "string"
    ? { actor_id: actor, actor_name: actor, role: fallbackRole }
    : { actor_id: actor.id, actor_name: actor.name, role: actor.role, request_id: actor.requestId, ip_address: actor.ip };
}

export function staffRpcCall(command: string, args: Record<string, unknown>, actor?: AuditActor) {
  return actor && typeof actor !== "string"
    ? ["run_staff_audit_command", { p_command: command, p_args: args, p_actor: actor }] as const
    : [command, args] as const;
}

const stateFields: Record<string, readonly string[]> = {
  product: ["sku", "name", "brand", "category_slug", "retail_price", "sale_price", "cost_price", "warranty_months", "is_active", "pc_builder_slot", "kind", "variant_id", "revision", "weight_grams", "length_cm", "width_cm", "height_cm", "handling", "variants_share_package", "serial_tracking_enabled"],
  promotion: ["code", "discount_type", "discount_value", "min_spend", "max_discount", "is_active", "start_date", "end_date", "starts_at", "ends_at", "usage_limit", "max_global_uses", "max_uses_per_user"],
  banner: ["type", "is_active", "display_order", "hide_overlay"],
  inventory: ["store_id", "variant_id", "stock_on_hand", "stock_reserved", "low_stock_threshold", "reason_code", "delta"],
  order: ["status", "notes_changed", "serials_recorded"],
  order_history_export: ["period", "from", "to", "start_at", "end_before", "scope", "batch", "row_count"],
  fulfillment: ["orderStatus", "fulfillmentNumber", "carrier", "itemsCount", "nextOrderStatus"],
  shipping_operation: ["order_id", "orderId", "status", "insured_value", "items_count"],
  refund: ["order_id", "amount", "order_status", "status"],
  rma: ["status", "receipt_id", "items_count", "notes_changed", "bench_test_id", "order_item_id", "bench_result", "decision_id", "decision_outcome", "bench_test_count"],
  catalog: ["totalRows"],
  category: ["name", "slug"],
  purchasing: ["supplier_id", "order_id", "receipt_id", "revision", "ordered_units", "received_units"],
  storefront: ["enabled_modules", "featured_systems"],
  system: ["version", "status"],
};

function scalar(value: unknown) {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

export function auditState(entity: string, state: unknown): Record<string, unknown> | null {
  if (!state || typeof state !== "object" || Array.isArray(state)) return null;
  const source = state as Record<string, unknown>;
  const result = Object.fromEntries((Object.hasOwn(stateFields, entity) ? stateFields[entity] : [])
    .filter(key => scalar(source[key])).map(key => [key, source[key]]));
  if (entity === "catalog" && source.summary && typeof source.summary === "object") {
    const summary = source.summary as Record<string, unknown>;
    result.summary = Object.fromEntries(["created", "updated", "stockAdjusted"]
      .filter(key => typeof summary[key] === "number").map(key => [key, summary[key]]));
  }
  if (entity === "order_history_export" && Array.isArray(source.order_ids) && source.order_ids.length <= 500 &&
      source.order_ids.every(id => typeof id === "string" && id.length > 0)) {
    result.order_ids = source.order_ids;
  }
  return result;
}

const scopes: Record<string, readonly string[]> = {
  CATALOG_MANAGER: ["product", "promotion", "catalog", "category", "inventory", "storefront", "purchasing"],
  FULFILLMENT_OPERATOR: ["order", "inventory", "fulfillment", "shipping_operation", "refund", "rma"],
};

export function auditScope(role: string) {
  return role === "SUPER_ADMIN" ? undefined : Object.hasOwn(scopes, role) ? scopes[role] : [];
}

export function publicAuditEntry(entry: AdminAuditLogRow, role: string) {
  const { id, actor_id, actor_name, action, entity_type, entity_id, created_at, request_id } = entry;
  return {
    id, actor_id, actor_name, role: entry.role, action, entity_type, entity_id, created_at, request_id,
    before_state: auditState(entity_type, entry.before_state),
    after_state: auditState(entity_type, entry.after_state),
    changed_fields: entry.changed_fields ?? [],
    ...(role === "SUPER_ADMIN" && request_id ? { ip_address: entry.ip_address } : {}),
  };
}
