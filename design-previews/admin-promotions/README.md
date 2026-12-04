# Admin Promotions & Layout Prototype (v2)

De-cluttered interactive prototype for revamping `src/components/admin/FluxPromotionsTab.tsx` and the companion modals in `src/app/admin/page.tsx`. All prototype files remain isolated inside `design-previews/admin-promotions/` and leave `src/` untouched.

## Structure

Uses standard top category tabs (`Homepage`, `Banners`, `Discount codes`) paired with a calm, focused editor:

- **Homepage (`?tab=homepage`)**: Visual storefront wireframe on the left (Desktop/Mobile toggle and inline `On/Off` visibility switch per section) paired with a contextual right inspector (`Up`/`Down` positioning, live preview for PC Builder Showcase with progressive disclosure for secondary fields, 4-slot Featured Prebuilt PCs picker, and a clean summary linking to `Banners`).
- **Banners (`?tab=banners`)**: Top interactive carousel preview (`Prev`/`Next` + slide dots) above a clean slide list with `Edit` and a `...` overflow menu (`Move up`, `Move down`, `Hide`/`Publish`, `Delete`).
- **Discount codes (`?tab=codes`)**: Search bar, status filter pills, scannable rows (`Edit` + `...` overflow menu with `Copy code`, `Test in checkout`, `Duplicate`, `Pause`/`Enable`, `Archive`/`Delete`), and a built-in Checkout Discount Simulator drawer.

## Preview Locally

```bash
python -m http.server 3219 --bind 127.0.0.1 --directory design-previews/admin-promotions
```

Open `http://127.0.0.1:3219/index.html` (supports `?tab=homepage`, `?tab=banners`, `?tab=codes`, and `&theme=light`). Use the quiet footer selector to test **Live sample**, **Empty**, **Loading**, and **Error** UI states.

## Verification

Run the Playwright verification script (checks offline assets, zero console/page errors, all interactive flows, Light/Dark themes, 4 responsive widths, `>= 44px` tap targets, em-dash scan, and PNG renders):

```bash
node design-previews/admin-promotions/verify.cjs
```
