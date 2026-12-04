import "server-only";
import { BaseRepository } from "./base.repository";
import { AdminAuditLogRow } from "../types";
import { auditState } from "@/lib/admin/audit";
import { DatabaseError } from "../errors";

const INITIAL_SAMPLE_AUDIT_LOGS: AdminAuditLogRow[] = [
  {
    id: "log-sys-001",
    actor_id: "admin-super",
    actor_name: "Master Superadmin",
    role: "SUPER_ADMIN",
    action: "SYSTEM_INITIALIZED",
    entity_type: "system",
    entity_id: "sys-01",
    before_state: null,
    after_state: { version: "1.0.0", status: "online" },
    ip_address: "127.0.0.1",
    user_agent: "Tethera System Kernel/1.0",
    created_at: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
  },
  {
    id: "log-catalog-002",
    actor_id: "admin-catalog",
    actor_name: "Catalog Lead",
    role: "CATALOG_MANAGER",
    action: "CATALOG_PROMOTION_SYNCED",
    entity_type: "promotion",
    entity_id: "promo-fest2026",
    before_state: { is_active: false },
    after_state: { is_active: true, code: "WHITEFEST2026" },
    ip_address: "103.14.22.8",
    user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    created_at: new Date(Date.now() - 1000 * 60 * 60 * 6).toISOString(),
  },
];

export class AuditLogRepository extends BaseRepository<AdminAuditLogRow> {
  constructor() {
    super("admin_audit_logs", INITIAL_SAMPLE_AUDIT_LOGS);
  }

  /**
   * Appends an immutable audit log entry capturing a staff administrative mutation (ADMIN-06)
   */
  async log(
    entry: Omit<AdminAuditLogRow, "id" | "created_at">
  ): Promise<AdminAuditLogRow> {
    const row = {
      ...entry,
      before_state: auditState(entry.entity_type, entry.before_state),
      after_state: auditState(entry.entity_type, entry.after_state),
    };
    const client = this.getClient();
    if (!client) return this.create({ ...row, created_at: new Date().toISOString() });
    const created = await this.execute<AdminAuditLogRow>("append", client.from(this.tableName).insert(row).select().single());
    if (!created) throw new DatabaseError("append", this.tableName);
    return created;
  }

  /**
   * Retrieves recent audit log entries, optionally filtered by entity type
   */
  async getRecentLogs(
    limit: number = 50,
    entityType?: string,
    scope?: readonly string[],
  ): Promise<AdminAuditLogRow[]> {
    if (scope && entityType && !scope.includes(entityType)) return [];
    if (scope && !entityType) {
      if (!scope.length) return [];
      const client = this.getClient();
      if (!client) {
        const rows = await this.findMany({}, { orderBy: "created_at", orderDirection: "desc" });
        return rows.filter(row => scope.includes(row.entity_type)).slice(0, limit);
      }
      return await this.execute<AdminAuditLogRow[]>("scopedAudit", client.from(this.tableName).select("*")
        .in("entity_type", scope).order("created_at", { ascending: false }).order("id").limit(limit)) || [];
    }
    return this.findMany(entityType ? { entity_type: entityType } : {}, {limit,orderBy:"created_at",orderDirection:"desc"});
  }
}

export const auditLogRepository = new AuditLogRepository();
