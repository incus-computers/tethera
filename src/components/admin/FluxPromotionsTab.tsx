"use client";

import React, { useState } from "react";
import { ArrowLeft, ChevronDown, ExternalLink, Plus, Search } from "lucide-react";
import { homepageSectionName, type HomepageModuleItem, type CustomPcHeroConfig } from "@/lib/data/homepageConfig";
import type { DynamicBannerSlide, Promotion } from "@/lib/db/types";
import { HomepageLayoutList } from "./HomepageLayoutList";
import { BrandLogoEditor } from "./BrandLogoEditor";
import { DEFAULT_BRAND_LOGOS } from "@/lib/data/brandLogos";
import { HomepageBannerList } from "./HomepageBannerList";
import { FeaturedPrebuiltEditor } from "./FeaturedPrebuiltEditor";
import { formatRupiah } from "@/lib/utils/currency";
import styles from "./PromotionsWorkspace.module.css";

interface FluxPromotionsTabProps {
  banners: DynamicBannerSlide[];
  onReorderBanners: (previousIds: string[], orderedIds: string[]) => Promise<void>;
  openHomepageBanners: boolean;
  homepageModules: HomepageModuleItem[];
  setHomepageModules: React.Dispatch<React.SetStateAction<HomepageModuleItem[]>>;
  customPcHeroConfig: CustomPcHeroConfig;
  setCustomPcHeroConfig: React.Dispatch<React.SetStateAction<CustomPcHeroConfig>>;
  featuredPrebuiltIds: string[];

  promotions: Promotion[];
  handleResetHomepageModules: () => void;
  handleSaveHomepageModules: () => void;
  savingModules: boolean;
  handleSaveCustomPcHero: () => void;
  savingCustomPcHero: boolean;
  handleResetFeaturedPrebuilts: () => void;
  handleSaveFeaturedPrebuilts: (sectionName?: string) => void;
  savingFeaturedPrebuilts: boolean;
  handleMoveFeaturedPrebuilt: (index: number, direction: "up" | "down") => void;
  handleReplaceFeaturedPrebuilt: (index: number, id: string) => void;
  onDeleteBanner: (bannerId: string) => void;
  onToggleBannerActive: (bannerId: string, currentActive: boolean) => void;
  onOpenNewPromoModal: () => void;
  onTogglePromoActive: (promo: Promotion) => void;
  onDeletePromo: (id: string) => void;
}


const views = { coupons: "Discount codes", banners: "Homepage banners", layout: "Homepage layout" } as const;
type View = keyof typeof views;
const statuses = ["Active", "Scheduled", "Paused", "Expired", "Limit reached"] as const;
function codeStatus(p: Promotion, now: number) {
  const start = p.starts_at || p.start_date;
  const end = p.ends_at || p.end_date;
  const limit = p.max_global_uses ?? p.usage_limit;
  if (!p.is_active) return "Paused";
  if (start && Date.parse(start) > now) return "Scheduled";
  if (end && Date.parse(end) < now) return "Expired";
  if (limit != null && p.usage_count >= limit) return "Limit reached";
  return "Active";
}

function benefit(p: Promotion) {
  switch (p.discount_type) {
    case "percentage": return `${p.discount_value}% off`;
    case "fixed_amount": return `${formatRupiah(p.discount_value)} off`;
    case "free_shipping": return p.discount_value ? `Shipping up to ${formatRupiah(p.discount_value)} off` : "Free shipping";
    case "buy_x_get_y": return p.buy_x_get_y ? `Buy ${p.buy_x_get_y.buy_quantity} × ${p.buy_x_get_y.buy_sku}, get ${p.buy_x_get_y.get_discount_percent}% off ${p.buy_x_get_y.get_sku}` : "Buy X, get Y";
  }
}

const jakartaDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
function dateLabel(value: string | null | undefined, fallback: string) {
  return value ? jakartaDate.format(new Date(value)) : fallback;
}

function CodeList({ promotions, onOpenNewPromoModal, onTogglePromoActive, onDeletePromo }: Pick<FluxPromotionsTabProps,
  "promotions" | "onOpenNewPromoModal" | "onTogglePromoActive" | "onDeletePromo">) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All statuses");
  const now = Date.now();
  const term = query.trim().toLowerCase();
  const visible = promotions.filter(p => (status === "All statuses" || codeStatus(p, now) === status)
    && [p.code, p.title].some(text => text?.toLowerCase().includes(term)));

  return <>
    <header className={styles.heading}>
      <div><h2>Discount codes</h2><p>Review checkout offers, their dates and how often customers use them.</p></div>
      <button type="button" className={styles.primary} onClick={onOpenNewPromoModal}><Plus size={16} />Create discount code</button>
    </header>
    <div className={styles.dataPanel}>
      <div className={styles.filters}>
        <label className={styles.search}><Search size={17} /><input type="search" aria-label="Search discount codes" placeholder="Search code or campaign" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <select aria-label="Filter by code status" value={status} onChange={e => setStatus(e.target.value)}>{["All statuses", ...statuses].map(name => <option key={name}>{name}</option>)}</select>
      </div>
      {!visible.length && <p className={styles.empty}>{promotions.length ? "No codes match these filters." : "No discount codes yet."}
        {promotions.length > 0 && <button type="button" onClick={() => { setQuery(""); setStatus("All statuses"); }}>Clear filters</button>}
      </p>}
      {visible.map(p => {
        const limit = p.max_global_uses ?? p.usage_limit;
        const used = p.usage_count ?? 0;
        const percentUsed = limit && limit > 0 ? Math.min(100, used / limit * 100) : 0;
        const state = codeStatus(p, now);
        return <details key={p.id} className={styles.code}>
          <summary>
            <div><strong>{p.code}</strong><small>{p.title}</small></div>
            <span>{benefit(p)}</span>
            <span className={styles.state} data-state={state}>{state}</span>
            <span className={styles.uses}>{limit == null ? used : `${used} / ${limit}`} uses</span>
            <ChevronDown className={styles.chevron} size={16} aria-hidden="true" />
          </summary>
          <div className={styles.detail}>
            {p.description && <p>{p.description}</p>}
            <dl>
              <div><dt>Starts (WIB)</dt><dd>{dateLabel(p.starts_at || p.start_date, "Immediately")}</dd></div>
              <div><dt>Ends (WIB)</dt><dd>{dateLabel(p.ends_at || p.end_date, "No end date")}</dd></div>
              <div><dt>Minimum spend</dt><dd>{formatRupiah(p.min_spend ?? 0)}</dd></div>
              <div><dt>Maximum discount</dt><dd>{p.max_discount == null ? "No cap" : formatRupiah(p.max_discount)}</dd></div>
              <div><dt>Uses per customer</dt><dd>{p.max_uses_per_user ?? "Unlimited"}</dd></div>
              <div><dt>Discount given</dt><dd>{formatRupiah(p.total_discount_given ?? 0)}</dd></div>
            </dl>
            {limit != null && limit > 0 && <label className={styles.progress}>Redemptions · {used} of {limit}<progress value={percentUsed} max={100} /></label>}
            <div className={styles.actions}>
              <button type="button" onClick={() => onTogglePromoActive(p)}>{p.is_active ? "Pause code" : "Enable code"}</button>
              <button type="button" className={styles.danger} onClick={() => onDeletePromo(p.id)}>Delete code</button>
            </div>
          </div>
        </details>;
      })}
    </div>
  </>;
}

const heroFields = [
  ["topBadge", "Text above headline"], ["title", "Headline"], ["subtitle", "Subheading"],
  ["description", "Description"], ["primaryCtaText", "Primary button text"], ["primaryCtaLink", "Primary button link"],
  ["secondaryCtaText", "Secondary button text"], ["secondaryCtaLink", "Secondary button link"],
] as const;

export function FluxPromotionsTab(props: FluxPromotionsTabProps) {
  const [view, setView] = useState<View>(props.openHomepageBanners ? "banners" : "coupons");
  const [editor, setEditor] = useState<"brand_marquee" | "custom_pc_hero" | "prebuilt_systems" | null>(null);
  const { homepageModules, setHomepageModules, featuredPrebuiltIds, banners } = props;
  const canSaveLayout = homepageModules.every(section => section.name.trim());
  const featuredSection = homepageModules.find(module => module.id === "prebuilt_systems");
  function navigate(next: View) {
    setView(next);
    setEditor(null);
  }
  return <section className={styles.workspace} aria-label="Promotions and layout">
    <header className={styles.pageTitle}><h1>Promotions &amp; Layout</h1>
      <a href="/" target="_blank" rel="noreferrer">View storefront <ExternalLink size={14} /></a>
    </header>
    <nav className={styles.nav} aria-label="Promotion tools">
      {(Object.keys(views) as View[]).map(key => <button key={key} type="button" aria-pressed={view === key} className="min-h-[44px]" onClick={() => navigate(key)}>{views[key]}</button>)}
    </nav>
    <div className={styles.viewContent}>
      {view === "coupons" && <CodeList {...props} />}
      {view === "banners" && <HomepageBannerList banners={banners} onReorder={props.onReorderBanners}
        onToggleActive={props.onToggleBannerActive} onDelete={props.onDeleteBanner} />}
      {view === "layout" && !editor && <>
        <header className={styles.heading}><div><h2>Homepage layout</h2><p>Drag the handles to reorder sections. Save the layout to publish your changes.</p></div>
          <div className={styles.actions}><button type="button" disabled={props.savingModules} onClick={props.handleResetHomepageModules}>Restore defaults</button>
            <button type="button" className={styles.primary} disabled={props.savingModules || !canSaveLayout} onClick={props.handleSaveHomepageModules}>{props.savingModules ? "Saving…" : "Save layout"}</button></div>
        </header>
        <HomepageLayoutList modules={homepageModules} setModules={setHomepageModules} saving={props.savingModules}
          onManageBanners={() => navigate("banners")} onEdit={setEditor} />
      </>}
      {view === "layout" && editor && <>
        <button type="button" className={styles.back} onClick={() => setEditor(null)}><ArrowLeft size={15}/> Homepage layout</button>
        {editor === "custom_pc_hero" ? <>
          <header className={styles.heading}><div><h2>PC builder showcase</h2><p>Edit the homepage section that introduces the PC builder.</p></div>
            <button type="button" className={styles.primary} disabled={props.savingCustomPcHero} onClick={props.handleSaveCustomPcHero}>{props.savingCustomPcHero ? "Saving…" : "Save showcase"}</button>
          </header>
          <div className={`${styles.dataPanel} ${styles.fields}`}>{heroFields.map(([key, label]) => {
            const inputProps = { value: props.customPcHeroConfig[key] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
              props.setCustomPcHeroConfig(previous => ({ ...previous, [key]: e.target.value })) };
            return <label key={key}>{label}{key === "description" ? <textarea rows={3} {...inputProps} /> : <input {...inputProps} />}</label>;
          })}</div>
        </> : editor === "brand_marquee" ? (
          <BrandLogoEditor
            logos={homepageModules.find(module => module.id === "brand_marquee")?.brandLogos ?? DEFAULT_BRAND_LOGOS}
            updateLogos={update => setHomepageModules(previous => previous.map(module =>
              module.id === "brand_marquee" ? { ...module, brandLogos: update(module.brandLogos ?? DEFAULT_BRAND_LOGOS) } : module))}
            canSave={canSaveLayout} saving={props.savingModules} onSave={props.handleSaveHomepageModules}
          />
        ) : (
          <FeaturedPrebuiltEditor ids={featuredPrebuiltIds} saving={props.savingFeaturedPrebuilts}
            sectionName={featuredSection ? homepageSectionName(featuredSection) : "Ready to Go PCs"}
            canSaveLayout={canSaveLayout}
            onReset={props.handleResetFeaturedPrebuilts} onSave={props.handleSaveFeaturedPrebuilts}
            onMove={props.handleMoveFeaturedPrebuilt} onReplace={props.handleReplaceFeaturedPrebuilt} />
        )}
      </>}
    </div>
  </section>;
}
export default FluxPromotionsTab;
