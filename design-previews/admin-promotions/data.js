(function () {
  "use strict";

  const CATEGORIES = [
    { slug: "pre-built-systems", name: "Prebuilt PCs" },
    { slug: "cpu", name: "Processors (CPUs)" },
    { slug: "gpu", name: "Graphics Cards (GPUs)" },
    { slug: "motherboards", name: "Motherboards" },
    { slug: "cooling", name: "Cooling & Fans" },
    { slug: "ram", name: "Memory (RAM)" },
    { slug: "storage", name: "Solid State Storage (SSD)" },
    { slug: "cases", name: "PC Cases / Chassis" },
    { slug: "power-supplies", name: "Power Supplies (PSU)" },
    { slug: "keyboard", name: "Keyboards" },
    { slug: "mouse", name: "Mice" },
    { slug: "headphones", name: "Headphones" },
    { slug: "other-peripherals", name: "Accessories" },
  ];

  const PREBUILT_SYSTEMS = [
    {
      id: "pb-1",
      sku: "INC-APEX-7800X3D",
      name: "Apex RTX 4080S",
      systemType: "gaming",
      cpu: "AMD Ryzen 7 7800X3D",
      gpu: "GeForce RTX 4080 SUPER 16GB",
      ram: "32GB DDR5-6000",
      storage: "2TB NVMe PCIe 4.0",
      price: 43199000,
      sale_price: 39999000,
      stockCount: 3,
      image: "assets/pc.jpg",
      status: "Ready for 60m pickup",
    },
    {
      id: "pb-2",
      sku: "INC-KIN-14700K",
      name: "Kinetic Core RTX 4070 Ti",
      systemType: "gaming",
      cpu: "Intel Core i7-14700K",
      gpu: "GeForce RTX 4070 Ti SUPER 16GB",
      ram: "32GB DDR5-6000",
      storage: "1TB NVMe PCIe 4.0",
      price: 35199000,
      sale_price: 33499000,
      stockCount: 5,
      image: "assets/cpu.jpg",
      status: "Ready for 60m pickup",
    },
    {
      id: "pb-3",
      sku: "INC-MIN-7950X",
      name: "Minimalist White RTX 4080S",
      systemType: "workstation",
      cpu: "AMD Ryzen 9 7950X 16-Core",
      gpu: "GeForce RTX 4080 SUPER 16GB",
      ram: "64GB DDR5-6000",
      storage: "4TB NVMe RAID",
      price: 51199000,
      sale_price: 48999000,
      stockCount: 2,
      image: "assets/pc.jpg",
      status: "Built-to-order (24h)",
    },
    {
      id: "pb-4",
      sku: "INC-CREATOR-14700",
      name: "Creator Studio RTX 4070",
      systemType: "workstation",
      cpu: "Intel Core i7-14700",
      gpu: "GeForce RTX 4070 12GB",
      ram: "32GB DDR5-5600",
      storage: "2TB NVMe PCIe 4.0",
      price: 28999000,
      sale_price: 26999000,
      stockCount: 4,
      image: "assets/gpu.jpg",
      status: "Ready for 60m pickup",
    },
    {
      id: "pb-5",
      sku: "INC-ITX-7600X",
      name: "Stealth Compact RTX 4060 Ti",
      systemType: "gaming",
      cpu: "AMD Ryzen 5 7600X",
      gpu: "GeForce RTX 4060 Ti 8GB",
      ram: "32GB DDR5-6000",
      storage: "1TB NVMe PCIe 4.0",
      price: 21499000,
      sale_price: 19499000,
      stockCount: 6,
      image: "assets/board.jpg",
      status: "Ready for 60m pickup",
    },
  ];

  const INITIAL_PROMOTIONS = [
    {
      id: "promo-fest2026",
      code: "WHITEFEST2026",
      title: "White Edition Build Festival",
      description:
        "Discount of Rp 500.000 for custom rigs using eligible white chassis and liquid coolers.",
      discount_type: "fixed_amount",
      discount_value: 500000,
      min_spend: 15000000,
      max_discount: 500000,
      is_active: true,
      starts_at: "2026-11-01T00:00:00+07:00",
      ends_at: "2026-12-31T23:59:59+07:00",
      usage_count: 18,
      max_global_uses: 100,
      max_uses_per_user: 1,
      total_discount_given: 9000000,
      eligible_categories: ["cases", "cooling"],
      linked_banner_id: "banner-1",
      linked_prebuilt_id: "pb-3",
    },
    {
      id: "promo-rtxsuper",
      code: "RTXSUPER10",
      title: "GeForce RTX 40-Super Launch Deal",
      description:
        "10% off selected GeForce RTX 4070 Ti SUPER and 4080 SUPER standalone graphics cards.",
      discount_type: "percentage",
      discount_value: 10,
      min_spend: 10000000,
      max_discount: 1500000,
      is_active: true,
      starts_at: "2026-11-05T00:00:00+07:00",
      ends_at: "2026-12-20T23:59:59+07:00",
      usage_count: 42,
      max_global_uses: 250,
      max_uses_per_user: 2,
      total_discount_given: 48500000,
      eligible_categories: ["gpu"],
      linked_banner_id: "banner-2",
      linked_prebuilt_id: "pb-1",
    },
    {
      id: "promo-clickcollect",
      code: "FLAGSHIPFREE",
      title: "Flagship Click & Collect Bonus",
      description:
        "Instant Rp 150.000 store voucher for picking up your rig at Mangga Dua Flagship.",
      discount_type: "fixed_amount",
      discount_value: 150000,
      min_spend: 5000000,
      max_discount: null,
      is_active: true,
      starts_at: "2026-08-01T00:00:00+07:00",
      ends_at: "2027-01-31T23:59:59+07:00",
      usage_count: 85,
      max_global_uses: null,
      max_uses_per_user: 3,
      total_discount_given: 12750000,
      eligible_categories: [],
      linked_banner_id: "banner-6",
      linked_prebuilt_id: null,
    },
    {
      id: "promo-am5bundle",
      code: "AM5BUNDLE",
      title: "Ryzen 7800X3D + AM5 Motherboard Pair",
      description:
        "Buy an AMD Ryzen 7 7800X3D and receive 15% off an ASUS ROG STRIX B650E-F motherboard.",
      discount_type: "buy_x_get_y",
      discount_value: 0,
      min_spend: 0,
      max_discount: null,
      is_active: true,
      starts_at: "2026-12-05T00:00:00+07:00",
      ends_at: "2027-01-15T23:59:59+07:00",
      usage_count: 0,
      max_global_uses: 50,
      max_uses_per_user: 1,
      total_discount_given: 0,
      eligible_categories: ["cpu", "motherboards"],
      buy_x_get_y: {
        buy_sku: "AMD-100-100000910WOF",
        buy_quantity: 1,
        get_sku: "ASUS-ROG-B650E-F",
        get_discount_percent: 15,
      },
      linked_banner_id: "banner-5",
      linked_prebuilt_id: null,
    },
    {
      id: "promo-ramlaunch",
      code: "RAMLAUNCH2026",
      title: "DDR5 Memory Launch Free Courier",
      description:
        "Free shipping up to Rp 100.000 on DDR5 memory upgrades (previous campaign).",
      discount_type: "free_shipping",
      discount_value: 100000,
      min_spend: 2000000,
      max_discount: 100000,
      is_active: true,
      starts_at: "2026-09-01T00:00:00+07:00",
      ends_at: "2026-10-31T23:59:59+07:00",
      usage_count: 60,
      max_global_uses: 60,
      max_uses_per_user: 1,
      total_discount_given: 5400000,
      eligible_categories: ["ram"],
      linked_banner_id: "banner-4",
      linked_prebuilt_id: null,
    },
  ];

  const INITIAL_BANNERS = [
    {
      id: "banner-1",
      type: "content",
      badge: "Limited Time Event",
      badge_type: "event",
      title: "Incus White Edition Build Festival",
      highlight: "Free 72-Hour Rig Stress Test & Cable Combs",
      description:
        "Design an all-white custom rig in our Configurator Studio this month with complimentary 72-hour burn-in calibration.",
      cta_text: "Configure White Rig",
      cta_link: "/builder",
      secondary_cta_text: "Browse Pre-Builts",
      secondary_cta_link: "/prebuilts",
      image_url: "assets/pc.jpg",
      hide_overlay: false,
      perk: "Save up to Rp 3.500.000 on white cases & premium components",
      is_active: true,
      display_order: 1,
      linked_promo_code: "WHITEFEST2026",
    },
    {
      id: "banner-2",
      type: "image",
      badge: "Official Brand Partner",
      badge_type: "partner",
      title: "ASUS ROG GeForce RTX 4080 SUPER Matrix",
      highlight: "Direct Factory Sealed Inventory, In Stock",
      description:
        "Flagship allocation from ASUS Indonesia with integrated liquid cooling loop ready for 60-minute pickup.",
      cta_text: "Explore ROG Hardware",
      cta_link: "/components/gpu",
      secondary_cta_text: "",
      secondary_cta_link: "",
      image_url: "assets/gpu.jpg",
      hide_overlay: false,
      perk: "Full 3-Year Official Manufacturer Replacement Warranty",
      is_active: true,
      display_order: 2,
      linked_promo_code: "RTXSUPER10",
    },
    {
      id: "banner-3",
      type: "content",
      badge: "Flagship In Stock",
      badge_type: "hot",
      title: "RTX 4070 Ti SUPER & 4080 SUPER Drop",
      highlight: "Ready for Pickup at Mangga Dua in 60 Minutes",
      description:
        "Direct factory-sealed stock from ASUS ROG, MSI, and Gigabyte. Reserve online with instant stock lock.",
      cta_text: "Shop Graphics Cards",
      cta_link: "/components/gpu",
      secondary_cta_text: "View Stock",
      secondary_cta_link: "/components",
      image_url: "",
      hide_overlay: false,
      perk: "Full 3-Year Official replacement warranty",
      is_active: true,
      display_order: 3,
      linked_promo_code: "RTXSUPER10",
    },
    {
      id: "banner-4",
      type: "image",
      badge: "Supplier Spotlight",
      badge_type: "partner",
      title: "Corsair Dominator Titanium & iCUE LINK",
      highlight: "Smart Cable Architecture & High Frequency DDR5",
      description:
        "Eliminate cable clutter with magnetic daisy-chaining. Precision-tuned DDR5-6000MHz profiles for Incus rigs.",
      cta_text: "View Memory & Cooling",
      cta_link: "/components/ram",
      secondary_cta_text: "",
      secondary_cta_link: "",
      image_url: "assets/ram.jpg",
      hide_overlay: false,
      perk: "Genuine Corsair Direct Factory Warranty",
      is_active: false,
      display_order: 4,
      linked_promo_code: "RAMLAUNCH2026",
    },
    {
      id: "banner-5",
      type: "content",
      badge: "Bundle & Save",
      badge_type: "bundle",
      title: "AMD Ryzen 7800X3D + X670E / B650",
      highlight: "Instant Rp 1.500.000 Bundle Savings",
      description:
        "Pair the Ryzen 7 7800X3D with a qualifying Socket AM5 motherboard and apply your bundle voucher at checkout.",
      cta_text: "View Processor Deals",
      cta_link: "/components/cpu",
      secondary_cta_text: "Matching Motherboards",
      secondary_cta_link: "/components/motherboards",
      image_url: "",
      hide_overlay: false,
      perk: "Eligible for in-store pickup & express shipping",
      is_active: true,
      display_order: 5,
      linked_promo_code: "AM5BUNDLE",
    },
    {
      id: "banner-6",
      type: "content",
      badge: "Omnichannel Service",
      badge_type: "flagship",
      title: "60-Minute In-Store Click & Collect",
      highlight: "Order Online, Collect in Mangga Dua Mall",
      description:
        "Order before 16:00 WIB for 60-minute pickup from our Mangga Dua Mall Store (Lt. 3 No. 36).",
      cta_text: "Browse All Inventory",
      cta_link: "/components",
      secondary_cta_text: "Store Details",
      secondary_cta_link: "/stores",
      image_url: "",
      hide_overlay: false,
      perk: "Free in-store counter pickup & dedicated collection bay",
      is_active: true,
      display_order: 6,
      linked_promo_code: "FLAGSHIPFREE",
    },
  ];

  const INITIAL_MODULES = [
    {
      id: "brand_marquee",
      name: "Brand logos",
      description: "Animated ticker of partner manufacturers (NVIDIA, AMD, Intel, ASUS ROG, Corsair).",
      enabled: true,
    },
    {
      id: "promotional_banners",
      name: "Homepage banners",
      description: "Full-width hero carousel displaying active promotional slides in sequence.",
      enabled: true,
    },
    {
      id: "custom_pc_hero",
      name: "PC builder showcase",
      description: "Split editorial banner introducing the custom PC builder and Jakarta flagship guarantees.",
      enabled: true,
    },
    {
      id: "prebuilt_systems",
      name: "Featured prebuilt PCs",
      description: "Four curated Ready-to-Go systems (first two highlighted on mobile viewports).",
      enabled: true,
    },
    {
      id: "component_catalog",
      name: "Component catalogue",
      description: "Sortable catalog grid of individual CPUs, GPUs, motherboards, RAM, and storage.",
      enabled: true,
    },
  ];

  const INITIAL_HERO = {
    topBadge: "Jakarta Flagship Store",
    badgeHighlight: "Same-day bench assembly",
    title: "Custom Desktop PCs.",
    subtitle: "Built & Benchmarked in Jakarta.",
    description:
      "Configure high-performance desktop computers with real-time socket matching, dynamic TDP calculation, and component clearance validation. Pick up at our Mangga Dua Flagship Store or have your build shipped in reinforced wooden crates.",
    primaryCtaText: "Open PC Builder",
    primaryCtaLink: "/builder",
    secondaryCtaText: "Chat with Technician",
    secondaryCtaLink: "https://wa.me/6281234567890",
    guarantee1: "2-Yr Return-to-Base Warranty",
    guarantee2: "24h Prime95 Burn-In Test",
    guarantee3: "Flagship Counter Pickup",
    imageUrl: "assets/pc.jpg",
    imageBadge: "Flagship Hub",
    imageSubBadge: "Click & Collect Ready",
    imageTitle: "Incus Custom Architecture",
    imageDescription: "Individually stress-tested workstations & enthusiast gaming rigs",
  };

  const INITIAL_FEATURED_PREBUILTS = ["pb-1", "pb-2", "pb-3", "pb-4"];

  const LOCAL_IMAGES = [
    { label: "Custom White PC Rig (pc.jpg)", value: "assets/pc.jpg" },
    { label: "GeForce RTX GPU Showcase (gpu.jpg)", value: "assets/gpu.jpg" },
    { label: "Processor Hardware (cpu.jpg)", value: "assets/cpu.jpg" },
    { label: "Motherboard VRM Detail (board.jpg)", value: "assets/board.jpg" },
    { label: "DDR5 Memory Kit (ram.jpg)", value: "assets/ram.jpg" },
    { label: "No background image (text card)", value: "" },
  ];

  const JAKARTA_DATE = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  });

  function formatRupiah(amount) {
    const num = Math.max(0, Math.round(Number(amount) || 0));
    return "Rp " + num.toLocaleString("id-ID");
  }

  function formatDateWib(value, fallback) {
    if (!value) return fallback || "No date";
    const ts = Date.parse(value);
    if (!Number.isFinite(ts)) return fallback || "No date";
    return JAKARTA_DATE.format(new Date(ts));
  }

  function promoStatus(promo, referenceMs) {
    const now = typeof referenceMs === "number" ? referenceMs : Date.now();
    const start = promo.starts_at || promo.start_date;
    const end = promo.ends_at || promo.end_date;
    const limit = promo.max_global_uses != null ? promo.max_global_uses : promo.usage_limit;
    if (!promo.is_active) return "Paused";
    if (start && Date.parse(start) > now) return "Scheduled";
    if (end && Date.parse(end) < now) return "Expired";
    if (limit != null && (promo.usage_count || 0) >= limit) return "Limit reached";
    return "Active";
  }

  function promoBenefit(promo) {
    switch (promo.discount_type) {
      case "percentage":
        return (
          promo.discount_value +
          "% off" +
          (promo.max_discount ? " (cap " + formatRupiah(promo.max_discount) + ")" : "")
        );
      case "fixed_amount":
        return formatRupiah(promo.discount_value) + " off";
      case "free_shipping":
        return promo.discount_value
          ? "Shipping off up to " + formatRupiah(promo.discount_value)
          : "Free shipping";
      case "buy_x_get_y":
        if (promo.buy_x_get_y) {
          return (
            "Buy " +
            promo.buy_x_get_y.buy_quantity +
            "x " +
            promo.buy_x_get_y.buy_sku +
            ", " +
            promo.buy_x_get_y.get_discount_percent +
            "% off " +
            promo.buy_x_get_y.get_sku
          );
        }
        return "Buy X, get Y";
      default:
        return "Custom offer";
    }
  }

  function simulateCheckoutDiscount(promo, subtotal, categorySlug, shippingFee, referenceMs) {
    const cleanSubtotal = Math.max(0, Number(subtotal) || 0);
    const cleanShipping = Math.max(0, Number(shippingFee) || 0);
    const status = promoStatus(promo, referenceMs);

    if (status === "Paused") {
      return { valid: false, discount: 0, finalTotal: cleanSubtotal + cleanShipping, reason: "Code is paused." };
    }
    if (status === "Scheduled") {
      return {
        valid: false,
        discount: 0,
        finalTotal: cleanSubtotal + cleanShipping,
        reason: "Starts on " + formatDateWib(promo.starts_at, "future date") + " WIB.",
      };
    }
    if (status === "Expired") {
      return { valid: false, discount: 0, finalTotal: cleanSubtotal + cleanShipping, reason: "Code has expired." };
    }
    if (status === "Limit reached") {
      return {
        valid: false,
        discount: 0,
        finalTotal: cleanSubtotal + cleanShipping,
        reason: "Global redemption limit reached.",
      };
    }
    if (promo.min_spend && cleanSubtotal < promo.min_spend) {
      return {
        valid: false,
        discount: 0,
        finalTotal: cleanSubtotal + cleanShipping,
        reason: "Requires minimum spend of " + formatRupiah(promo.min_spend) + ".",
      };
    }
    if (
      Array.isArray(promo.eligible_categories) &&
      promo.eligible_categories.length > 0 &&
      categorySlug &&
      categorySlug !== "all" &&
      !promo.eligible_categories.includes(categorySlug)
    ) {
      return {
        valid: false,
        discount: 0,
        finalTotal: cleanSubtotal + cleanShipping,
        reason: "Only valid for: " + promo.eligible_categories.join(", ") + ".",
      };
    }

    let discount = 0;
    if (promo.discount_type === "percentage") {
      discount = Math.round((cleanSubtotal * Number(promo.discount_value || 0)) / 100);
      if (promo.max_discount != null && promo.max_discount > 0) {
        discount = Math.min(discount, promo.max_discount);
      }
      discount = Math.min(discount, cleanSubtotal);
    } else if (promo.discount_type === "fixed_amount") {
      discount = Math.min(cleanSubtotal, Math.max(0, Number(promo.discount_value || 0)));
    } else if (promo.discount_type === "free_shipping") {
      const cap = Number(promo.discount_value || 0);
      discount = cap > 0 ? Math.min(cleanShipping, cap) : cleanShipping;
    } else if (promo.discount_type === "buy_x_get_y") {
      const pct = promo.buy_x_get_y ? Number(promo.buy_x_get_y.get_discount_percent || 0) : 0;
      const estimatedTargetItem = 4599000;
      discount = Math.round((estimatedTargetItem * pct) / 100);
    }

    const finalTotal = Math.max(0, cleanSubtotal + cleanShipping - discount);
    return {
      valid: true,
      discount: discount,
      finalTotal: finalTotal,
      reason: "Eligible (" + promoBenefit(promo) + ").",
    };
  }

  window.INCUS_PROMO_DATA = {
    CATEGORIES,
    PREBUILT_SYSTEMS,
    INITIAL_PROMOTIONS,
    INITIAL_BANNERS,
    INITIAL_MODULES,
    INITIAL_HERO,
    INITIAL_FEATURED_PREBUILTS,
    LOCAL_IMAGES,
    formatRupiah,
    formatDateWib,
    promoStatus,
    promoBenefit,
    simulateCheckoutDiscount,
  };
})();
