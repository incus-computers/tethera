const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, expect } = require("@playwright/test");

const root = __dirname;
const rendersDir = path.join(root, "renders");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const safePath = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const fullPath = path.join(root, safePath);
      if (!fullPath.startsWith(root) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.statusCode = 404;
        res.end("Not found");
        return;
      }
      const ext = path.extname(fullPath);
      res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: "http://127.0.0.1:" + addr.port + "/index.html" });
    });
  });
}

function scanEmDashes() {
  const hits = [];
  for (const name of fs.readdirSync(root)) {
    if (!/\.(html|css|js|md|cjs)$/.test(name)) continue;
    const text = fs.readFileSync(path.join(root, name), "utf8");
    if (text.includes("\u2014")) {
      hits.push(name);
    }
  }
  return hits;
}

(async () => {
  fs.mkdirSync(rendersDir, { recursive: true });
  const emDashFiles = scanEmDashes();
  if (emDashFiles.length > 0) {
    throw new Error("Em dash found in files: " + emDashFiles.join(", "));
  }

  const { server, baseUrl } = await startServer();
  const failures = [];
  const checks = [];

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();

    page.on("pageerror", (err) => failures.push("pageerror: " + err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") failures.push("console.error: " + msg.text());
    });

    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.hostname !== "127.0.0.1") {
        failures.push("External request blocked: " + route.request().url());
        return route.abort();
      }
      return route.continue();
    });

    // 1. Admin Shell & Tab 1: Homepage (Dark)
    await page.goto(baseUrl + "?tab=homepage&theme=dark");
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator("#admin-sidebar")).toBeVisible();
    await expect(page.locator('[data-section="promotions"]')).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".section-card")).toHaveCount(5);
    await page.screenshot({ path: path.join(rendersDir, "v2-homepage-dark.png"), fullPage: false });

    // Switch sidebar tab to Orders and back
    await page.locator('[data-section="orders"]').click();
    await expect(page.locator("#topbar-title")).toHaveText("Order Fulfillment");
    await expect(page.locator("#promo-tab-bar")).toBeHidden();
    await page.locator('#app [data-action="select-admin-section"][data-section="promotions"]').click();
    await expect(page.locator("#topbar-title")).toHaveText("Promotions & Layout");
    await expect(page.locator("#promo-tab-bar")).toBeVisible();

    // Edit PC Builder Showcase + open progressive disclosure + verify sticky publish bar
    await page.locator("#hero-title").fill("Jakarta Custom Workstations.");
    await expect(page.locator(".inspector .live-preview-title")).toHaveText("Jakarta Custom Workstations.");
    await page.locator(".disclosure summary").click();
    await expect(page.locator("#hero-g1")).toBeVisible();
    await expect(page.locator(".publish-bar")).toBeVisible();

    // Reorder selected section up & toggle visibility switch, then publish
    await page.locator('[data-action="move-module"][data-dir="-1"]').click();
    await page.locator('[data-action="toggle-module"][data-id="brand_marquee"]').click();
    await page.locator('[data-action="publish-changes"]').click();
    await expect(page.locator(".publish-bar")).toHaveCount(0);

    // Prebuilt swap
    await page.locator('[data-action="select-module"][data-id="prebuilt_systems"]').click();
    await page.locator('[data-action="remove-prebuilt"][data-id="pb-4"]').click();
    await page.locator("#add-prebuilt-select").selectOption("pb-5");
    await expect(page.locator(".inspector")).toContainText("Stealth Compact RTX 4060 Ti");
    await page.locator('[data-action="publish-changes"]').click();

    // Jump from Homepage Banners summary to Banners tab
    await page.locator('[data-action="select-module"][data-id="promotional_banners"]').click();
    await page.locator('[data-action="switch-tab"][data-tab="banners"]').click();
    await expect(page.locator(".banner-row")).toHaveCount(6);
    await page.screenshot({ path: path.join(rendersDir, "v2-banners-dark.png"), fullPage: false });

    // Test Banner overflow menu, reorder, and drawer edit + Escape
    await page.locator('[data-action="step-slide"][data-dir="1"]').click();
    await expect(page.locator(".carousel-controls")).toContainText("Slide 2 of 6");
    await page.locator('[data-action="toggle-menu"][data-menu="banner-banner-1"]').click();
    await expect(page.locator(".menu-popover")).toBeVisible();
    await page.locator('[data-action="move-banner"][data-id="banner-1"][data-dir="1"]').click();
    await page.locator('[data-action="edit-banner"][data-id="banner-1"]').click();
    await page.locator("#bf-title").fill("White Edition Build Festival 2026");
    await expect(page.locator("#banner-live-preview-wrap .live-preview-title")).toHaveText("White Edition Build Festival 2026");
    await page.locator('.drawer-foot button[type="submit"]').click();
    await expect(page.locator("#app")).toContainText("White Edition Build Festival 2026");
    checks.push("Admin shell + Tab 1 & 2: sidebar nav, wireframe selection, switch toggle, progressive disclosure, sticky publish bar, prebuilt swap, carousel stepper, and banner overflow menu passed.");

    // 3. Tab 3: Discount codes
    await page.locator('.tab-btn[data-tab="codes"]').click();
    await expect(page.locator(".code-row")).toHaveCount(5);
    await page.screenshot({ path: path.join(rendersDir, "v2-codes-dark.png"), fullPage: false });

    await page.locator('[data-action="filter-status"][data-status="Scheduled"]').click();
    await expect(page.locator(".code-row")).toHaveCount(1);
    await page.locator('[data-action="filter-status"][data-status="All"]').click();
    await expect(page.locator(".code-row")).toHaveCount(5);

    await page.locator('[data-action="toggle-menu"][data-menu="promo-promo-rtxsuper"]').click();
    await page.locator('[data-action="simulate-promo"][data-id="promo-rtxsuper"]').click();
    await expect(page.locator("[data-sim-discount]")).toHaveText("Rp 1.450.000");
    await expect(page.locator("[data-sim-total]")).toHaveText("Rp 13.170.000");
    await page.keyboard.press("Escape");
    await expect(page.locator(".drawer-panel")).toHaveCount(0);

    await page.locator('[data-action="open-new-promo"]').click();
    await page.locator("#pf-code").fill("INCUSEXTRA15");
    await page.locator("#pf-title").fill("15% Off Keyboards");
    await page.locator("#pf-val").fill("15");
    await page.locator('[data-action="toggle-draft-category"][data-slug="keyboard"]').click();
    await page.locator('.drawer-foot button[type="submit"]').click();
    await expect(page.locator("#app")).toContainText("INCUSEXTRA15");

    // UI States verification
    await page.locator("#ui-state-select").selectOption("empty");
    await expect(page.locator(".state-card")).toContainText("No discount codes yet");
    await page.locator("#ui-state-select").selectOption("loading");
    await expect(page.locator(".loading-rows")).toBeVisible();
    await page.locator("#ui-state-select").selectOption("error");
    await expect(page.locator(".state-error")).toBeVisible();
    await page.locator('[data-action="retry-state"]').click();
    await expect(page.locator(".code-row")).toHaveCount(6);
    checks.push("Tab 3: status pills, overflow menu simulator math, Escape close, promo creation, and Empty/Loading/Error recovery passed.");

    // Light mode screenshot on Homepage with full Admin Shell
    await page.locator('.tab-btn[data-tab="homepage"]').click();
    await page.locator("#theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.screenshot({ path: path.join(rendersDir, "v2-homepage-light.png"), fullPage: false });
    await page.locator("#theme-toggle").click();

    // Responsive overflow, clip, and tap target checks across 4 widths and all 3 tabs
    const viewports = [
      { name: "mobile-390", width: 390, height: 844 },
      { name: "tablet-768", width: 768, height: 1024 },
      { name: "laptop-1024", width: 1024, height: 900 },
      { name: "desktop-1440", width: 1440, height: 960 },
    ];
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const tab of ["homepage", "banners", "codes"]) {
        await page.locator('.tab-btn[data-tab="' + tab + '"]').click();
        const metrics = await page.evaluate(() => {
          const overflow = document.documentElement.scrollWidth > window.innerWidth;
          const badTargets = [];
          const clipped = [];
          document.querySelectorAll("button, select, input:not([type='checkbox']):not([type='radio'])").forEach((el) => {
            const rect = el.getBoundingClientRect();
            const isVisible = rect.width > 0 && rect.height > 0 && rect.right > 0;
            if (isVisible && rect.height < 43.5) {
              badTargets.push({ tag: el.tagName, text: (el.textContent || "").trim().slice(0, 30), h: rect.height });
            }
          });
          document.querySelectorAll(".admin-topbar > *, .tab-btn, .section-card, .code-row, .banner-row").forEach((el) => {
            const rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.right > window.innerWidth + 1) {
              clipped.push({ text: (el.textContent || "").trim().slice(0, 30), right: rect.right });
            }
          });
          return { overflow, scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, badTargets, clipped };
        });
        if (metrics.overflow) {
          failures.push("Horizontal overflow at " + vp.name + " on " + tab + ": " + metrics.scrollWidth + " > " + metrics.innerWidth);
        }
        if (metrics.badTargets.length > 0) {
          failures.push("Tap targets under 44px at " + vp.name + " on " + tab + ": " + JSON.stringify(metrics.badTargets));
        }
        if (metrics.clipped.length > 0) {
          failures.push("Clipped elements at " + vp.name + " on " + tab + ": " + JSON.stringify(metrics.clipped));
        }
      }
    }

    // Mobile drawer test & screenshot
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.tab-btn[data-tab="homepage"]').click();
    await page.locator("#mobile-menu-btn").click();
    await expect(page.locator("#admin-layout")).toHaveAttribute("data-sidebar-open", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("#admin-layout")).toHaveAttribute("data-sidebar-open", "false");
    await page.screenshot({ path: path.join(rendersDir, "v2-homepage-mobile.png"), fullPage: false });
    checks.push("Responsive check: mobile sidebar drawer + Escape close, zero overflow, zero clipped elements, and >=44px tap targets across 390, 768, 1024, 1440.");

    if (failures.length > 0) {
      console.error("FAILURES:\n" + failures.join("\n"));
      process.exitCode = 1;
    } else {
      console.log(JSON.stringify({ status: "PASS", emDashHits: emDashFiles.length, checks }, null, 2));
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})();
