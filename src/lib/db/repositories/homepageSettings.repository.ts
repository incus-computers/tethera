import "server-only";
import { BaseRepository } from "./base.repository";
import { DEFAULT_HOMEPAGE_LAYOUT, HomepageLayoutConfig } from "@/lib/data/homepageConfig";
import { DatabaseError } from "../errors";
import { auditIdentity, staffRpcCall, type StaffAuditActor } from "@/lib/admin/audit";
import { auditLogRepository } from "./auditLog.repository";
import { demoTransaction } from "@/lib/inventory/demoTransaction";

interface HomepageSettingsRow {
  id: string;
  modules: HomepageLayoutConfig["modules"];
  custom_pc_hero: HomepageLayoutConfig["customPcHero"];
  featured_prebuilt_ids: string[];
  updated_at?: string;
}
export class HomepageSettingsRepository extends BaseRepository<HomepageSettingsRow> {
  constructor() {
    super("storefront_settings", [{ id: "homepage", modules: DEFAULT_HOMEPAGE_LAYOUT.modules, custom_pc_hero: DEFAULT_HOMEPAGE_LAYOUT.customPcHero, featured_prebuilt_ids: DEFAULT_HOMEPAGE_LAYOUT.featuredPrebuiltIds }]);
  }
  async getLayout(): Promise<HomepageLayoutConfig> {
    const row = await this.findById("homepage");
    // A successful empty settings table means the documented initial layout.
    // Errors are thrown by the repository and never interpreted as "no settings".
    return row ? { modules: row.modules, customPcHero: row.custom_pc_hero, featuredPrebuiltIds: row.featured_prebuilt_ids } : structuredClone(DEFAULT_HOMEPAGE_LAYOUT);
  }
  async saveLayout(input: Partial<HomepageLayoutConfig>, actor: StaffAuditActor): Promise<HomepageLayoutConfig> {
    const client = this.getClient();
    if (client) {
      const saved = await this.execute<HomepageLayoutConfig>("saveLayout",
        client.rpc(...staffRpcCall("save_staff_homepage", { input, defaults: DEFAULT_HOMEPAGE_LAYOUT }, actor)));
      if (!saved) throw new DatabaseError("saveLayout", "storefront_settings");
      return saved;
    }
    return demoTransaction(async () => {
      const current = await this.findById("homepage");
      const previous = await this.getLayout();
      const layout = { ...previous, ...input, customPcHero: { ...previous.customPcHero, ...input.customPcHero } };
      const row: HomepageSettingsRow = { id: "homepage", modules: layout.modules, custom_pc_hero: layout.customPcHero, featured_prebuilt_ids: layout.featuredPrebuiltIds, updated_at: new Date().toISOString() };
      const saved = current ? await this.update("homepage", row) : await this.create(row);
      if (!saved) throw new DatabaseError("saveLayout", "storefront_settings");
      const changed = (Object.keys(input) as Array<keyof HomepageLayoutConfig>)
        .filter(key => JSON.stringify(previous[key]) !== JSON.stringify(layout[key])).sort();
      if (changed.length) {
        await auditLogRepository.log({
          ...auditIdentity(actor, actor.role), action: "HOMEPAGE_LAYOUT_UPDATED", entity_type: "storefront", entity_id: "homepage",
          before_state: { enabled_modules: previous.modules.filter(module => module.enabled).length, featured_systems: previous.featuredPrebuiltIds.length },
          after_state: { enabled_modules: layout.modules.filter(module => module.enabled).length, featured_systems: layout.featuredPrebuiltIds.length },
          changed_fields: changed,
        });
      }
      return layout;
    });
  }
}
export const homepageSettingsRepository = new HomepageSettingsRepository();
