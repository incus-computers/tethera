import { PREBUILT_SYSTEMS, PrebuiltSystem } from "./mockHardware";
import type { BrandLogo } from "./brandLogos";

export interface HomepageModuleItem {
  id: "promotional_banners" | "brand_marquee" | "custom_pc_hero" | "prebuilt_systems" | "component_catalog";
  name: string;
  description: string;
  enabled: boolean;
  brandLogos?: BrandLogo[];
}

export interface CustomPcHeroConfig {
  topBadge: string;
  badgeHighlight: string;
  title: string;
  subtitle: string;
  description: string;
  primaryCtaText: string;
  primaryCtaLink: string;
  secondaryCtaText: string;
  secondaryCtaLink: string;
  guarantee1: string;
  guarantee2: string;
  guarantee3: string;
  imageUrl: string;
  imageBadge: string;
  imageSubBadge: string;
  imageTitle: string;
  imageDescription: string;
}

export const DEFAULT_FEATURED_PREBUILT_IDS: string[] = ["pb-1", "pb-2", "pb-3", "pb-4"];

export interface HomepageLayoutConfig {
  modules: HomepageModuleItem[];
  customPcHero: CustomPcHeroConfig;
  featuredPrebuiltIds: string[];
}

export const DEFAULT_CUSTOM_PC_HERO: CustomPcHeroConfig = {
  topBadge: "Jakarta Flagship Store",
  badgeHighlight: "",
  title: "Custom Desktop PCs.",
  subtitle: "Built & Benchmarked in Jakarta.",
  description:
    "Configure high-performance desktop computers with real-time socket matching, dynamic TDP calculation, and component clearance validation. Pick up at our Mangga Dua Flagship Store or have your build shipped in reinforced wooden crates with internal foam cushioning.",
  primaryCtaText: "Open PC Builder",
  primaryCtaLink: "/builder",
  secondaryCtaText: "Chat with Technician",
  secondaryCtaLink:
    "https://wa.me/6281234567890?text=Hi%20Incus%20Computers%20technician,%20I'd%20like%20guidance%20on%20building%20a%20custom%20PC.",
  guarantee1: "2-Yr Return-to-Base Warranty",
  guarantee2: "24h Prime95 Burn-In Test",
  guarantee3: "Flagship Counter Pickup",
  imageUrl: "https://images.unsplash.com/photo-1587202372775-e229f172b9d7?w=900&auto=format&fit=crop&q=80",
  imageBadge: "Flagship Hub",
  imageSubBadge: "Click & Collect Ready",
  imageTitle: "Incus Custom Architecture",
  imageDescription: "Individually stress-tested workstations & enthusiast gaming rigs",
};

export const DEFAULT_HOMEPAGE_MODULES: HomepageModuleItem[] = [
  {
    id: "brand_marquee",
    name: "Brand Partners Marquee",
    description: "Animated logo ticker of official manufacturer partners (Intel, AMD, ASUS, etc.)",
    enabled: true,
  },
  {
    id: "promotional_banners",
    name: "Hero Banner (Top Carousel Slider)",
    description: "High-impact promotional campaign slides and distributor drops (double height)",
    enabled: true,
  },
  {
    id: "custom_pc_hero",
    name: "Custom Desktop PCs Showcase Banner",
    description: "Main value proposition, configurator CTA, guarantees, and rig visual showcase",
    enabled: true,
  },
  {
    id: "prebuilt_systems",
    name: "Ready to Go PCs",
    description: "Turnkey assembled rigs ready for 60-minute in-store Click & Collect pickup",
    enabled: true,
  },
  {
    id: "component_catalog",
    name: "Certified Hardware Component Catalog",
    description: "Individual processors, GPUs, motherboards, cooling, and memory with live stock",
    enabled: true,
  },
];

export const DEFAULT_HOMEPAGE_LAYOUT: HomepageLayoutConfig = {
  modules: DEFAULT_HOMEPAGE_MODULES,
  customPcHero: DEFAULT_CUSTOM_PC_HERO,
  featuredPrebuiltIds: DEFAULT_FEATURED_PREBUILT_IDS,
};

const homepageSectionLabels: Record<HomepageModuleItem["id"], string> = {
  brand_marquee: "Brand logos",
  promotional_banners: "Homepage banners",
  custom_pc_hero: "PC builder showcase",
  prebuilt_systems: "Ready to Go PCs",
  component_catalog: "Item Catalog",
};

export function homepageSectionName(section: HomepageModuleItem) {
  const original = DEFAULT_HOMEPAGE_MODULES.find(module => module.id === section.id);
  return section.name === original?.name ? homepageSectionLabels[section.id] : section.name;
}

export function resolveActivePrebuilts(
  featuredIds?: string[],
  catalog: PrebuiltSystem[] = PREBUILT_SYSTEMS,
  limit: number = 4
): PrebuiltSystem[] {
  const ids = Array.isArray(featuredIds) ? featuredIds : [];
  const resolved = ids
    .map((id) => catalog.find((p) => p.id === id))
    .filter((p): p is PrebuiltSystem => Boolean(p));

  if (resolved.length >= limit) return resolved.slice(0, limit);
  const fallback = [...resolved];
  for (const p of catalog) {
    if (!fallback.some((item) => item.id === p.id)) {
      fallback.push(p);
    }
    if (fallback.length >= limit) break;
  }
  return fallback.slice(0, limit);
}

