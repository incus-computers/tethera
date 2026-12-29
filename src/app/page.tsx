"use client";
import { useTranslation } from "@/components/storefront/StorefrontProvider";

import React, { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Store,
  ShieldCheck,
  Cpu,
  Monitor,
  CheckCircle,
  Clock,
  MessageSquare,
  Plus,
  ArrowUpDown,
  ChevronDown,
  Check,
  ArrowRight,
} from "lucide-react";

const SORT_OPTIONS = [
  { id: "featured", label: "Featured" },
  { id: "price-asc", label: "Price: Low to High" },
  { id: "price-desc", label: "Price: High to Low" },
  { id: "stock", label: "Stock Level" },
] as const;

type SortOptionId = (typeof SORT_OPTIONS)[number]["id"];
import { MOCK_COMPONENTS, PREBUILT_SYSTEMS, getExpandedCatalogItems, type ComponentItem } from "../lib/data/mockHardware";
import { catalogComponents } from "@/lib/data/catalogComponents";
import { useCartStore } from "../lib/store/useCartStore";
import { formatRupiah } from "../lib/utils/currency";
import { WhatsAppInquiryButton } from "../components/whatsapp/WhatsAppInquiryButton";
import { SponsorMarquee } from "../components/marketing/SponsorMarquee";
import { PromotionalBanners } from "../components/marketing/PromotionalBanners";
import { ProductItemTileImage } from "../components/products/ProductItemTileImage";
import { usePrebuiltCatalog } from "@/lib/data/usePrebuiltCatalog";
import { PrebuiltSystemCard } from "../components/products/PrebuiltSystemCard";
import {
  DEFAULT_HOMEPAGE_MODULES,
  DEFAULT_CUSTOM_PC_HERO,
  DEFAULT_FEATURED_PREBUILT_IDS,
  HomepageModuleItem,
  CustomPcHeroConfig,
  resolveActivePrebuilts,
  homepageSectionName,
} from "../lib/data/homepageConfig";

/**
 * Detect active grid columns matching Tailwind responsive breakpoints:
 * grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6
 */
function getGridColumns(width: number): number {
  if (width >= 1536) return 6; // 2xl
  if (width >= 1280) return 5; // xl
  if (width >= 1024) return 4; // lg
  if (width >= 768) return 3;  // md
  return 2;                    // mobile
}

export default function HomePage() {
  const {t}=useTranslation();
  const [columns, setColumns] = useState<number>(4);
  const { addStandardItem, addCustomPC, openCart } = useCartStore();

  // Sort state for Item Catalog
  const [sortBy, setSortBy] = useState<SortOptionId>("featured");
  const [isSortOpen, setIsSortOpen] = useState(false);
  const sortDropdownRef = useRef<HTMLDivElement>(null);

  // Homepage Dynamic Module Layout & Custom PC Hero Banner Config
  const [homepageModules, setHomepageModules] = useState<HomepageModuleItem[]>(DEFAULT_HOMEPAGE_MODULES);
  const [customPcHero, setCustomPcHero] = useState<CustomPcHeroConfig>(DEFAULT_CUSTOM_PC_HERO);
  const [featuredPrebuiltIds, setFeaturedPrebuiltIds] = useState<string[]>(DEFAULT_FEATURED_PREBUILT_IDS);

  useEffect(() => {
    // 1. Initial read from localStorage for instant zero-flicker render
    if (typeof window !== "undefined") {
      try {
        const cachedModules = localStorage.getItem("tethera_homepage_modules");
        if (cachedModules) {
          const parsed = JSON.parse(cachedModules);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setHomepageModules(parsed);
          }
        }
        const cachedHero = localStorage.getItem("tethera_custom_pc_hero");
        if (cachedHero) {
          setCustomPcHero(JSON.parse(cachedHero));
        }
        const cachedFeatured = localStorage.getItem("tethera_featured_prebuilt_ids");
        if (cachedFeatured) {
          const parsed = JSON.parse(cachedFeatured);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setFeaturedPrebuiltIds(parsed);
          }
        }
      } catch (err) {
        console.error("Failed to read cached homepage config:", err);
      }
    }

    // 2. Fetch from API to sync with server
    const fetchLayoutConfig = async () => {
      try {
        const res = await fetch("/api/admin/homepage-modules");
        if (res.ok) {
          const data = await res.json();
          if (data.success) {
            if (Array.isArray(data.modules) && data.modules.length > 0) {
              setHomepageModules(data.modules);
              if (typeof window !== "undefined") {
                localStorage.setItem("tethera_homepage_modules", JSON.stringify(data.modules));
              }
            }
            if (data.customPcHero) {
              setCustomPcHero(data.customPcHero);
              if (typeof window !== "undefined") {
                localStorage.setItem("tethera_custom_pc_hero", JSON.stringify(data.customPcHero));
              }
            }
            if (Array.isArray(data.featuredPrebuiltIds) && data.featuredPrebuiltIds.length > 0) {
              setFeaturedPrebuiltIds(data.featuredPrebuiltIds);
              if (typeof window !== "undefined") {
                localStorage.setItem("tethera_featured_prebuilt_ids", JSON.stringify(data.featuredPrebuiltIds));
              }
            }
          }
        }
      } catch (e) {
        console.error("Failed to fetch homepage modules:", e);
      }
    };

    fetchLayoutConfig();

    // 3. Listen to update events from admin panel
    const handleUpdated = () => {
      try {
        const cachedFeatured = localStorage.getItem("tethera_featured_prebuilt_ids");
        if (cachedFeatured) {
          const parsed = JSON.parse(cachedFeatured);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setFeaturedPrebuiltIds(parsed);
          }
        }
      } catch (err) {
        console.error("Failed to read updated featured prebuilts from storage:", err);
      }
      fetchLayoutConfig();
    };
    window.addEventListener("tethera_homepage_updated", handleUpdated);
    window.addEventListener("storage", handleUpdated);
    return () => {
      window.removeEventListener("tethera_homepage_updated", handleUpdated);
      window.removeEventListener("storage", handleUpdated);
    };
  }, []);

  useEffect(() => {
    const handleResize = () => {
      const detected = getGridColumns(window.innerWidth);
      setColumns(detected);
    };

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const INITIAL_BATCH = 24;
  const BATCH_INCREMENT = 12;
  const [visibleCount, setVisibleCount] = useState(INITIAL_BATCH);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Click-outside and Escape key listener for sort dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        sortDropdownRef.current &&
        !sortDropdownRef.current.contains(event.target as Node)
      ) {
        setIsSortOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsSortOpen(false);
      }
    };

    if (isSortOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isSortOpen]);

  const isTestEnv = process.env.NODE_ENV === "test";
  const [liveCatalogComponents, setLiveCatalogComponents] = useState<ComponentItem[]>(() =>
    isTestEnv ? getExpandedCatalogItems(MOCK_COMPONENTS) : []
  );
  useEffect(() => {
    let active = true;
    fetch("/api/products?limit=100")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.success && Array.isArray(data.products)) {
          setLiveCatalogComponents(catalogComponents(data.products));
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const sortedComponents = useMemo(() => {
    const result = [...liveCatalogComponents];
    if (sortBy === "price-asc") {
      result.sort((a, b) => {
        const priceA = a.sale_price ?? a.price;
        const priceB = b.sale_price ?? b.price;
        return priceA - priceB;
      });
    } else if (sortBy === "price-desc") {
      result.sort((a, b) => {
        const priceA = a.sale_price ?? a.price;
        const priceB = b.sale_price ?? b.price;
        return priceB - priceA;
      });
    } else if (sortBy === "stock") {
      result.sort((a, b) => b.stockCount - a.stockCount);
    }
    return result;
  }, [liveCatalogComponents, sortBy]);

  const totalComponents = sortedComponents.length;

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setVisibleCount((prev) => Math.min(prev + BATCH_INCREMENT, sortedComponents.length));
        }
      },
      { rootMargin: "400px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sortedComponents.length]);

  const visibleComponents = sortedComponents.slice(0, visibleCount);

  const handleSortChange = (sort: SortOptionId) => {
    setSortBy(sort);
    setVisibleCount(INITIAL_BATCH);
  };

  const { items: prebuiltCatalog, loading: prebuiltsLoading, error: prebuiltCatalogError } = usePrebuiltCatalog();
  const activePrebuilts = useMemo(
    () => resolveActivePrebuilts(
      featuredPrebuiltIds,
      prebuiltCatalog.length === 0 && isTestEnv ? PREBUILT_SYSTEMS : prebuiltCatalog,
      4,
    ),
    [featuredPrebuiltIds, prebuiltCatalog, isTestEnv]
  );

  // =========================================================================
  // MODULAR HOMEPAGE SECTION RENDERERS (REORDERABLE VIA ADMIN)
  // =========================================================================

  // 1. Brand Partners Marquee
  const renderBrandMarquee = (module: HomepageModuleItem) => module.brandLogos?.length === 0 ? null : (
    <section key="brand_marquee" aria-label={homepageSectionName(module)} className="pt-4 sm:pt-6">
      <SponsorMarquee logos={module.brandLogos} />
    </section>
  );

  // 2. Promotional Banners (Hero Carousel - Double Height)
  const renderPromotionalBanners = (name: string) => (
    <section key="promotional_banners" aria-label={name} className="pt-2 sm:pt-4">
      <PromotionalBanners />
    </section>
  );

  // 3. Custom Desktop PCs Showcase Banner (Dynamic Text, Guarantees & Image)
  const renderCustomPcHero = (name: string) => (
    <section
      key="custom_pc_hero"
      aria-label={name}
      className="bg-gradient-to-b from-white to-slate-100/60 dark:from-zinc-950 dark:to-zinc-900/60 border-y border-slate-300 dark:border-white/40 py-12 sm:py-16 transition-colors"
    >
      <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-6 lg:px-8 xl:px-12 2xl:px-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Hero Left Content */}
          <div className="lg:col-span-7 space-y-6">
            {customPcHero.topBadge && (
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-[#8B949E] uppercase tracking-wider">
                <span>{customPcHero.topBadge}</span>
              </div>
            )}

            <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-zinc-900 dark:text-zinc-100 leading-[1.1]">
              {customPcHero.title} <br />
              <span className="text-slate-500 dark:text-[#8B949E] font-normal">{customPcHero.subtitle}</span>
            </h1>

            <p className="text-sm sm:text-base text-slate-600 dark:text-[#8B949E] max-w-xl leading-relaxed">
              {customPcHero.description}
            </p>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href={customPcHero.primaryCtaLink || "/builder"}
                className="min-h-[44px] px-6 py-3.5 bg-[#52E394] hover:brightness-105 text-[#0A0B0E] rounded-md text-xs sm:text-sm font-semibold transition-all shadow-sm flex items-center gap-2 uppercase tracking-wide cursor-pointer"
              >
                <Cpu className="w-4 h-4" />
                <span>{customPcHero.primaryCtaText || "Open PC Builder"}</span>
              </Link>

              <a
                href={customPcHero.secondaryCtaLink || "https://wa.me/6281234567890?text=Hi%20Incus%20Computers%20technician,%20I'd%20like%20guidance%20on%20building%20a%20custom%20PC."}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-5 py-3.5 bg-transparent hover:border-[#37baf2] hover:text-[#37baf2] dark:hover:border-[#37baf2] dark:hover:text-[#37baf2] text-zinc-800 dark:text-zinc-200 border border-slate-300 dark:border-white/15 rounded-md text-xs sm:text-sm font-medium transition-all shadow-2xs flex items-center gap-2"
              >
                <MessageSquare className="w-4 h-4 text-[#37baf2]" />
                <span>{customPcHero.secondaryCtaText || "Chat with Technician"}</span>
              </a>
            </div>

            {/* Guarantees Ribbon */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-6 border-t border-slate-200 dark:border-white/10 text-xs text-slate-600 dark:text-[#8B949E]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#52E394] shrink-0" />
                <span>{customPcHero.guarantee1 || "2-Yr Return-to-Base Warranty"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#52E394] shrink-0" />
                <span>{customPcHero.guarantee2 || "24h Prime95 Burn-In Test"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Store className="w-4 h-4 text-[#52E394] shrink-0" />
                <span>{customPcHero.guarantee3 || "Flagship Counter Pickup"}</span>
              </div>
            </div>
          </div>

          {/* Hero Right Visual Showcase */}
          <div className="lg:col-span-5">
            <div className="relative rounded-2xl bg-white dark:bg-[#12141A] p-3 shadow-xl border border-slate-200 dark:border-white/10 overflow-hidden group">
              <div className="relative h-72 sm:h-80 w-full rounded-xl overflow-hidden bg-slate-100 dark:bg-[#1A1D24] item-frame">
                {customPcHero.imageUrl ? (
                  <img
                    src={customPcHero.imageUrl}
                    alt={customPcHero.imageTitle || "Incus Custom Architecture"}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                ) : (
                  <Image
                    src="https://images.unsplash.com/photo-1587202372775-e229f172b9d7?w=900&auto=format&fit=crop&q=80"
                    alt="Incus Precision Custom Rig"
                    fill
                    priority
                    sizes="(max-width: 1024px) 100vw, 42vw"
                    className="object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/70 via-transparent to-transparent pointer-events-none" />

                <div className="absolute bottom-4 left-4 right-4 text-white">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-widest bg-[#52E394] text-[#0A0B0E] px-2 py-0.5 rounded">
                      {customPcHero.imageBadge || "Flagship Hub"}
                    </span>
                    <span className="text-xs text-slate-200 font-medium">
                      {customPcHero.imageSubBadge || "Click & Collect Ready"}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-white mt-1">
                    {customPcHero.imageTitle || "Incus Custom Architecture"}
                  </h3>
                  <p className="text-xs text-slate-300">
                    {customPcHero.imageDescription || "Individually stress-tested workstations & enthusiast gaming rigs"}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );

  // 4. Pre-built Systems Showcase
  const renderPrebuiltSystems = (name: string) => (
    <section key="prebuilt_systems" id="prebuilt" className="w-full max-w-[1920px] mx-auto px-3 sm:px-6 lg:px-8 xl:px-12 2xl:px-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between mb-8 pb-4 border-b border-slate-300 dark:border-white/40 gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-black text-zinc-900 dark:text-zinc-100 tracking-tight">
            {name}
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Assembled and stress-tested, with Click &amp; Collect available after confirmation.
          </p>
        </div>
        <Link
          href="/prebuilts"
          className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#12141A] hover:bg-slate-50 dark:hover:bg-[#1A1D24] text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-100 hover:text-[#37baf2] dark:hover:text-[#37baf2] hover:border-[#37baf2] transition-all inline-flex items-center gap-2 group shadow-2xs self-start sm:self-auto shrink-0"
        >
          <span>View More</span>
          <ArrowRight className="w-4 h-4 sm:w-5 sm:h-5 group-hover:translate-x-0.5 transition-transform" />
        </Link>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
        {activePrebuilts.map((pb, index) => (
          <PrebuiltSystemCard
            key={pb.id}
            rig={pb}
            isDesktopOnly={index >= 2}
          />
        ))}
      </div>
    </section>
  );

  // 5. Item Catalog
  const renderComponentCatalog = (name: string) => (
    <section key="component_catalog" id="components" className="w-full max-w-[1920px] mx-auto px-3 sm:px-6 lg:px-8 xl:px-12 2xl:px-16">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 pb-4 border-b border-slate-300 dark:border-white/40 gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-black text-zinc-900 dark:text-zinc-100 tracking-tight">
            {name}
          </h2>
        </div>

        {/* Right header controls: Sort (moved left) and Page Navigation (on right) */}
        <div className="flex items-center gap-3 sm:gap-6 self-start sm:self-auto flex-wrap sm:flex-nowrap">
          {/* Sort Selector (No container, single column) */}
          <div className="relative" ref={sortDropdownRef}>
            <button
              onClick={() => setIsSortOpen((prev) => !prev)}
              aria-expanded={isSortOpen}
              aria-haspopup="true"
              className="min-h-[44px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-zinc-900 dark:text-zinc-100 hover:text-[#37baf2] dark:hover:text-[#37baf2] transition-colors focus-visible:outline-2 focus-visible:outline-[#37baf2]"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-zinc-500 dark:text-[#8B949E]" />
              <span>Sort: {SORT_OPTIONS.find((o) => o.id === sortBy)?.label}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-200 ${
                  isSortOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {/* Single Column Sort Dropdown */}
            {isSortOpen && (
              <div className="absolute right-0 top-full mt-2 z-40 w-48 sm:w-56 bg-white dark:bg-[#12141A] border border-slate-300 dark:border-white/10 rounded-2xl shadow-xl p-1.5 flex flex-col space-y-0.5 animate-in fade-in zoom-in-95 duration-150">
                {SORT_OPTIONS.map((option) => {
                  const isSelected = sortBy === option.id;
                  return (
                    <button
                      key={option.id}
                      onClick={() => {
                        handleSortChange(option.id);
                        setIsSortOpen(false);
                      }}
                      className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-left flex items-center justify-between transition-colors ${
                        isSelected
                          ? "text-zinc-950 dark:text-white bg-slate-100 dark:bg-[#1A1D24]"
                          : "text-zinc-600 dark:text-[#8B949E] hover:text-zinc-950 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-[#1A1D24]/50"
                      }`}
                    >
                      <span>{option.label}</span>
                      {isSelected && (
                        <Check className="w-4 h-4 text-[#37baf2] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Product Cards Grid */}
      {visibleComponents.length === 0 ? (
        <div className="text-center py-12 bg-white dark:bg-[#12141A] rounded-2xl border border-slate-300 dark:border-white/10 p-6">
          <p className="text-sm font-semibold text-slate-600 dark:text-[#8B949E]">
            No items available in the catalog.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5 sm:gap-5">
          {visibleComponents.map((item) => {
            const itemHref =
              item.parentProductId && item.variationId
                ? `/products/${item.parentProductId}?variation=${item.variationId}`
                : `/products/${item.id}`;

            return (
              <div
                key={item.id}
                className="flex flex-col justify-between group transition-colors"
              >
                <div>
                  <div className="relative w-full aspect-square rounded-lg overflow-hidden mb-1.5 flex items-center justify-center block bg-slate-100 dark:bg-[#12141A] border border-slate-200 dark:border-white/10">
                    <Link href={itemHref} className="absolute inset-0 block">
                      <ProductItemTileImage
                        item={item}
                        sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
                      />
                    </Link>

                    {/* Top Left Badges: Red Discount Percentage & Out of Stock */}
                    <div className="absolute top-2 left-2 z-10 pointer-events-none flex flex-col gap-1 items-start">
                      {item.sale_price && item.sale_price < item.price && (
                        <span className="px-2 py-1 sm:px-2.5 sm:py-1 rounded-md text-xs sm:text-sm font-black tracking-tight leading-none bg-red-600 text-white shadow-md">
                          -{Math.round(((item.price - item.sale_price) / item.price) * 100)}%
                        </span>
                      )}
                      {item.stockCount <= 0 && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-normal tracking-wide bg-slate-900/90 text-slate-100 border border-slate-700/80 shadow-xs uppercase">
                          {t("Out of Stock")}</span>
                      )}
                    </div>

                    {/* Floating Accent Green + Circle / Add to Cart on Bottom Right of Picture */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        addStandardItem(
                          item.sale_price && item.sale_price < item.price
                            ? { ...item, price: item.sale_price, originalPrice: item.price }
                            : item
                        );
                        openCart();
                      }}
                      disabled={item.stockCount <= 0}
                      className="group/cart absolute bottom-2 right-2 sm:bottom-2.5 sm:right-2.5 z-10 min-h-[44px] min-w-[44px] flex items-center justify-end p-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37baf2]"
                      title={t("Add to Cart")}
                      aria-label={`Add ${item.name} to Cart`}
                    >
                      <div className="h-9 min-w-9 sm:h-10 sm:min-w-10 px-2 sm:px-2.5 flex items-center justify-center rounded-full bg-[#52E394] hover:brightness-105 text-[#0A0B0E] shadow-md transition-all duration-300 ease-out group-hover/cart:px-3 sm:group-hover/cart:px-3.5">
                        <Plus className="w-4 h-4 sm:w-4.5 sm:h-4.5 shrink-0 stroke-[2.5] transition-transform duration-300 group-hover/cart:rotate-90" />
                        <span className="max-w-0 opacity-0 overflow-hidden whitespace-nowrap text-xs font-semibold transition-all duration-300 ease-out group-hover/cart:max-w-[85px] group-hover/cart:opacity-100 group-hover/cart:ml-1.5">
                          {t("Add to Cart")}</span>
                      </div>
                    </button>
                  </div>

                  <Link href={itemHref} className="block">
                    <h4 className="text-sm sm:text-base font-normal text-zinc-900 dark:text-zinc-100 line-clamp-2 leading-tight group-hover:text-zinc-700 dark:group-hover:text-zinc-300 transition-colors">
                      {item.name}
                    </h4>
                  </Link>
                </div>

              <div className="mt-1 flex flex-col gap-1">
                {/* Price Row */}
                <div className="flex items-baseline justify-between gap-2">
                  {/* Left Column: Current Price & Discount Badge */}
                  <div className="flex items-baseline gap-1 sm:gap-1.5 min-w-0">
                    <span className="text-sm sm:text-lg font-bold text-zinc-900 dark:text-zinc-100 leading-tight">
                      {formatRupiah(item.sale_price && item.sale_price < item.price ? item.sale_price : item.price)}
                    </span>
                    {item.sale_price && item.sale_price < item.price && (
                      <span className="text-[10px] sm:text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-1 sm:px-1.5 py-0.2 sm:py-0.5 rounded border border-rose-200 dark:border-rose-900/60 leading-tight shrink-0">
                        -{Math.round(((item.price - item.sale_price) / item.price) * 100)}%
                      </span>
                    )}
                  </div>

                  {/* Right Column: Original Price (if discounted) */}
                  {item.sale_price && item.sale_price < item.price && (
                    <div className="flex flex-col items-end text-right shrink-0">
                      <span className="text-[11px] sm:text-xs font-bold text-slate-400 dark:text-zinc-500 line-through leading-none">
                        {formatRupiah(item.price)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* Infinite Scroll Sentinel / Loading Indicator */}
      {visibleCount < totalComponents && (
        <div ref={sentinelRef} className="py-8 flex justify-center items-center">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-zinc-400">
            <div className="w-2 h-2 rounded-full bg-[#37baf2] animate-pulse" />
            <span>Loading more items...</span>
          </div>
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-12 pb-12 w-full max-w-full overflow-x-hidden">
      {homepageModules
        .filter((module) => module.enabled)
        .map((module) => {
          switch (module.id) {
            case "brand_marquee":
              return renderBrandMarquee(module);
            case "promotional_banners":
              return renderPromotionalBanners(homepageSectionName(module));
            case "custom_pc_hero":
              return renderCustomPcHero(homepageSectionName(module));
            case "prebuilt_systems":
              return renderPrebuiltSystems(homepageSectionName(module));
            case "component_catalog":
              return renderComponentCatalog(homepageSectionName(module));
            default:
              return null;
          }
        })}
    </div>
  );
}
