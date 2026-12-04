(function () {
  "use strict";

  const D = window.INCUS_PROMO_DATA;

  const ADMIN_SECTIONS = {
    overview: {
      title: "Store Overview",
      subtitle: "Real-time revenue, orders velocity, and hardware metrics",
    },
    orders: {
      title: "Order Fulfillment",
      subtitle: "Manage transactions, dispatch couriers, and track delivery status",
    },
    products: {
      title: "Products & Stock",
      subtitle: "Catalog inventory, variations, and serial tracking",
    },
    purchasing: {
      title: "Purchasing",
      subtitle: "Suppliers, purchase orders, and deliveries",
    },
    promotions: {
      title: "Promotions & Layout",
      subtitle: "Discount codes and homepage content",
    },
    crm: {
      title: "Customer Directory",
      subtitle: "Customer purchasing profiles, lifetime value, and communication logs",
    },
    analytics: {
      title: "Sales Analytics",
      subtitle: "Product margins, revenue breakdowns, and performance reporting",
    },
  };

  const TABS = ["homepage", "banners", "codes"];
  const params = new URLSearchParams(window.location.search);
  const initialTab = TABS.includes(params.get("tab")) ? params.get("tab") : "homepage";
  const initialTheme = params.get("theme") === "light" ? "light" : "dark";

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const state = {
    adminSection: "promotions",
    mobileSidebarOpen: false,
    tab: initialTab,
    theme: initialTheme,
    uiState: "normal", // normal | empty | loading | error
    // Homepage tab state
    viewportMode: "desktop", // desktop | mobile
    selectedModuleId: "custom_pc_hero",
    // Banners tab state
    previewSlideIndex: 0,
    // Discount codes tab state
    promoSearch: "",
    promoStatus: "All",
    // Overflow menu state
    openMenuId: null,
    // Domain state
    promotions: clone(D.INITIAL_PROMOTIONS),
    banners: clone(D.INITIAL_BANNERS),
    modules: clone(D.INITIAL_MODULES),
    hero: clone(D.INITIAL_HERO),
    featuredPrebuiltIds: clone(D.INITIAL_FEATURED_PREBUILTS),
    savedSnapshot: null,
    dirty: false,
    // Drawer
    drawer: null, // { type: 'promo'|'banner'|'simulator', mode?, id?, draft? }
    // Simulator
    sim: {
      promoId: D.INITIAL_PROMOTIONS[1].id,
      subtotal: 14500000,
      shipping: 120000,
      category: "gpu",
    },
    toastTimer: null,
  };

  function captureSnapshot() {
    return JSON.stringify({
      modules: state.modules,
      hero: state.hero,
      featuredPrebuiltIds: state.featuredPrebuiltIds,
    });
  }

  state.savedSnapshot = captureSnapshot();

  function recomputeDirty() {
    state.dirty = captureSnapshot() !== state.savedSnapshot;
  }

  function showToast(msg) {
    const root = document.getElementById("toast-root");
    if (root) {
      root.innerHTML = msg ? '<div class="toast">' + esc(msg) + "</div>" : "";
    }
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      const r = document.getElementById("toast-root");
      if (r) r.innerHTML = "";
    }, 3200);
  }

  function syncUrl() {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", state.tab);
    url.searchParams.set("theme", state.theme);
    url.searchParams.delete("concept");
    window.history.replaceState({}, "", url.toString());
  }

  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      btn.textContent = state.theme === "dark" ? "Light mode" : "Dark mode";
      btn.setAttribute(
        "aria-label",
        state.theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
      );
    }
  }

  function syncAdminChrome() {
    const layout = document.getElementById("admin-layout");
    if (layout) {
      layout.dataset.sidebarOpen = String(state.mobileSidebarOpen);
    }
    const menuBtn = document.getElementById("mobile-menu-btn");
    if (menuBtn) {
      menuBtn.setAttribute("aria-expanded", String(state.mobileSidebarOpen));
    }

    document.querySelectorAll('[data-action="select-admin-section"]').forEach(function (btn) {
      btn.setAttribute("aria-current", btn.dataset.section === state.adminSection ? "page" : "false");
    });

    const info = ADMIN_SECTIONS[state.adminSection] || ADMIN_SECTIONS.promotions;
    const titleEl = document.getElementById("topbar-title");
    const subEl = document.getElementById("topbar-subtitle");
    if (titleEl) titleEl.textContent = info.title;
    if (subEl) subEl.textContent = info.subtitle;

    const tabBar = document.getElementById("promo-tab-bar");
    if (tabBar) {
      tabBar.hidden = state.adminSection !== "promotions";
    }
  }

  function getSortedBanners() {
    return state.banners.slice().sort(function (a, b) {
      return a.display_order - b.display_order;
    });
  }

  function findBanner(id) {
    return state.banners.find(function (b) {
      return b.id === id;
    });
  }

  function findPromo(id) {
    return state.promotions.find(function (p) {
      return p.id === id;
    });
  }

  function formatCategorySummary(list) {
    if (!list || list.length === 0) return "All items";
    return list
      .map(function (slug) {
        const hit = D.CATEGORIES.find(function (c) {
          return c.slug === slug;
        });
        return hit ? hit.name : slug;
      })
      .join(", ");
  }

  function getFilteredPromos() {
    const term = state.promoSearch.trim().toLowerCase();
    return state.promotions.filter(function (p) {
      const st = D.promoStatus(p);
      const statusOk = state.promoStatus === "All" || st === state.promoStatus;
      const textOk =
        !term ||
        (p.code || "").toLowerCase().includes(term) ||
        (p.title || "").toLowerCase().includes(term);
      return statusOk && textOk;
    });
  }

  // =========================================================
  // SHARED UI STATE & LIVE PREVIEW HELPERS
  // =========================================================
  function renderStatePlaceholder(label) {
    if (state.uiState === "loading") {
      return (
        '<div class="loading-rows" aria-busy="true">' +
        '<div class="loading-row">Loading ' + esc(label) + "...</div>" +
        '<div class="loading-row">Syncing storefront configuration and active rules...</div>' +
        "</div>"
      );
    }
    if (state.uiState === "error") {
      return (
        '<div class="state-card state-error" role="alert">' +
        "<h3>Could not load " + esc(label) + "</h3>" +
        "<p>The admin API did not respond in time. Any edits in this session are still intact.</p>" +
        '<button type="button" class="btn-accent" data-action="retry-state">Retry loading</button>' +
        "</div>"
      );
    }
    return (
      '<div class="state-card">' +
      "<h3>No " + esc(label) + " yet</h3>" +
      "<p>Create your first item or load sample Incus store data to preview this screen.</p>" +
      '<div class="row-actions">' +
      '<button type="button" class="btn-primary" data-action="open-new-promo">Create discount code</button>' +
      '<button type="button" data-action="restore-sample">Load sample data</button>' +
      "</div></div>"
    );
  }

  function renderOtherSectionCard() {
    const info = ADMIN_SECTIONS[state.adminSection] || ADMIN_SECTIONS.overview;
    return (
      '<div class="state-card">' +
      "<h2>" + esc(info.title) + "</h2>" +
      "<p>This interactive prototype focuses on the revamped Promotions &amp; Layout workspace. Live production routes for " +
      esc(info.title) +
      " stay unchanged in the main Next.js admin portal.</p>" +
      '<button type="button" class="btn-primary" data-action="select-admin-section" data-section="promotions">Return to Promotions &amp; Layout</button>' +
      "</div>"
    );
  }

  function renderBannerCard(b) {
    return (
      '<div class="live-preview-card">' +
      (b.image_url ? '<img src="' + esc(b.image_url) + '" alt="">' : "") +
      (!b.hide_overlay
        ? '<div class="live-preview-scrim">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
          '<span class="live-preview-badge">' + esc(b.badge || "Featured") + "</span>" +
          '<span class="small mono" style="color:#E2E8F0">Slide #' + esc(b.display_order || 1) + "</span>" +
          "</div>" +
          "<div>" +
          '<h4 class="live-preview-title">' + esc(b.title || "Banner headline") + "</h4>" +
          (b.highlight ? '<p class="live-preview-sub">' + esc(b.highlight) + "</p>" : "") +
          "</div>" +
          '<div class="live-preview-cta">' + esc(b.cta_text || "Explore") + " (" + esc(b.cta_link || "/") + ")</div>" +
          "</div>"
        : '<div class="live-preview-scrim" style="background:rgba(10,11,14,0.25)"><span class="live-preview-badge">Image-only slide</span></div>') +
      "</div>"
    );
  }

  function renderHeroCard(h) {
    return (
      '<div class="live-preview-card">' +
      (h.imageUrl ? '<img src="' + esc(h.imageUrl) + '" alt="">' : "") +
      '<div class="live-preview-scrim">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
      '<span class="live-preview-badge">' + esc(h.topBadge || "Showcase") + "</span>" +
      (h.imageBadge ? '<span class="small mono" style="color:#E2E8F0">' + esc(h.imageBadge) + "</span>" : "") +
      "</div>" +
      "<div>" +
      '<h4 class="live-preview-title">' + esc(h.title || "Custom Desktop PCs") + "</h4>" +
      '<p class="live-preview-sub">' + esc(h.subtitle || "") + "</p>" +
      "</div>" +
      '<div class="live-preview-cta">' + esc(h.primaryCtaText || "Open PC Builder") + "</div>" +
      "</div></div>"
    );
  }

  // =========================================================
  // TAB 1: HOMEPAGE
  // =========================================================
  function renderWireSnap(mod) {
    if (mod.id === "brand_marquee") {
      return (
        '<div class="wire-snap">' +
        '<div class="snap-chips">' +
        ["NVIDIA", "AMD", "Intel", "ASUS ROG", "Corsair", "Lian Li"]
          .map(function (n) {
            return '<span class="snap-chip">' + esc(n) + "</span>";
          })
          .join("") +
        "</div></div>"
      );
    }

    if (mod.id === "promotional_banners") {
      const published = getSortedBanners().filter(function (b) {
        return b.is_active;
      });
      const lead = published[0];
      if (!lead) {
        return '<div class="wire-snap"><span class="small muted">All banner slides are currently hidden.</span></div>';
      }
      return (
        '<div class="wire-snap">' +
        '<div class="snap-row">' +
        '<div style="min-width:0">' +
        '<div class="small muted">' + published.length + " of " + state.banners.length + " slides published</div>" +
        '<div style="font-weight:600;margin-top:2px">' + esc(lead.title) + "</div>" +
        "</div>" +
        (lead.image_url ? '<img class="snap-thumb" src="' + esc(lead.image_url) + '" alt="">' : "") +
        "</div></div>"
      );
    }

    if (mod.id === "custom_pc_hero") {
      return (
        '<div class="wire-snap">' +
        '<div class="snap-row">' +
        '<div style="min-width:0">' +
        '<div style="font-weight:600">' + esc(state.hero.title) + "</div>" +
        '<div class="small muted">' + esc(state.hero.subtitle) + "</div>" +
        "</div>" +
        (state.hero.imageUrl ? '<img class="snap-thumb" src="' + esc(state.hero.imageUrl) + '" alt="">' : "") +
        "</div></div>"
      );
    }

    if (mod.id === "prebuilt_systems") {
      return (
        '<div class="wire-snap">' +
        '<div class="snap-prebuilts">' +
        state.featuredPrebuiltIds
          .map(function (id, idx) {
            const rig = D.PREBUILT_SYSTEMS.find(function (r) {
              return r.id === id;
            });
            if (!rig) return "";
            return (
              '<div class="snap-rig">' +
              '<img src="' + esc(rig.image) + '" alt="">' +
              '<div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(rig.name) + "</div>" +
              '<div class="muted mono">' + esc(D.formatRupiah(rig.sale_price || rig.price)) + "</div>" +
              (idx < 2 ? '<div class="small" style="color:var(--accent)">Mobile</div>' : "") +
              "</div>"
            );
          })
          .join("") +
        "</div></div>"
      );
    }

    return (
      '<div class="wire-snap">' +
      '<div class="small muted">24+ hardware items pulled live from Products &amp; Stock.</div>' +
      "</div>"
    );
  }

  function renderInspector(selectedMod, modIdx) {
    const header =
      '<div class="inspector-head">' +
      "<div><h2>" + esc(selectedMod.name) + "</h2>" +
      '<div class="small muted">Position #' + (modIdx + 1) + " of " + state.modules.length + "</div></div>" +
      '<div class="row-actions">' +
      '<button type="button" class="btn-icon" aria-label="Move ' + esc(selectedMod.name) + ' up" data-action="move-module" data-index="' + modIdx + '" data-dir="-1"' + (modIdx === 0 ? " disabled" : "") + ">Up</button>" +
      '<button type="button" class="btn-icon" aria-label="Move ' + esc(selectedMod.name) + ' down" data-action="move-module" data-index="' + modIdx + '" data-dir="1"' + (modIdx === state.modules.length - 1 ? " disabled" : "") + ">Down</button>" +
      "</div></div>";

    let body = "";
    if (selectedMod.id === "promotional_banners") {
      const published = getSortedBanners().filter(function (b) {
        return b.is_active;
      });
      const lead = published[0] || getSortedBanners()[0];
      body =
        '<div class="inspector-body">' +
        '<p class="small muted" style="margin:0">' + published.length + " of " + state.banners.length + " carousel slides are currently published on the homepage.</p>" +
        (lead ? renderBannerCard(lead) : "") +
        '<div class="row-actions">' +
        '<button type="button" class="btn-accent" data-action="switch-tab" data-tab="banners">Manage banner slides</button>' +
        '<button type="button" data-action="open-new-banner">Add slide</button>' +
        "</div></div>";
    } else if (selectedMod.id === "custom_pc_hero") {
      const h = state.hero;
      body =
        '<div class="inspector-body">' +
        renderHeroCard(h) +
        '<div class="form-grid">' +
        '<div class="field span-2"><label for="hero-title">Headline</label><input id="hero-title" data-hero-field="title" value="' + esc(h.title) + '"></div>' +
        '<div class="field span-2"><label for="hero-subtitle">Subheading</label><input id="hero-subtitle" data-hero-field="subtitle" value="' + esc(h.subtitle) + '"></div>' +
        '<div class="field span-2"><label for="hero-desc">Description</label><textarea id="hero-desc" data-hero-field="description">' + esc(h.description) + "</textarea></div>" +
        '<div class="field"><label for="hero-cta-text">Primary button text</label><input id="hero-cta-text" data-hero-field="primaryCtaText" value="' + esc(h.primaryCtaText) + '"></div>' +
        '<div class="field"><label for="hero-cta-link">Primary button link</label><input id="hero-cta-link" data-hero-field="primaryCtaLink" value="' + esc(h.primaryCtaLink) + '"></div>' +
        "</div>" +
        '<details class="disclosure">' +
        '<summary><span>More options: Guarantees, secondary button &amp; photo</span><span class="small muted">12 fields</span></summary>' +
        '<div class="disclosure-body">' +
        '<div class="form-grid">' +
        '<div class="field span-2"><label for="hero-img">Showcase image asset</label><select id="hero-img" data-hero-field="imageUrl">' +
        D.LOCAL_IMAGES.map(function (img) {
          return '<option value="' + esc(img.value) + '"' + (h.imageUrl === img.value ? " selected" : "") + ">" + esc(img.label) + "</option>";
        }).join("") +
        "</select></div>" +
        '<div class="field"><label for="hero-topbadge">Top label</label><input id="hero-topbadge" data-hero-field="topBadge" value="' + esc(h.topBadge) + '"></div>' +
        '<div class="field"><label for="hero-badgehi">Highlight note</label><input id="hero-badgehi" data-hero-field="badgeHighlight" value="' + esc(h.badgeHighlight) + '"></div>' +
        '<div class="field"><label for="hero-sec-text">Secondary button</label><input id="hero-sec-text" data-hero-field="secondaryCtaText" value="' + esc(h.secondaryCtaText) + '"></div>' +
        '<div class="field"><label for="hero-sec-link">Secondary link</label><input id="hero-sec-link" data-hero-field="secondaryCtaLink" value="' + esc(h.secondaryCtaLink) + '"></div>' +
        '<div class="field span-2"><label for="hero-g1">Guarantee 1</label><input id="hero-g1" data-hero-field="guarantee1" value="' + esc(h.guarantee1) + '"></div>' +
        '<div class="field span-2"><label for="hero-g2">Guarantee 2</label><input id="hero-g2" data-hero-field="guarantee2" value="' + esc(h.guarantee2) + '"></div>' +
        '<div class="field span-2"><label for="hero-g3">Guarantee 3</label><input id="hero-g3" data-hero-field="guarantee3" value="' + esc(h.guarantee3) + '"></div>' +
        '<div class="field"><label for="hero-ibadge">Image badge</label><input id="hero-ibadge" data-hero-field="imageBadge" value="' + esc(h.imageBadge) + '"></div>' +
        '<div class="field"><label for="hero-isub">Image sub-badge</label><input id="hero-isub" data-hero-field="imageSubBadge" value="' + esc(h.imageSubBadge) + '"></div>' +
        '<div class="field span-2"><label for="hero-ititle">Image title</label><input id="hero-ititle" data-hero-field="imageTitle" value="' + esc(h.imageTitle) + '"></div>' +
        '<div class="field span-2"><label for="hero-idesc">Image caption</label><input id="hero-idesc" data-hero-field="imageDescription" value="' + esc(h.imageDescription) + '"></div>' +
        "</div>" +
        '<div class="row-actions"><button type="button" data-action="reset-hero">Reset showcase defaults</button></div>' +
        "</div></details>" +
        "</div>";
    } else if (selectedMod.id === "prebuilt_systems") {
      const selected = state.featuredPrebuiltIds;
      const remaining = D.PREBUILT_SYSTEMS.filter(function (r) {
        return !selected.includes(r.id);
      });
      body =
        '<div class="inspector-body">' +
        '<p class="small muted" style="margin:0">Pick 4 systems for Ready to Go PCs. Slots 1 and 2 appear on mobile.</p>' +
        selected
          .map(function (id, idx) {
            const rig = D.PREBUILT_SYSTEMS.find(function (r) {
              return r.id === id;
            });
            if (!rig) return "";
            return (
              '<div class="slot-card">' +
              '<img class="slot-thumb" src="' + esc(rig.image) + '" alt="">' +
              '<div class="grow">' +
              '<div class="row-actions">' +
              '<span class="mono small muted">#' + (idx + 1) + "</span>" +
              "<strong>" + esc(rig.name) + "</strong>" +
              (idx < 2 ? '<span class="badge" data-status="Mobile">Mobile</span>' : "") +
              "</div>" +
              '<div class="small muted mono">' + esc(D.formatRupiah(rig.sale_price || rig.price)) + " · " + esc(rig.stockCount) + " in stock</div>" +
              "</div>" +
              '<div class="row-actions">' +
              '<button type="button" class="btn-icon" aria-label="Move ' + esc(rig.name) + ' up" data-action="move-prebuilt" data-index="' + idx + '" data-dir="-1"' + (idx === 0 ? " disabled" : "") + ">Up</button>" +
              '<button type="button" class="btn-icon" aria-label="Move ' + esc(rig.name) + ' down" data-action="move-prebuilt" data-index="' + idx + '" data-dir="1"' + (idx === selected.length - 1 ? " disabled" : "") + ">Down</button>" +
              '<button type="button" class="btn-danger" data-action="remove-prebuilt" data-id="' + esc(rig.id) + '"' + (selected.length <= 1 ? " disabled" : "") + ">Remove</button>" +
              "</div></div>"
            );
          })
          .join("") +
        '<div class="field">' +
        '<label for="add-prebuilt-select">Add replacement (' + selected.length + " of 4)</label>" +
        '<select id="add-prebuilt-select"' + (selected.length >= 4 ? " disabled" : "") + ">" +
        '<option value="">' + (selected.length >= 4 ? "Remove one rig above to swap" : "Select a prebuilt PC...") + "</option>" +
        remaining
          .map(function (r) {
            return '<option value="' + esc(r.id) + '">' + esc(r.name) + " (" + esc(D.formatRupiah(r.sale_price || r.price)) + ")</option>";
          })
          .join("") +
        "</select></div>" +
        '<div class="row-actions"><button type="button" data-action="reset-prebuilts">Restore defaults</button></div>' +
        "</div>";
    } else {
      body =
        '<div class="inspector-body">' +
        '<p class="small muted" style="margin:0">' + esc(selectedMod.description) + "</p>" +
        '<p class="small muted" style="margin:0">Content in this section syncs automatically from partner brands and active catalog inventory. Use the switch on the left or Up/Down above to adjust its placement.</p>' +
        "</div>";
    }

    return '<aside class="inspector" aria-label="Section editor">' + header + body + "</aside>";
  }

  function renderHomepageTab() {
    if (state.uiState !== "normal") return renderStatePlaceholder("homepage layout");

    const modIdx = Math.max(
      0,
      state.modules.findIndex(function (m) {
        return m.id === state.selectedModuleId;
      })
    );
    const selectedMod = state.modules[modIdx] || state.modules[0];

    const stackHtml = state.modules
      .map(function (mod, idx) {
        const isSelected = mod.id === selectedMod.id;
        return (
          '<article class="section-card" data-selected="' + isSelected + '" data-enabled="' + mod.enabled + '">' +
          '<div class="section-card-head">' +
          '<button type="button" class="section-select-btn" data-action="select-module" data-id="' + esc(mod.id) + '">' +
          '<span class="mono muted" style="margin-right:8px">#' + (idx + 1) + "</span>" +
          esc(mod.name) +
          "</button>" +
          '<button type="button" role="switch" class="switch-btn" aria-checked="' + mod.enabled + '" aria-label="Show ' + esc(mod.name) + ' on homepage" data-action="toggle-module" data-id="' + esc(mod.id) + '">' +
          '<span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>' +
          "<span>" + (mod.enabled ? "On" : "Off") + "</span>" +
          "</button>" +
          "</div>" +
          renderWireSnap(mod) +
          "</article>"
        );
      })
      .join("");

    return (
      '<div class="homepage-grid">' +
      '<section aria-label="Homepage section order">' +
      '<div class="wireframe-bar">' +
      '<div class="segmented" role="group" aria-label="Preview viewport">' +
      '<button type="button" data-action="set-viewport" data-mode="desktop" aria-pressed="' + (state.viewportMode === "desktop") + '">Desktop</button>' +
      '<button type="button" data-action="set-viewport" data-mode="mobile" aria-pressed="' + (state.viewportMode === "mobile") + '">Mobile</button>' +
      "</div>" +
      '<button type="button" class="btn-ghost" data-action="reset-modules">Restore defaults</button>' +
      "</div>" +
      '<div class="section-stack" data-viewport="' + esc(state.viewportMode) + '">' +
      stackHtml +
      "</div></section>" +
      renderInspector(selectedMod, modIdx) +
      "</div>"
    );
  }

  // =========================================================
  // TAB 2: BANNERS
  // =========================================================
  function renderBannersTab() {
    if (state.uiState !== "normal") return renderStatePlaceholder("homepage banners");

    const banners = getSortedBanners();
    const safeIdx = banners.length ? Math.min(state.previewSlideIndex, banners.length - 1) : 0;
    const activeSlide = banners[safeIdx];

    const header =
      '<div class="section-bar">' +
      '<div><h2>Homepage banners</h2><p>Manage slides in the storefront hero carousel. Publishing or hiding takes effect immediately.</p></div>' +
      '<button type="button" class="btn-primary" data-action="open-new-banner">Add banner</button>' +
      "</div>";

    if (!banners.length) {
      return (
        '<div class="banners-wrap">' +
        header +
        '<div class="state-card"><h3>No banners yet</h3><p>Create your first slide to promote drops or bundles on the homepage.</p>' +
        '<button type="button" class="btn-primary" data-action="open-new-banner">Add banner</button></div></div>'
      );
    }

    const previewPanel =
      '<section class="carousel-panel" aria-label="Carousel preview">' +
      '<div class="carousel-controls">' +
      '<span class="small muted">Slide ' + (safeIdx + 1) + " of " + banners.length + (activeSlide.is_active ? " (Published)" : " (Hidden)") + "</span>" +
      '<div class="row-actions">' +
      '<button type="button" data-action="step-slide" data-dir="-1">Prev</button>' +
      '<button type="button" data-action="step-slide" data-dir="1">Next</button>' +
      "</div></div>" +
      renderBannerCard(activeSlide) +
      '<div class="dot-strip" aria-label="Select slide to preview">' +
      banners
        .map(function (b, i) {
          return (
            '<button type="button" class="dot-btn mono" data-action="pick-slide" data-index="' +
            i +
            '" aria-current="' +
            (i === safeIdx) +
            '" aria-label="Preview slide ' +
            (i + 1) +
            '">' +
            (i + 1) +
            "</button>"
          );
        })
        .join("") +
      "</div></section>";

    const listHtml =
      '<div class="clean-list">' +
      banners
        .map(function (b, idx) {
          const menuId = "banner-" + b.id;
          const isOpen = state.openMenuId === menuId;
          return (
            '<article class="banner-row" data-active-preview="' + (idx === safeIdx) + '">' +
            (b.image_url
              ? '<img class="row-thumb" src="' + esc(b.image_url) + '" alt="">'
              : '<div class="row-thumb-empty">Text slide</div>') +
            '<div class="grow">' +
            '<div class="row-actions">' +
            '<span class="mono small muted">#' + (idx + 1) + "</span>" +
            "<strong>" + esc(b.title) + "</strong>" +
            '<span class="badge" data-status="' + (b.is_active ? "Published" : "Hidden") + '">' +
            (b.is_active ? "Published" : "Hidden") +
            "</span>" +
            (b.linked_promo_code ? '<span class="badge mono">' + esc(b.linked_promo_code) + "</span>" : "") +
            "</div>" +
            '<div class="small muted" style="margin-top:2px">' + esc(b.cta_text || "Button") + " -> " + esc(b.cta_link) + "</div>" +
            "</div>" +
            '<div class="row-actions">' +
            '<button type="button" data-action="edit-banner" data-id="' + esc(b.id) + '">Edit</button>' +
            '<div class="menu-wrap">' +
            '<button type="button" class="btn-icon" aria-label="More actions for ' + esc(b.title) + '" aria-haspopup="menu" aria-expanded="' + isOpen + '" data-action="toggle-menu" data-menu="' + esc(menuId) + '">...</button>' +
            (isOpen
              ? '<div class="menu-popover" role="menu">' +
                '<button type="button" role="menuitem" class="menu-item" data-action="move-banner" data-id="' + esc(b.id) + '" data-dir="-1"' + (idx === 0 ? " disabled" : "") + ">Move up</button>" +
                '<button type="button" role="menuitem" class="menu-item" data-action="move-banner" data-id="' + esc(b.id) + '" data-dir="1"' + (idx === banners.length - 1 ? " disabled" : "") + ">Move down</button>" +
                '<button type="button" role="menuitem" class="menu-item" data-action="toggle-banner" data-id="' + esc(b.id) + '">' + (b.is_active ? "Hide slide" : "Publish slide") + "</button>" +
                '<button type="button" role="menuitem" class="menu-item danger" data-action="delete-banner" data-id="' + esc(b.id) + '">Delete slide</button>' +
                "</div>"
              : "") +
            "</div></div></article>"
          );
        })
        .join("") +
      "</div>";

    return '<div class="banners-wrap">' + header + previewPanel + listHtml + "</div>";
  }

  // =========================================================
  // TAB 3: DISCOUNT CODES
  // =========================================================
  function renderCodesTab() {
    if (state.uiState !== "normal") return renderStatePlaceholder("discount codes");

    const header =
      '<div class="section-bar">' +
      '<div><h2>Discount codes</h2><p>Manage checkout codes, dates, and category eligibility.</p></div>' +
      '<div class="row-actions">' +
      '<button type="button" data-action="open-simulator">Test code</button>' +
      '<button type="button" class="btn-primary" data-action="open-new-promo">Create code</button>' +
      "</div></div>";

    const pillStatuses = ["All", "Active", "Scheduled", "Paused", "Expired"];
    const filterStrip =
      '<div class="filter-strip">' +
      '<div class="search-field">' +
      '<label class="sr-only" for="promo-search-input">Search discount codes</label>' +
      '<input id="promo-search-input" type="search" placeholder="Search code or campaign..." value="' + esc(state.promoSearch) + '">' +
      "</div>" +
      '<div class="pill-filters" role="group" aria-label="Filter by status">' +
      pillStatuses
        .map(function (st) {
          return (
            '<button type="button" class="pill-btn" data-action="filter-status" data-status="' +
            esc(st) +
            '" aria-pressed="' +
            (state.promoStatus === st) +
            '">' +
            esc(st) +
            "</button>"
          );
        })
        .join("") +
      "</div></div>";

    const promos = getFilteredPromos();
    let listHtml = "";
    if (!promos.length) {
      listHtml =
        '<div class="state-card">' +
        "<h3>No discount codes match your filter</h3>" +
        "<p>Clear the search query or switch back to All to inspect every code.</p>" +
        '<button type="button" data-action="clear-promo-filters">Clear filters</button>' +
        "</div>";
    } else {
      listHtml =
        '<div class="clean-list">' +
        '<div class="code-head-row" aria-hidden="true">' +
        "<div>Code</div><div>Offer</div><div>Status &amp; Ends</div><div>Uses</div><div style=\"text-align:right\">Actions</div>" +
        "</div>" +
        promos
          .map(function (p) {
            const st = D.promoStatus(p);
            const limit = p.max_global_uses != null ? p.max_global_uses : p.usage_limit;
            const used = p.usage_count || 0;
            const hasHistory = used > 0;
            const menuId = "promo-" + p.id;
            const isOpen = state.openMenuId === menuId;
            return (
              '<article class="code-row">' +
              '<div style="min-width:0">' +
              '<strong class="mono">' + esc(p.code) + "</strong>" +
              '<div class="small muted">' + esc(p.title) + "</div>" +
              '<div class="small muted">Scope: ' + esc(formatCategorySummary(p.eligible_categories)) + "</div>" +
              "</div>" +
              '<div style="min-width:0">' +
              '<div style="font-weight:600">' + esc(D.promoBenefit(p)) + "</div>" +
              '<div class="small muted">Min ' + esc(D.formatRupiah(p.min_spend || 0)) + "</div>" +
              "</div>" +
              '<div style="min-width:0">' +
              '<span class="badge" data-status="' + esc(st) + '">' + esc(st) + "</span>" +
              '<div class="small muted" style="margin-top:4px">' + esc(D.formatDateWib(p.ends_at, "No end date")) + " WIB</div>" +
              "</div>" +
              '<div class="mono small">' + esc(limit == null ? used : used + " / " + limit) + "</div>" +
              '<div class="code-cell-actions">' +
              '<button type="button" data-action="edit-promo" data-id="' + esc(p.id) + '">Edit</button>' +
              '<div class="menu-wrap">' +
              '<button type="button" class="btn-icon" aria-label="More actions for ' + esc(p.code) + '" aria-haspopup="menu" aria-expanded="' + isOpen + '" data-action="toggle-menu" data-menu="' + esc(menuId) + '">...</button>' +
              (isOpen
                ? '<div class="menu-popover" role="menu">' +
                  '<button type="button" role="menuitem" class="menu-item" data-action="copy-code" data-code="' + esc(p.code) + '">Copy code</button>' +
                  '<button type="button" role="menuitem" class="menu-item" data-action="simulate-promo" data-id="' + esc(p.id) + '">Test in checkout</button>' +
                  '<button type="button" role="menuitem" class="menu-item" data-action="duplicate-promo" data-id="' + esc(p.id) + '">Duplicate</button>' +
                  '<button type="button" role="menuitem" class="menu-item" data-action="toggle-promo" data-id="' + esc(p.id) + '">' + (p.is_active ? "Pause code" : "Enable code") + "</button>" +
                  '<button type="button" role="menuitem" class="menu-item danger" data-action="delete-promo" data-id="' + esc(p.id) + '">' + (hasHistory ? "Archive code" : "Delete code") + "</button>" +
                  "</div>"
                : "") +
              "</div></div></article>"
            );
          })
          .join("") +
        "</div>";
    }

    return '<div class="codes-wrap">' + header + filterStrip + listHtml + "</div>";
  }

  // =========================================================
  // DRAWER & PUBLISH BAR
  // =========================================================
  function renderDrawer() {
    const root = document.getElementById("drawer-root");
    if (!root) return;
    if (!state.drawer) {
      root.innerHTML = "";
      return;
    }

    const d = state.drawer;
    let title = "";
    let body = "";
    let foot = "";

    if (d.type === "promo") {
      const p = d.draft;
      title = d.mode === "edit" ? "Edit code: " + p.code : "Create discount code";
      body =
        '<form id="promo-drawer-form" class="form-grid">' +
        '<div class="field"><label for="pf-code">Promo code</label><input id="pf-code" name="code" required maxlength="64" style="text-transform:uppercase" value="' + esc(p.code) + '" placeholder="e.g. RTXSUPER10"></div>' +
        '<div class="field"><label for="pf-type">Discount type</label><select id="pf-type" name="discount_type">' +
        [
          ["percentage", "Percentage off (%)"],
          ["fixed_amount", "Fixed amount (IDR)"],
          ["free_shipping", "Free shipping"],
          ["buy_x_get_y", "Buy X Get Y"],
        ]
          .map(function (opt) {
            return '<option value="' + opt[0] + '"' + (p.discount_type === opt[0] ? " selected" : "") + ">" + opt[1] + "</option>";
          })
          .join("") +
        "</select></div>" +
        '<div class="field span-2"><label for="pf-title">Campaign title</label><input id="pf-title" name="title" required value="' + esc(p.title) + '" placeholder="e.g. 10% Off RTX Series GPUs"></div>' +
        '<div class="field span-2"><label for="pf-desc">Description (optional)</label><input id="pf-desc" name="description" value="' + esc(p.description || "") + '"></div>' +
        (p.discount_type !== "buy_x_get_y"
          ? '<div class="field"><label for="pf-val">' +
            (p.discount_type === "percentage" ? "Discount (%)" : p.discount_type === "free_shipping" ? "Shipping cap (IDR, 0 = full)" : "Discount amount (IDR)") +
            '</label><input id="pf-val" name="discount_value" type="number" min="0" value="' + esc(p.discount_value) + '"></div>'
          : '<div class="field span-2"><div class="form-grid">' +
            '<div class="field"><label for="pf-buy-sku">Buy SKU</label><input id="pf-buy-sku" name="buy_sku" value="' + esc((p.buy_x_get_y && p.buy_x_get_y.buy_sku) || "") + '"></div>' +
            '<div class="field"><label for="pf-buy-qty">Buy quantity</label><input id="pf-buy-qty" name="buy_quantity" type="number" min="1" value="' + esc((p.buy_x_get_y && p.buy_x_get_y.buy_quantity) || 1) + '"></div>' +
            '<div class="field"><label for="pf-get-sku">Get SKU</label><input id="pf-get-sku" name="get_sku" value="' + esc((p.buy_x_get_y && p.buy_x_get_y.get_sku) || "") + '"></div>' +
            '<div class="field"><label for="pf-get-pct">Get discount (%)</label><input id="pf-get-pct" name="get_discount_percent" type="number" min="0" max="100" value="' + esc((p.buy_x_get_y && p.buy_x_get_y.get_discount_percent) || 100) + '"></div>' +
            "</div></div>") +
        '<div class="field"><label for="pf-cap">Max discount cap (IDR)</label><input id="pf-cap" name="max_discount" type="number" min="0" value="' + esc(p.max_discount == null ? "" : p.max_discount) + '" placeholder="No cap"></div>' +
        '<div class="field"><label for="pf-min">Min cart spend (IDR)</label><input id="pf-min" name="min_spend" type="number" min="0" value="' + esc(p.min_spend == null ? "" : p.min_spend) + '" placeholder="0"></div>' +
        '<div class="field"><label for="pf-global">Global usage limit</label><input id="pf-global" name="max_global_uses" type="number" min="0" value="' + esc(p.max_global_uses == null ? "" : p.max_global_uses) + '" placeholder="Unlimited"></div>' +
        '<div class="field"><label for="pf-start">Starts on (WIB)</label><input id="pf-start" name="starts_at" type="date" value="' + esc((p.starts_at || "").slice(0, 10)) + '"></div>' +
        '<div class="field"><label for="pf-end">Ends on (WIB)</label><input id="pf-end" name="ends_at" type="date" value="' + esc((p.ends_at || "").slice(0, 10)) + '"></div>' +
        '<div class="field span-2"><span class="field-label">Eligible hardware categories</span><div class="category-chips">' +
        D.CATEGORIES.map(function (c) {
          const active = (p.eligible_categories || []).includes(c.slug);
          return '<button type="button" class="cat-chip-btn" data-action="toggle-draft-category" data-slug="' + esc(c.slug) + '" aria-pressed="' + active + '">' + esc(c.name) + "</button>";
        }).join("") +
        "</div></div>" +
        "</form>";
      foot =
        '<button type="button" data-action="close-drawer">Cancel</button>' +
        '<button type="submit" form="promo-drawer-form" class="btn-primary">' +
        (d.mode === "edit" ? "Save changes" : "Create code") +
        "</button>";
    } else if (d.type === "banner") {
      const b = d.draft;
      title = d.mode === "edit" ? "Edit banner slide" : "Add banner slide";
      body =
        '<div id="banner-live-preview-wrap">' + renderBannerCard(b) + "</div>" +
        '<form id="banner-drawer-form" class="form-grid">' +
        '<div class="field span-2"><label for="bf-img">Background image</label><select id="bf-img" data-banner-field="image_url">' +
        D.LOCAL_IMAGES.map(function (img) {
          return '<option value="' + esc(img.value) + '"' + (b.image_url === img.value ? " selected" : "") + ">" + esc(img.label) + "</option>";
        }).join("") +
        "</select></div>" +
        '<div class="field"><label for="bf-title">Headline title</label><input id="bf-title" required data-banner-field="title" value="' + esc(b.title) + '"></div>' +
        '<div class="field"><label for="bf-highlight">Highlight line</label><input id="bf-highlight" data-banner-field="highlight" value="' + esc(b.highlight || "") + '"></div>' +
        '<div class="field"><label for="bf-badge">Badge text</label><input id="bf-badge" data-banner-field="badge" value="' + esc(b.badge || "") + '"></div>' +
        '<div class="field"><label for="bf-promo">Linked promo code</label><select id="bf-promo" data-banner-field="linked_promo_code"><option value="">None</option>' +
        state.promotions.map(function (pr) {
          return '<option value="' + esc(pr.code) + '"' + (b.linked_promo_code === pr.code ? " selected" : "") + ">" + esc(pr.code) + "</option>";
        }).join("") +
        "</select></div>" +
        '<div class="field"><label for="bf-cta-text">Button text</label><input id="bf-cta-text" data-banner-field="cta_text" value="' + esc(b.cta_text || "") + '"></div>' +
        '<div class="field"><label for="bf-cta-link">Button link</label><input id="bf-cta-link" required data-banner-field="cta_link" value="' + esc(b.cta_link || "") + '"></div>' +
        '<div class="field span-2"><label class="checkbox-row"><input type="checkbox" data-banner-field="hide_overlay"' + (b.hide_overlay ? " checked" : "") + "> Hide text overlay (image-only slide)</label></div>" +
        "</form>";
      foot =
        '<button type="button" data-action="close-drawer">Cancel</button>' +
        '<button type="submit" form="banner-drawer-form" class="btn-primary">' +
        (d.mode === "edit" ? "Save slide" : "Publish slide") +
        "</button>";
    } else if (d.type === "simulator") {
      const selectedPromo = findPromo(state.sim.promoId) || state.promotions[0];
      const simRes = selectedPromo
        ? D.simulateCheckoutDiscount(selectedPromo, state.sim.subtotal, state.sim.category, state.sim.shipping)
        : { valid: false, discount: 0, finalTotal: state.sim.subtotal, reason: "No code selected." };
      title = "Test discount code";
      body =
        '<div class="sim-box">' +
        '<div class="field"><label for="sim-promo">Discount code</label><select id="sim-promo">' +
        state.promotions.map(function (p) {
          return '<option value="' + esc(p.id) + '"' + (selectedPromo && selectedPromo.id === p.id ? " selected" : "") + ">" + esc(p.code) + " (" + esc(D.promoBenefit(p)) + ")</option>";
        }).join("") +
        "</select></div>" +
        '<div class="form-grid">' +
        '<div class="field"><label for="sim-subtotal">Cart subtotal (IDR)</label><input id="sim-subtotal" type="number" min="0" step="100000" value="' + esc(state.sim.subtotal) + '"></div>' +
        '<div class="field"><label for="sim-shipping">Shipping fee (IDR)</label><input id="sim-shipping" type="number" min="0" step="10000" value="' + esc(state.sim.shipping) + '"></div>' +
        '<div class="field span-2"><label for="sim-category">Cart category</label><select id="sim-category"><option value="all">Mixed / All categories</option>' +
        D.CATEGORIES.map(function (c) {
          return '<option value="' + esc(c.slug) + '"' + (state.sim.category === c.slug ? " selected" : "") + ">" + esc(c.name) + "</option>";
        }).join("") +
        "</select></div></div>" +
        '<div class="sim-result" data-valid="' + simRes.valid + '">' +
        '<div class="row-actions"><span class="badge" data-status="' + (simRes.valid ? "Active" : "Expired") + '">' + (simRes.valid ? "Eligible" : "Not eligible") + '</span><span class="small muted">' + esc(simRes.reason) + "</span></div>" +
        '<div class="small">Discount: <strong class="mono" data-sim-discount>' + esc(D.formatRupiah(simRes.discount)) + "</strong></div>" +
        '<div>Total after discount: <strong class="mono" data-sim-total>' + esc(D.formatRupiah(simRes.finalTotal)) + "</strong></div>" +
        "</div></div>";
      foot = '<button type="button" class="btn-primary" data-action="close-drawer">Done</button>';
    }

    root.innerHTML =
      '<div class="drawer-backdrop" data-action="backdrop-close">' +
      '<div class="drawer-panel" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<div class="drawer-head"><h2>' + esc(title) + '</h2><button type="button" class="btn-ghost" data-action="close-drawer">Close</button></div>' +
      '<div class="drawer-body">' + body + "</div>" +
      '<div class="drawer-foot">' + foot + "</div>" +
      "</div></div>";
  }

  function renderPublishBar() {
    const root = document.getElementById("publish-bar-root");
    if (!root) return;
    if (!state.dirty || state.uiState !== "normal" || state.adminSection !== "promotions") {
      root.innerHTML = "";
      return;
    }
    root.innerHTML =
      '<div class="publish-bar" role="region" aria-label="Unsaved homepage changes">' +
      '<div class="publish-info"><span class="publish-dot" aria-hidden="true"></span><span>Unpublished homepage changes</span></div>' +
      '<div class="row-actions">' +
      '<button type="button" data-action="discard-changes">Discard</button>' +
      '<button type="button" class="btn-primary" data-action="publish-changes">Publish changes</button>' +
      "</div></div>";
  }

  // =========================================================
  // MAIN RENDER
  // =========================================================
  function render() {
    applyTheme();
    syncUrl();
    syncAdminChrome();

    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      btn.setAttribute("aria-selected", String(btn.dataset.tab === state.tab));
    });

    const stateSel = document.getElementById("ui-state-select");
    if (stateSel) stateSel.value = state.uiState;

    const app = document.getElementById("app");
    if (!app) return;

    if (state.adminSection !== "promotions") {
      app.innerHTML = renderOtherSectionCard();
    } else if (state.tab === "homepage") {
      app.innerHTML = renderHomepageTab();
    } else if (state.tab === "banners") {
      app.innerHTML = renderBannersTab();
    } else {
      app.innerHTML = renderCodesTab();
    }

    renderPublishBar();
    renderDrawer();
  }

  // =========================================================
  // ACTIONS & EVENT HANDLERS
  // =========================================================
  function openPromoDrawer(mode, promo) {
    state.openMenuId = null;
    state.drawer = {
      type: "promo",
      mode: mode,
      id: promo ? promo.id : null,
      draft: promo
        ? clone(promo)
        : {
            code: "",
            title: "",
            description: "",
            discount_type: "percentage",
            discount_value: 10,
            min_spend: 0,
            max_discount: null,
            max_global_uses: null,
            starts_at: "2026-11-28T00:00:00+07:00",
            ends_at: "2026-12-28T23:59:59+07:00",
            eligible_categories: [],
            buy_x_get_y: { buy_sku: "", buy_quantity: 1, get_sku: "", get_discount_percent: 100 },
            is_active: true,
            usage_count: 0,
            total_discount_given: 0,
          },
    };
    render();
    const first = document.querySelector(".drawer-panel input");
    if (first) first.focus();
  }

  function openBannerDrawer(mode, banner) {
    state.openMenuId = null;
    state.drawer = {
      type: "banner",
      mode: mode,
      id: banner ? banner.id : null,
      draft: banner
        ? clone(banner)
        : {
            title: "New Hardware Drop",
            highlight: "Ready for 60-minute Flagship Pickup",
            badge: "Special Promotion",
            cta_text: "Explore Collection",
            cta_link: "/components",
            image_url: "assets/gpu.jpg",
            hide_overlay: false,
            linked_promo_code: "",
            is_active: true,
            display_order: state.banners.length + 1,
          },
    };
    render();
    const first = document.querySelector(".drawer-panel select, .drawer-panel input");
    if (first) first.focus();
  }

  function closeDrawer() {
    state.drawer = null;
    renderDrawer();
  }

  function syncHeroPreviews() {
    recomputeDirty();
    renderPublishBar();
    const card = document.querySelector(".inspector .live-preview-card");
    if (card) {
      const w = document.createElement("div");
      w.innerHTML = renderHeroCard(state.hero);
      card.replaceWith(w.firstChild);
    }
    const heroBtn = document.querySelector('[data-action="select-module"][data-id="custom_pc_hero"]');
    const heroCard = heroBtn && heroBtn.closest(".section-card");
    const snap = heroCard && heroCard.querySelector(".wire-snap");
    if (snap) {
      const mod = state.modules.find(function (m) {
        return m.id === "custom_pc_hero";
      });
      if (mod) {
        const w2 = document.createElement("div");
        w2.innerHTML = renderWireSnap(mod);
        snap.replaceWith(w2.firstChild);
      }
    }
  }

  function handleAction(action, target) {
    if (action === "open-sidebar") {
      state.mobileSidebarOpen = true;
      syncAdminChrome();
    } else if (action === "close-sidebar") {
      state.mobileSidebarOpen = false;
      syncAdminChrome();
    } else if (action === "select-admin-section") {
      state.adminSection = target.dataset.section || "promotions";
      state.mobileSidebarOpen = false;
      state.openMenuId = null;
      render();
    } else if (action === "refresh-demo") {
      showToast("Refreshed sample store data.");
    } else if (action === "logout-notice") {
      showToast("Log out is disabled in this static design preview.");
    } else if (action === "shortcut-notice") {
      state.mobileSidebarOpen = false;
      syncAdminChrome();
      showToast("Storefront shortcut: " + (target.dataset.target || "/") + " (disabled in preview).");
    } else if (action === "switch-tab") {
      state.tab = target.dataset.tab;
      state.openMenuId = null;
      render();
    } else if (action === "set-viewport") {
      state.viewportMode = target.dataset.mode;
      render();
    } else if (action === "select-module") {
      state.selectedModuleId = target.dataset.id;
      render();
    } else if (action === "toggle-module") {
      const id = target.dataset.id;
      state.modules = state.modules.map(function (m) {
        return m.id === id ? Object.assign({}, m, { enabled: !m.enabled }) : m;
      });
      recomputeDirty();
      render();
    } else if (action === "move-module") {
      const idx = Number(target.dataset.index);
      const dir = Number(target.dataset.dir);
      const nextIdx = idx + dir;
      if (state.modules[nextIdx]) {
        const next = state.modules.slice();
        const tmp = next[idx];
        next[idx] = next[nextIdx];
        next[nextIdx] = tmp;
        state.modules = next;
        recomputeDirty();
        render();
      }
    } else if (action === "reset-modules") {
      state.modules = clone(D.INITIAL_MODULES);
      recomputeDirty();
      render();
      showToast("Homepage section order restored.");
    } else if (action === "reset-hero") {
      state.hero = clone(D.INITIAL_HERO);
      recomputeDirty();
      render();
      showToast("PC builder showcase reset to defaults.");
    } else if (action === "reset-prebuilts") {
      state.featuredPrebuiltIds = clone(D.INITIAL_FEATURED_PREBUILTS);
      recomputeDirty();
      render();
      showToast("Featured prebuilt PCs restored.");
    } else if (action === "move-prebuilt") {
      const idx = Number(target.dataset.index);
      const dir = Number(target.dataset.dir);
      const nextIdx = idx + dir;
      if (state.featuredPrebuiltIds[nextIdx]) {
        const next = state.featuredPrebuiltIds.slice();
        const tmp = next[idx];
        next[idx] = next[nextIdx];
        next[nextIdx] = tmp;
        state.featuredPrebuiltIds = next;
        recomputeDirty();
        render();
      }
    } else if (action === "remove-prebuilt") {
      const id = target.dataset.id;
      if (state.featuredPrebuiltIds.length <= 1) return;
      state.featuredPrebuiltIds = state.featuredPrebuiltIds.filter(function (x) {
        return x !== id;
      });
      recomputeDirty();
      render();
    } else if (action === "publish-changes") {
      state.savedSnapshot = captureSnapshot();
      recomputeDirty();
      render();
      showToast("Homepage changes published (sample preview).");
    } else if (action === "discard-changes") {
      const snap = JSON.parse(state.savedSnapshot);
      state.modules = snap.modules;
      state.hero = snap.hero;
      state.featuredPrebuiltIds = snap.featuredPrebuiltIds;
      recomputeDirty();
      render();
      showToast("Discarded unpublished changes.");
    } else if (action === "step-slide") {
      const dir = Number(target.dataset.dir || 1);
      const len = state.banners.length;
      if (len > 0) {
        state.previewSlideIndex = (state.previewSlideIndex + dir + len) % len;
        render();
      }
    } else if (action === "pick-slide") {
      state.previewSlideIndex = Number(target.dataset.index || 0);
      render();
    } else if (action === "toggle-menu") {
      const id = target.dataset.menu;
      state.openMenuId = state.openMenuId === id ? null : id;
      render();
    } else if (action === "open-new-banner") {
      openBannerDrawer("create", null);
    } else if (action === "edit-banner") {
      const b = findBanner(target.dataset.id);
      if (b) openBannerDrawer("edit", b);
    } else if (action === "move-banner") {
      const id = target.dataset.id;
      const dir = Number(target.dataset.dir);
      const sorted = getSortedBanners();
      const idx = sorted.findIndex(function (b) {
        return b.id === id;
      });
      const nextIdx = idx + dir;
      if (idx >= 0 && sorted[nextIdx]) {
        const tmp = sorted[idx];
        sorted[idx] = sorted[nextIdx];
        sorted[nextIdx] = tmp;
        state.banners = sorted.map(function (b, i) {
          return Object.assign({}, b, { display_order: i + 1 });
        });
        state.openMenuId = null;
        render();
        showToast("Updated slide order.");
      }
    } else if (action === "toggle-banner") {
      const id = target.dataset.id;
      state.banners = state.banners.map(function (b) {
        return b.id === id ? Object.assign({}, b, { is_active: !b.is_active }) : b;
      });
      state.openMenuId = null;
      render();
      showToast("Updated banner visibility.");
    } else if (action === "delete-banner") {
      const id = target.dataset.id;
      state.banners = state.banners
        .filter(function (b) {
          return b.id !== id;
        })
        .map(function (b, i) {
          return Object.assign({}, b, { display_order: i + 1 });
        });
      state.openMenuId = null;
      render();
      showToast("Removed banner slide.");
    } else if (action === "filter-status") {
      state.promoStatus = target.dataset.status;
      state.openMenuId = null;
      render();
    } else if (action === "clear-promo-filters") {
      state.promoSearch = "";
      state.promoStatus = "All";
      render();
    } else if (action === "open-new-promo") {
      state.uiState = "normal";
      openPromoDrawer("create", null);
    } else if (action === "edit-promo") {
      const p = findPromo(target.dataset.id);
      if (p) openPromoDrawer("edit", p);
    } else if (action === "duplicate-promo") {
      const orig = findPromo(target.dataset.id);
      if (!orig) return;
      const copy = clone(orig);
      copy.id = "promo-" + Date.now();
      copy.code = orig.code + "_COPY";
      copy.title = orig.title + " (Copy)";
      copy.usage_count = 0;
      openPromoDrawer("create", copy);
    } else if (action === "copy-code") {
      const code = target.dataset.code;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).catch(function () {});
      }
      state.openMenuId = null;
      render();
      showToast("Copied " + code + ".");
    } else if (action === "toggle-promo") {
      const id = target.dataset.id;
      state.promotions = state.promotions.map(function (p) {
        return p.id === id ? Object.assign({}, p, { is_active: !p.is_active }) : p;
      });
      const updated = findPromo(id);
      state.openMenuId = null;
      render();
      if (updated) showToast(updated.code + (updated.is_active ? " enabled." : " paused."));
    } else if (action === "delete-promo") {
      const id = target.dataset.id;
      const p = findPromo(id);
      if (!p) return;
      state.openMenuId = null;
      if ((p.usage_count || 0) > 0) {
        state.promotions = state.promotions.map(function (item) {
          return item.id === id ? Object.assign({}, item, { is_active: false }) : item;
        });
        render();
        showToast(p.code + " has order history so it was paused instead of deleted.");
      } else {
        state.promotions = state.promotions.filter(function (item) {
          return item.id !== id;
        });
        render();
        showToast("Deleted " + p.code + ".");
      }
    } else if (action === "open-simulator") {
      state.openMenuId = null;
      state.drawer = { type: "simulator" };
      render();
    } else if (action === "simulate-promo") {
      const p = findPromo(target.dataset.id);
      if (p) {
        state.sim.promoId = p.id;
        state.sim.category =
          p.eligible_categories && p.eligible_categories.length ? p.eligible_categories[0] : "all";
      }
      state.openMenuId = null;
      state.drawer = { type: "simulator" };
      render();
    } else if (action === "toggle-draft-category") {
      if (!state.drawer || state.drawer.type !== "promo") return;
      const slug = target.dataset.slug;
      const list = state.drawer.draft.eligible_categories || [];
      state.drawer.draft.eligible_categories = list.includes(slug)
        ? list.filter(function (s) {
            return s !== slug;
          })
        : list.concat([slug]);
      target.setAttribute("aria-pressed", String(state.drawer.draft.eligible_categories.includes(slug)));
    } else if (action === "close-drawer") {
      closeDrawer();
    } else if (action === "retry-state" || action === "restore-sample") {
      state.uiState = "normal";
      render();
      showToast("Loaded sample store data.");
    }
  }

  document.addEventListener("click", function (e) {
    const tabBtn = e.target.closest(".tab-btn");
    if (tabBtn) {
      state.tab = tabBtn.dataset.tab;
      state.openMenuId = null;
      render();
      return;
    }

    if (e.target.id === "theme-toggle") {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
      syncUrl();
      return;
    }

    if (e.target.dataset && e.target.dataset.action === "backdrop-close") {
      closeDrawer();
      return;
    }

    const actionEl = e.target.closest("[data-action]");
    if (actionEl && actionEl.dataset.action !== "backdrop-close") {
      handleAction(actionEl.dataset.action, actionEl);
      return;
    }

    if (state.openMenuId && !e.target.closest(".menu-wrap")) {
      state.openMenuId = null;
      render();
    }
  });

  document.addEventListener("input", function (e) {
    const t = e.target;
    if (t.id === "promo-search-input") {
      state.promoSearch = t.value;
      render();
      const restored = document.getElementById("promo-search-input");
      if (restored) {
        restored.focus();
        restored.setSelectionRange(restored.value.length, restored.value.length);
      }
      return;
    }

    if (t.dataset && t.dataset.heroField) {
      state.hero[t.dataset.heroField] = t.value;
      syncHeroPreviews();
      return;
    }

    if (t.dataset && t.dataset.bannerField && state.drawer && state.drawer.type === "banner") {
      const f = t.dataset.bannerField;
      state.drawer.draft[f] = t.type === "checkbox" ? t.checked : t.value;
      const previewWrap = document.getElementById("banner-live-preview-wrap");
      if (previewWrap) previewWrap.innerHTML = renderBannerCard(state.drawer.draft);
      return;
    }

    if (t.id === "sim-subtotal" || t.id === "sim-shipping") {
      state.sim.subtotal = Number(document.getElementById("sim-subtotal").value || 0);
      state.sim.shipping = Number(document.getElementById("sim-shipping").value || 0);
      renderDrawer();
      const restored = document.getElementById(t.id);
      if (restored) restored.focus();
    }
  });

  document.addEventListener("change", function (e) {
    const t = e.target;
    if (t.id === "ui-state-select") {
      state.uiState = t.value;
      state.openMenuId = null;
      render();
      return;
    }
    if (t.id === "add-prebuilt-select") {
      const val = t.value;
      if (val && state.featuredPrebuiltIds.length < 4 && !state.featuredPrebuiltIds.includes(val)) {
        state.featuredPrebuiltIds = state.featuredPrebuiltIds.concat([val]);
        recomputeDirty();
        render();
      }
      return;
    }
    if (t.dataset && t.dataset.heroField) {
      state.hero[t.dataset.heroField] = t.value;
      syncHeroPreviews();
      return;
    }
    if (t.id === "pf-type" && state.drawer && state.drawer.type === "promo") {
      const form = document.getElementById("promo-drawer-form");
      if (form) {
        const fd = new FormData(form);
        state.drawer.draft.code = String(fd.get("code") || "").toUpperCase();
        state.drawer.draft.title = String(fd.get("title") || "");
        state.drawer.draft.description = String(fd.get("description") || "");
      }
      state.drawer.draft.discount_type = t.value;
      renderDrawer();
      const sel = document.getElementById("pf-type");
      if (sel) sel.focus();
      return;
    }
    if (t.dataset && t.dataset.bannerField && state.drawer && state.drawer.type === "banner") {
      const f = t.dataset.bannerField;
      state.drawer.draft[f] = t.type === "checkbox" ? t.checked : t.value;
      const previewWrap = document.getElementById("banner-live-preview-wrap");
      if (previewWrap) previewWrap.innerHTML = renderBannerCard(state.drawer.draft);
      return;
    }
    if (t.id === "sim-promo" || t.id === "sim-category") {
      if (t.id === "sim-promo") state.sim.promoId = t.value;
      if (t.id === "sim-category") state.sim.category = t.value;
      renderDrawer();
    }
  });

  document.addEventListener("submit", function (e) {
    if (e.target.id === "promo-drawer-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const code = String(fd.get("code") || "").trim().toUpperCase();
      const title = String(fd.get("title") || "").trim();
      if (!code || !title) {
        showToast("Code and campaign title are required.");
        return;
      }
      const d = state.drawer;
      const draft = d.draft;
      const numOrNull = function (name) {
        const v = fd.get(name);
        return v !== null && String(v).trim() !== "" ? Number(v) : null;
      };
      const startDate = String(fd.get("starts_at") || "").trim();
      const endDate = String(fd.get("ends_at") || "").trim();
      const type = String(fd.get("discount_type") || "percentage");
      const nextPromo = {
        id: d.mode === "edit" ? d.id : "promo-" + Date.now(),
        code: code,
        title: title,
        description: String(fd.get("description") || "").trim(),
        discount_type: type,
        discount_value: type === "buy_x_get_y" ? 0 : Number(fd.get("discount_value") || 0),
        max_discount: numOrNull("max_discount"),
        min_spend: numOrNull("min_spend") || 0,
        max_global_uses: numOrNull("max_global_uses"),
        starts_at: startDate ? startDate + "T00:00:00+07:00" : null,
        ends_at: endDate ? endDate + "T23:59:59+07:00" : null,
        eligible_categories: draft.eligible_categories || [],
        buy_x_get_y:
          type === "buy_x_get_y"
            ? {
                buy_sku: String(fd.get("buy_sku") || "").trim() || "SKU-A",
                buy_quantity: Math.max(1, Number(fd.get("buy_quantity") || 1)),
                get_sku: String(fd.get("get_sku") || "").trim() || "SKU-B",
                get_discount_percent: Number(fd.get("get_discount_percent") || 100),
              }
            : null,
        is_active: d.mode === "edit" ? draft.is_active : true,
        usage_count: d.mode === "edit" ? draft.usage_count || 0 : 0,
      };
      if (d.mode === "edit") {
        state.promotions = state.promotions.map(function (item) {
          return item.id === d.id ? nextPromo : item;
        });
        showToast("Updated " + nextPromo.code + ".");
      } else {
        state.promotions = [nextPromo].concat(state.promotions);
        showToast("Created " + nextPromo.code + ".");
      }
      closeDrawer();
      render();
      return;
    }

    if (e.target.id === "banner-drawer-form") {
      e.preventDefault();
      const d = state.drawer;
      const b = d.draft;
      if (!b.title || !b.cta_link) {
        showToast("Headline title and CTA link are required.");
        return;
      }
      const nextBanner = Object.assign({}, b, {
        id: d.mode === "edit" ? d.id : "banner-" + Date.now(),
        type: b.image_url ? "image" : "content",
        display_order: d.mode === "edit" ? b.display_order : state.banners.length + 1,
      });
      if (d.mode === "edit") {
        state.banners = state.banners.map(function (item) {
          return item.id === d.id ? nextBanner : item;
        });
        showToast("Saved banner slide.");
      } else {
        state.banners = state.banners.concat([nextBanner]);
        showToast("Published new banner slide.");
      }
      closeDrawer();
      render();
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (state.drawer) {
        e.preventDefault();
        closeDrawer();
      } else if (state.openMenuId) {
        e.preventDefault();
        state.openMenuId = null;
        render();
      } else if (state.mobileSidebarOpen) {
        e.preventDefault();
        state.mobileSidebarOpen = false;
        syncAdminChrome();
      }
    }
  });

  render();
})();
