# INCUS Computers Independent Launch Audit and Remediation Handoff

**Hold real orders.** This independent whole-project audit was conducted on 10 December 2026 directly against the application source code, SQL migrations, configuration, and test suite at commit `71d9ba0a` (application code baseline `8cf5b1936d37e88cefe4200ea588f20d1026cd72`), without relying on prior audit documents. It identified **18 launch blockers (A1-A18)**, **21 high-severity defects (A19-A39)**, and **12 medium/low engineering findings (A40-A51)**. Repository links below are relative to this file in `docs/`.

## Recommended Remediation Order

1. **Connected-mode availability and security blockers first (A1, A11, A12, A13, A16, A18):** Fix the `consume_api_budget` scope mismatch that breaks `/api/builder/builds` with HTTP 503 in staging/production, lock down the cross-cart IDOR in `CartRepository`, validate `/api/admin/banners` to block stored `javascript:` XSS, align external image URL validation with `next.config.mjs`, fix phone-OTP registration and `@phone.invalid` handling, and publish reviewed storefront configuration.
2. **Payment, reservation, and inventory integrity next (A2, A3, A4, A5, A6, A7, A10):** Close abandoned Snap attempts cleanly, put post-capture reversals and chargebacks on a visible financial hold, handle Snap card-decline retries without cancelling the shop order prematurely, bind Snap `page_expiry` and `expiry.start_time` to the stock hold, stop Click & Collect settlement from jumping straight to `ready_for_pickup`, decouple partial refunds from physical fulfillment, and add an audited manual refund workflow for Virtual Account / bank transfer orders.
3. **Shipping, storefront accuracy, and financial reporting before opening real checkout (A8, A9, A14, A15, A17):** Replace the hardcoded `TETHERA_WAREHOUSE_ORIGIN` contact, accept Biteship's empty-body webhook installation handshake, eliminate mock/fixture fallbacks from the connected storefront and header search, fix non-builder accessory classification on `/products/[id]`, snapshot `unit_cost_snapshot` at checkout, and fix refund profit/margin reporting.
4. **High-severity reliability, RBAC, catalog, and builder fixes (A19-A39)** before public scale-up, followed by medium/low hardening and UX polish (A40-A51).

For every finding resolved, record the code/SQL change, a regression test that fails before the fix, the migration to apply, and any hosted sandbox check required. Preserve demo mode (`APP_ENV=demo`) for full local simulations, manual restocking after returns, and purchase-time warranty snapshots.

---

## Launch Blockers (Fix Before Accepting Real Orders)

### A1. Saved PC builds fail with HTTP 503 in every connected deployment (`consume_api_budget` scope mismatch)

`abusePolicy()` assigns scopes `build-read` and `build-write` to `/api/builder/builds*`, which middleware forwards to `public.consume_api_budget(...)` in non-demo environments. The SQL function only permits `('auth','shipping','invoice','checkout','webhooks','internal','bulk','privacy','read','write')` and raises `22023 (invalid_budget)`. Middleware treats the non-2xx RPC response as `limit_unavailable` and returns HTTP 503 before the route handler ever runs. Demo mode hides this because it uses in-memory `consumeLocalLimit()`.

**Fix and verify:** Add a migration updating `public.consume_api_budget` to allow `'build-read'` and `'build-write'`. Add a PostgreSQL test iterating over every scope returned by `abusePolicy()` and asserting `consume_api_budget` returns `true`. [Abuse policy](../src/lib/operations/abuse.ts#L11) · [SQL budget allowlist](../supabase/migrations/20261109090000_operational_controls.sql#L19)

### A2. Abandoned Snap sessions and failed `createSnap` calls leave `payment_attempts` open, enabling payment on cancelled orders and trapping `/checkout`

When a buyer opens Midtrans Snap without selecting a payment method (or `createSnap` fails mid-call), Midtrans status returns 404 forever. When the 15-minute stock hold expires, `expire_order_reservations` cancels `orders` and frees stock without updating `payment_attempts`. Next, `prepare_midtrans_attempt` returns the existing `payment_attempts` row on line 39 before checking `orders.status` on line 40, so `initiateHostedPayment` hands back the still-active `redirect_url` for a cancelled order whose stock may already be sold. Meanwhile, `payment_reconcile` fails on every `notFound` attempt and enters exponential backoff, and `/checkout/payment` leaves `tethera_pending_checkout` in `sessionStorage` so the buyer is stuck in a redirect loop on `/checkout`.

**Fix and verify:** Reject/cancel stale attempts when `orders.status = 'cancelled'` and `attempt.expires_at` has elapsed, never return `redirect_url` for a cancelled order, close expired 404 attempts cleanly in `/api/checkout/midtrans/status` and `reconcilePayments`, and clear pending checkout state on cancellation. [Prepare attempt](../supabase/migrations/20261106210000_midtrans_attempts.sql#L38-L40) · [Reservation expiry](../supabase/migrations/20261106180000_inventory_transitions.sql#L56-L68) · [Payment attempts](../src/lib/payment/attempts.ts#L40-L44) · [Status route](../src/app/api/checkout/midtrans/status/route.ts#L15-L22) · [Checkout guard](../src/app/checkout/page.tsx#L487-L490) · [Payment return](../src/app/checkout/payment/page.tsx#L50-L58)

### A3. Post-capture reversals are silently ignored and chargebacks are rejected before recording a financial hold

`apply_midtrans_evidence` treats `capture` (`fraud_status = 'accept'`) as `settled`. If the capture is later voided (`cancel` or `deny`), line 80 checks `v_cancel and a.state not in ('settled','review')`, which evaluates false: the attempt stays `'settled'`, no `payment_review` outbox event is emitted, and the webhook returns HTTP 200. Separately, both `verifiedEvidence` and `apply_midtrans_evidence` omit `'chargeback'`, `'partial_chargeback'`, `'failure'`, and `'authorize'`, rejecting chargeback webhooks with 409 before persisting `payment_events` or blocking fulfillment.

**Fix and verify:** Accept `chargeback`, `partial_chargeback`, `failure`, and `authorize`. Move `payment_attempts.state` to `'review'` and emit `payment_review` on any chargeback or post-settlement `cancel`/`deny`, enforce the hold at both pickup and courier dispatch, and escalate orders already handed over. [Evidence validation](../src/lib/payment/gateway.ts#L50-L51) · [Apply evidence](../supabase/migrations/20261106210000_midtrans_attempts.sql#L71-L88)

### A4. Midtrans Snap retries after `deny` prematurely cancel the order and drop the later settled `transaction_id`

On `transaction_status = 'deny'`, `apply_midtrans_evidence` immediately cancels the order, releases reserved stock, sets `payment_attempts.state = 'cancelled'`, and pins `payment_attempts.transaction_id` to the denied `tx-1`. Midtrans Snap allows the buyer to try a second card or e-wallet on the same `provider_order_id`, generating `tx-2`. When `tx-2` settles, both `verifiedEvidence` and `apply_midtrans_evidence` reject the webhook with 409/22023 on `transaction_id` mismatch before creating any `payment_events` or `payment_review` alert, while `reconcilePayments` ignores `'cancelled'` attempts. Real money is captured silently on a cancelled order.

**Fix and verify:** Keep `payment_attempts` pending on `deny` while the Snap session and reservation remain live (recording `tx-1` in `payment_events` without pinning a failed `transaction_id`), and route any settled transaction arriving on a cancelled/mismatched attempt into `'review'` with a `payment_review` alert instead of throwing 409. Test `deny (tx-1)` followed by `settlement (tx-2)` including out-of-order delivery. [Evidence match](../src/lib/payment/gateway.ts#L48-L49) · [Cancel on deny](../supabase/migrations/20261106210000_midtrans_attempts.sql#L70-L84)

### A5. Midtrans Snap omits `page_expiry` and `expiry.start_time`, allowing payment after stock reservations expire

Stock is held for 15 minutes from checkout creation, but `createSnap` sends only `expiry: { unit: "minutes", duration }` without `expiry.start_time`, without `page_expiry`, and without `enabled_payments`. Midtrans leaves the Snap page open for 24 hours by default and starts the payment expiry clock only when the buyer chooses a channel. Buyers can pay after stock has expired and been sold to someone else.

**Fix and verify:** Send both `page_expiry` and `expiry.start_time` (formatted in `+0700`) bounded strictly before `inventory_reservations.expires_at`, explicitly whitelist `enabled_payments` matching the reservation window, and surface late unfulfillable payments for review/refund. [Snap request](../src/lib/payment/gateway.ts#L36-L41) · [Stock hold](../supabase/migrations/20261106150000_trusted_checkout.sql#L110)

### A6. Click & Collect settlement jumps straight to `ready_for_pickup`, queuing pickup-ready PIN notices before staff source hardware

On settlement (`p_action = 'settle'`), both `transition_order_inventory` and `lifecycle.ts` immediately set non-custom-build Click & Collect orders to `ready_for_pickup`. Database triggers then populate `pickup_ready_event_id` and queue Email and WhatsApp pickup-ready notices containing the 4-digit PIN before staff accept the order, locate physical stock, or scan tracked serial numbers. Because no `ORDER_STATUS_CHANGED` audit entry is written for that jump, Super Admin revert also fails with HTTP 409.

**Fix and verify:** Settle non-assembly Click & Collect orders to `'order_accepted'` in SQL and demo mode so staff must explicitly advance `order_accepted -> finding_stock -> ready_for_pickup` before any pickup-ready notice is queued. [SQL settlement](../supabase/migrations/20261106180000_inventory_transitions.sql#L46-L48) · [Demo settlement](../src/lib/inventory/lifecycle.ts#L59) · [Pickup notice trigger](../supabase/migrations/20261205090000_pickup_ready_notification_events.sql#L5-L47)

### A7. Partial refunds overwrite `orders.status` to `partially_refunded` and park `payment_attempts.state` in `review`, stranding remaining paid items

Completing any partial refund overwrites `orders.status` with `'partially_refunded'`, which has no outgoing transition in `apply_staff_order_change` or `getStaffOrderStep`, blocks `prepare_shipping_dispatch`, and causes Biteship delivery webhooks to park in `review`. Simultaneously, Midtrans `partial_refund` webhooks permanently flip `payment_attempts.state` to `'review'`, blocking `apply_staff_order_change` (`payment_state <> 'settled'`) and stalling `payment_reconcile` forever.

**Fix and verify:** Track refund status independently of physical fulfillment progress so remaining paid items can still be picked, dispatched, delivered, or collected while preserving manual restocking. Keep reconciled partial refunds out of `payment_attempts.state = 'review'`. [Refund status overwrite](../supabase/migrations/20261107010000_refund_recovery.sql#L129) · [Attempt review](../supabase/migrations/20261106210000_midtrans_attempts.sql#L76) · [Staff transitions](../supabase/migrations/20261119100000_staff_order_transitions.sql#L76-L96) · [Dispatch block](../supabase/migrations/20261107040000_packaged_fulfillment.sql#L60-L101)

### A8. Hardcoded legacy `TETHERA_WAREHOUSE_ORIGIN` with fake phone `+6281288990011` is sent on live Biteship bookings

Checkout snapshots hardcoded `TETHERA_WAREHOUSE_ORIGIN` (`"Tethera Dispatch Team"`, `"+6281288990011"`, `"dispatch@tethera.id"`) onto every order, and live Biteship `/v1/orders` bookings transmit that legacy contact and fake phone as the pickup sender. `stores.repository.ts` also retains fake phones (`+62 21 555 0199`, `+62 812 3456 7890`) and `flagship@tethera.com`.

**Fix and verify:** Load dispatch origin contact, phone, address, postal code, and coordinates from validated merchant configuration and fail closed in connected mode if unconfigured or matching placeholder values. Verify against a sandbox Biteship booking payload. [Warehouse constant](../src/lib/shipping/biteship.ts#L26-L40) · [Checkout snapshot](../src/lib/checkout/handler.ts#L44) · [Dispatch payload](../src/lib/shipping/dispatch.ts#L48-L55) · [Stores fallback](../src/lib/db/repositories/stores.repository.ts#L17-L19)

### A9. Biteship webhook endpoint rejects Biteship's empty-body installation verification `POST` with HTTP 400

When configuring a webhook URL in the Biteship Dashboard, Biteship sends an authenticated `POST` request with an empty body and requires a 2xx response to save the endpoint. `notificationBody()` throws HTTP 400 whenever the body is empty or fails JSON parsing, preventing live webhook registration.

**Fix and verify:** After verifying `x-biteship-token` with `timingSafeEqual`, return HTTP `200 { success: true, verified: true }` when the raw body is empty or `{}` with no `event`, while continuing to return 401 for unauthenticated requests. [Biteship webhook](../src/app/api/webhooks/biteship/route.ts#L9-L24)

### A10. No manual refund workflow exists for Virtual Account / Bank Transfer orders

`refundablePayment()` rejects `bank_transfer`, `echannel`, `permata`, and `cstore` with HTTP 409 because Midtrans does not offer API refunds for those channels, yet no manual refund RPC, API action, or admin UI exists to record bank-transfer payouts (and `service_role` cannot write to `public.refunds` directly). Since Virtual Accounts are the primary payment channel for high-value Indonesian PC hardware, staff have no in-app way to record or reconcile most refunds.

**Fix and verify:** Implement an audited `SUPER_ADMIN` manual refund RPC and UI workflow with idempotency key, transfer reference, and cumulative cap enforcement (`<= order.total`), and confirm Midtrans acquirer refund capabilities for `ovo`, `dana`, and `qris`. [Provider channel guard](../src/lib/refunds/provider.ts#L38-L42) · [Refund service](../src/lib/refunds/service.ts#L114-L135) · [Refund table privileges](../supabase/migrations/20261107010000_refund_recovery.sql#L37)

### A11. Phone-based registration fails on Supabase GoTrue phone format mismatch and poisons accounts with `@phone.invalid`

Three compounding defects break phone-OTP accounts:
1. Supabase GoTrue returns `user.phone` without a leading `+` (`62812...`), whereas `finishRegistration()` only normalizes leading `0` to `+62` and compares directly against `session.contact`, rejecting standard `08...` and `+62...` signups with HTTP 403.
2. `auth/page.tsx` collects a real email from phone registrants, but `finishRegistration()` discards `input.email` and saves `session.email` (`<digits>@phone.invalid`), and `customer.ts:34` forbids updating `email` afterward.
3. Authenticated checkout (`routeGuard.ts:151`) overwrites the checkout email with `profile.email` (`@phone.invalid`). The background worker rejects `.invalid` addresses into `blocked` (`recipient_unavailable`), causing customers to lose invoices and pickup PIN emails and permanently flipping `operationsSnapshot().healthy` to `false` (HTTP 503 on `/api/internal/operations`).

**Fix and verify:** Normalize both `session.contact` and `input.phone` through one canonical phone helper (`normaliseIdentifier`). Provide a verified notification email flow for phone-registered accounts, stop overwriting valid verified checkout emails with `@phone.invalid`, and cancel (rather than block) email jobs when a phone-only account has no verified email. [Session synthesis](../src/lib/auth/session.ts#L74) · [Registration check](../src/lib/auth/customer.ts#L71-L94) · [Auth UI](../src/app/auth/page.tsx#L318-L358) · [Checkout override](../src/lib/auth/routeGuard.ts#L150-L151) · [Email rejection](../src/lib/jobs/worker.ts#L45) · [Health alarm](../src/lib/operations/monitor.ts#L34-L36)

### A12. Cross-cart IDOR in `CartRepository.updateQuantity()` and `removeItem()` allows modifying or deleting any other user's cart items

`POST /api/cart` and `DELETE /api/cart` pass `(cart.id, cartItemId)` to `CartRepository.updateQuantity()` and `removeItem()`, which invoke `this.itemsRepository.update(cartItemId, ...)` and `delete(cartItemId)` via the service-role client (bypassing RLS) without filtering by `cart_id = cartId`. Any anonymous or authenticated user who supplies another user's `cartItemId` mutates or deletes that user's cart item. In addition, `getCartWithItems()` ignores `variant_id`, `custom_build_id`, and `prod.is_active`, and `updateQuantity` fails to guard `NaN`.

**Fix and verify:** Scope every `cart_items` update/delete to both `id` and `cart_id`, validate `Number.isSafeInteger(quantity)`, hydrate variant pricing/stock and active checks, and add a regression test proving User B cannot mutate or delete User A's `cartItemId`. [Cart repository](../src/lib/db/repositories/cart.repository.ts#L221-L248) · [Cart API](../src/app/api/cart/route.ts#L95-L97)

### A13. Unvalidated `POST`/`PUT /api/admin/banners` allows stored `javascript:` XSS links, mass assignment, and ID collisions

Unlike `/api/admin/homepage-modules`, `POST` and `PUT /api/admin/banners` apply zero validation to `cta_link`, `secondary_cta_link`, `image_url`, `display_order`, or field lengths. `handlePUT` spreads `{ id, ...updates }` directly into `writeCatalog`, allowing `javascript:` or `data:` links to be persisted and rendered inside `<Link href={...}>` on the public homepage `/`. `handlePOST` generates `banner-${Date.now()}` (collision-prone), and `handleDELETE` returns HTTP 200 `{ success: false, message: "...deleted successfully." }` when the banner does not exist.

**Fix and verify:** Validate all banner fields with strict allowlists (`readFields`, link schemes limited to `https://` or local `/...`, integer `display_order` bounds), generate `banner-${randomUUID()}`, and return 404 on missing delete targets. [Banner API](../src/app/api/admin/banners/route.ts#L97-L236) · [Homepage rendering](../src/components/marketing/PromotionalBanners.tsx#L141-L143)

### A14. Connected storefront serves hardcoded mock products on `/` and header search, revives archived/404 products on `/products/[id]`, and recommends mock related hardware

1. `HomePage` populates the entire Item Catalog from `MOCK_COMPONENTS` (`app/page.tsx:204`) and falls back to `PREBUILT_SYSTEMS` during load/failure (line 253).
2. `PredictiveSearchDropdown` searches exclusively over static `MOCK_COMPONENTS` and `PREBUILT_SYSTEMS`, never queries `/api/products`, never checks stock before displaying `"In Stock"`, and hardcodes `"incl. tax"`.
3. `/products/[id]` unconditionally calls `getProductOrPrebuiltById(id)` and falls back to mock fixtures when `/api/products/[id]` returns 404 (or during loading), merges mock specs onto live products, and renders `"Matching Hardware & Components"` exclusively from `MOCK_COMPONENTS`.
4. `prebuiltFromProduct()` also merges fields from `PREBUILT_SYSTEMS` whenever an ID matches a fixture.

**Fix and verify:** Restrict all fixture data strictly to explicit demo mode. Wire `/` Item Catalog, `PredictiveSearchDropdown`, and PDP related products to live `/api/products` queries with loading, empty, and error states, and render a real 404 when `/api/products/[id]` returns 404. [Homepage](../src/app/page.tsx#L204-L256) · [Header search](../src/components/navigation/PredictiveSearchDropdown.tsx#L108-L131) · [Product detail](../src/app/products/%5Bid%5D/page.tsx#L53-L108) · [Prebuilt mapper](../src/lib/data/prebuiltCatalog.ts#L9-L50)

### A15. Non-builder products (accessories and custom categories without `pc_builder_slot`) are misclassified as prebuilt PCs on `/products/[id]`, dropping variants and breaking checkout

`products/[id]/page.tsx:206` defines `isComponent = Boolean(product.slot || product.pc_builder_slot)`. Any product in an admin-created custom category (e.g., Monitors, Cables, Chairs) or any product with `pc_builder_slot: null` enters the prebuilt cart branch (`addCustomPC` with `isPrebuilt: true`), discarding `activeVariation.id` and quantity. Checkout then sends `variantId: null` and rejects variant products with HTTP 409 `"Choose an available product variant."`. Separately, `catalogComponents.ts:10` drops products lacking both `pc_builder_slot` and a hardcoded category match from `/components`.

**Fix and verify:** Identify prebuilts positively (`category_slug === "pre-built-systems"` or `specs?.prebuilt === true`), send all other products through the standard cart item path preserving `variationId`, and include custom-category non-prebuilt products on `/components`. [PDP purchase handler](../src/app/products/%5Bid%5D/page.tsx#L206-L360) · [Checkout normalization](../src/lib/checkout/catalog.ts#L69-L154) · [Catalog filter](../src/lib/data/catalogComponents.ts#L10)

### A16. External HTTPS image URLs accepted by Product and Banner editors/APIs crash Next.js `next/image` across storefront and admin

`productInput.ts:41` permits any `https://` hostname and `banners/route.ts` performs no URL validation; both editors preview pasted URLs with native `<img>`. However, storefront cards, the homepage hero carousel, and admin tables render them with `next/image`, while `next.config.mjs:15-24` only permits `images.unsplash.com` and `plus.unsplash.com` (and CSP `img-src` blocks arbitrary hosts). Pasting any supplier CDN image crashes `/` or `/admin` at runtime.

**Fix and verify:** Enforce the exact same allowed hosts (or internal `/api/uploads/<uuid>.webp` uploads only) across `productInput.ts`, `banners/route.ts`, `next.config.mjs`, and CSP `img-src`. [Next image config](../next.config.mjs#L15-L24) · [Product image validator](../src/lib/admin/productInput.ts#L35-L44) · [Banner image](../src/components/marketing/PromotionalBanners.tsx#L146-L153) · [Catalog tile](../src/components/products/ProductItemTileImage.tsx#L35-L50)

### A17. Checkout never snapshots `order_items.unit_cost_snapshot`, and any single refund permanently blanks out storewide profit while product reports ignore refunds

1. `priceBasket()` omits `unit_cost_snapshot` from every `order_items` payload, `AdminProductEditor.tsx` has no `cost_price` field, and `product_variants` has no `cost_price` column. Every real order line commits with `unit_cost_snapshot = NULL`, turning gross profit, margin %, and unit cost to `Unavailable` across Sales Analytics.
2. `salesReport.ts:59` defines `profit = (row) => row.missingProfit || row.refunded > 0 ? null : row.netMerchandise - row.cost`. A single completed refund anywhere in store history permanently makes `lifetime.refunded > 0`, blanking `lifetimeGrossProfit` forever.
3. `read_staff_sales_report` records refunds only with `product_id = null`, so per-product sales tables continue reporting 100% of refunded units and revenue as valid sales.

**Fix and verify:** Snapshot approved SKU cost onto `order_items.unit_cost_snapshot` at checkout (and lock it in `protect_financial_line`), add `cost_price` editing for products/variants, and attribute refunds accurately so both storewide and per-product profit remain computable after refunds. [Checkout line builder](../src/lib/checkout/catalog.ts#L165-L167) · [Sales report SQL](../supabase/migrations/20261204110000_staff_sales_report.sql#L21-L47) · [Profit calculation](../src/lib/admin/salesReport.ts#L59-L111)

### A18. Default unreviewed draft storefront configuration blocks all connected checkout (`503`) and Click & Collect (`409`)

`businessConfig.ts` ships with `policiesReviewed: false`, `openingHours: null`, `effectiveDate: null`, and `policyVersion: "2026-11-08-draft-1"`. Unless `STOREFRONT_BUSINESS_JSON` is populated with valid reviewed values in the hosted deployment, every real checkout returns HTTP 503, Click & Collect returns HTTP 409, and policy pages emit `noindex`. Worse, `profile.ts:57` silently catches malformed `STOREFRONT_BUSINESS_JSON` and falls back to `draft()` without logging any server error.

**Fix and verify:** Publish approved INCUS Computers legal policies, contact details, and opening hours in `STOREFRONT_BUSINESS_JSON` (or `businessConfig.ts` after sign-off), log parse errors loudly on startup/request, and verify `profile.status === "published"` in pre-launch health checks. [Business config](../src/lib/storefront/businessConfig.ts#L4-L9) · [Profile parser and guard](../src/lib/storefront/profile.ts#L50-L68)

---

## High Severity Findings (Operational, Reliability, Security & Data Integrity)

### A19. Background maintenance jobs process `limit = 1` and stall into backoff/dead-letter on any `review` row; `shipping_reconciliation_candidates` endlessly re-polls terminal bookings

`worker.ts:66` reconciles only 1 payment, 1 shipment, or 1 refund per job and throws `JobError("provider_reconciliation_required")` whenever any result has `state === "review"`, `notFound`, or `success === false`. Because `schedule_background_maintenance` allows only one active job per kind, a single `review` record sends the job into 32-minute exponential backoff and `dead` state, starving all other pending orders. Compounding this, `shipping_reconciliation_candidates` keeps selecting terminal `cancelled`/`failed`/`rejected`/`returned` rows in `state = 'review'` and `provider_id IS NULL` rows (which always throw), forcing permanent HTTP 503s on `/api/internal/shipping/reconcile`.

**Fix and verify:** Increase batch limits (e.g., 20), exclude operator-parked terminal `review` and `provider_id IS NULL` rows from automated provider polling (alerting operators separately), and only fail maintenance jobs on transient transport/5xx errors. [Worker reconciliation](../src/lib/jobs/worker.ts#L64-L68) · [Shipping candidates SQL](../supabase/migrations/20261205110000_shipping_reconciliation_candidates.sql#L3-L27) · [Reconcile dispatch](../src/lib/shipping/dispatch.ts#L171-L211)

### A20. `expire_order_reservations` lacks per-order error isolation (batch poison pill) and cancels FDS-challenged Midtrans payments

`expire_order_reservations` loops over expired orders (`ORDER BY orders.id`) without a `BEGIN ... EXCEPTION` subtransaction per order. A single order with `23514` reservation drift aborts and rolls back the entire batch on every minute forever. Additionally, it never checks `payment_attempts`, so a credit card transaction in Midtrans FDS `challenge` (which keeps `state = 'pending'` pending merchant review) is cancelled at T+15m and its stock sold to another buyer before the challenge is approved.

**Fix and verify:** Isolate each order inside a subtransaction in `expire_order_reservations` so healthy expiries still commit while drifted orders are surfaced for review. Check/reconcile active `payment_attempts` (and hold reservations on FDS `challenge`) before cancelling. [Expiry RPC](../supabase/migrations/20261106180000_inventory_transitions.sql#L56-L68) · [FDS challenge handling](../supabase/migrations/20261106210000_midtrans_attempts.sql#L74-L83)

### A21. `withApiProtection` overwrites all HTTP 5xx JSON bodies, wiping out `/api/internal/operations` unhealthy diagnostic snapshots

`GET /api/internal/operations` intentionally returns HTTP `503` with a curated diagnostic snapshot (`worker.stale`, `queue.blocked/review/dead`, `privacy.open`) whenever `snapshot.healthy === false`, and internal reconciliation routes return `503` with per-item results. However, `apiProtection.ts:55-63` unconditionally replaces every `response.status >= 500` body (except `/api/health`) with a generic `"Service temporarily unavailable"` message, blinding authorized monitoring callers when the system is unhealthy.

**Fix and verify:** Add an explicit `allowStructured503` opt-in in `withApiProtection` for authenticated internal monitoring/reconciliation routes whose 503 bodies are already redacted, while still redacting uncaught exceptions. [API protection wrapper](../src/lib/operations/apiProtection.ts#L55-L63) · [Operations monitor route](../src/app/api/internal/operations/route.ts#L9-L10)

### A22. Active whole-order dispatch (`prepare_shipping_dispatch`) and staff transitions omit strict settled-payment verification enforced in `prepare_parcel_dispatch`

`prepare_parcel_dispatch` verifies that a non-demo `payment_attempts` row exists with `state = 'settled'`, `transaction_id = o.payment_reference`, `amount = o.total`, and matching `environment`. However, `/api/admin/fulfillments` currently disables parcel creation (409), making `prepare_shipping_dispatch` the sole active booking RPC, and it only checks `not exists(payment_attempts where state = 'review')`. `apply_staff_order_change` similarly allows `payment_state IS NULL` and skips amount, transaction ID, and environment verification.

**Fix and verify:** Enforce the full `payment_attempts` settled/amount/transaction/environment invariant in both `prepare_shipping_dispatch` and `apply_staff_order_change` for non-demo environments. [Dispatch RPC comparison](../supabase/migrations/20261107040000_packaged_fulfillment.sql#L61-L106) · [Staff transition check](../supabase/migrations/20261119100000_staff_order_transitions.sql#L61-L78)

### A23. Lock-order inversion deadlock between `commit_checkout` and `transition_order_inventory` on multi-variant orders

`commit_checkout_before_financials` locks `product_variants` `FOR UPDATE` ordered by `variant_id`, while `transition_inventory_before_financials` locks `product_variants` ordered by `(product_id, variant_id, id)`. Concurrent checkout and settlement/expiry on two variants whose `product_id` and `variant_id` sort in opposite directions can deadlock (`40P01`).

**Fix and verify:** Standardize lock acquisition order on `product_variants` across both functions (e.g., `ORDER BY product_id, id` or `ORDER BY id`). [Checkout locking](../supabase/migrations/20261106150000_trusted_checkout.sql#L69-L70) · [Inventory locking](../supabase/migrations/20261106180000_inventory_transitions.sql#L27-L29)

### A24. Unfiltered full-table `findMany({})` scans in `WishlistRepository` and `ReviewsRepository` break past 1,000 rows and load cross-customer PII into memory

`WishlistRepository.getWishlist()` calls `this.findMany({})` and `ReviewsRepository.canUserReview()` calls `ordersRepository.findMany({})` on every signed-in product page load, filtering in Node memory. Under Supabase PostgREST's default 1,000-row cap, wishlists and verified-buyer review checks silently fail once total rows exceed 1,000, while every signed-in PDP visit loads up to 1,000 other customers' full order rows into server memory. Additionally, `GET /api/wishlist` ignores `product_variants` stock, marking variant-stocked products Out of Stock.

**Fix and verify:** Push owner filters directly into DB queries (`user_id` / `anonymous_session_token` for wishlists; `customer_id` or a dedicated RPC for review eligibility), and hydrate wishlist availability via `withVariantAvailability`. [Wishlist repo](../src/lib/db/repositories/wishlist.repository.ts#L14-L34) · [Reviews repo](../src/lib/db/repositories/reviews.repository.ts#L88-L97) · [Wishlist API](../src/app/api/wishlist/route.ts#L50-L58)

### A25. `GET /api/orders/track` perpetually renews 30-day guest tracking tokens and exposes an order-number existence oracle (`404` vs `401`)

`GET /api/orders/track?token=...` calls `sanitizeOrderForTracking()`, which mints and returns a fresh 30-day HMAC token on every read, turning a 30-day link into a renewable perpetual link. Furthermore, looking up the order before validating the token returns HTTP 404 for nonexistent order numbers versus HTTP 401 for existing order numbers with an invalid signature, enabling unauthenticated enumeration of valid `INC...` order numbers.

**Fix and verify:** Never mint a new tracking token on `GET` (only on authenticated/verified `POST` requests or order creation), and return an identical HTTP 404 response for both missing orders and invalid/expired tokens. [Track route](../src/app/api/orders/track/route.ts#L19-L20) · [Token check](../src/app/api/orders/track/route.ts#L106-L135) · [Token lifetime](../src/lib/utils/orderTracking.ts#L11-L24)

### A26. PC Builder "Parts Only" (`srv-self`) is tagged `is_custom_build: true`, routing loose parts through workshop assembly and blocking split parcels

`priceBasket()` marks every PC Builder part with `is_custom_build: true` and `checkout_metadata.build` before checking `build.serviceId`. Even when the customer selects `"Parts Only / Self-Assembly Kit"` (`srv-self`, Rp 0 assembly fee), settlement routes the order to `assembly_in_progress -> testing_bench`, and `prepare_parcel_dispatch` forbids splitting the loose component boxes despite quoting them as separate parcels.

**Fix and verify:** Resolve the assembly tier before constructing line items, set `is_custom_build: tier.id !== "srv-self"`, and apply single-box assembly constraints only to technician-assembled tiers (`srv-standard`, `srv-express`). [Checkout lines](../src/lib/checkout/catalog.ts#L165-L222) · [Settlement routing](../supabase/migrations/20261106180000_inventory_transitions.sql#L46) · [Parcel grouping](../supabase/migrations/20261107040000_packaged_fulfillment.sql#L77)

### A27. PC Builder client vs server compatibility/wattage divergence, missing GPU/iGPU check, and unchecked duplicate-SKU storage stock

1. `requiredBuildSlots()` omits `gpu`, and neither builder nor checkout verifies integrated graphics (`iGPU`) capability when selling an assembled/tested PC without a discrete GPU (e.g., Intel `-F`/`-KF` CPUs produce zero video output).
2. Client (`useBuilderStore.ts`) defaults missing GPU length to `0`, case clearance to `400`, and PSU wattage to `750`, and uses a different wattage formula (`cpu + gpu + 100`, min 550W, rounded to 50W) than server checkout (`sum(tdp) + 100`, strict spec checks), allowing builds in `/builder` that fail at checkout and interpolating literal `"undefined"` into mismatch messages.
3. `PCBuilderView` checks stock per slot independently, allowing the same 1-unit SSD in primary, secondary, and tertiary slots (failing checkout with 409).
4. `replacementIssues()` omits PSU wattage filtering, `"Parts Only"` still requires all 7 core slots, and `prebuiltCartBaseline()` looks up mock `PREBUILT_SYSTEMS`/`BUILDER_CATALOG` instead of live data.

**Fix and verify:** Share one compatibility/wattage validator between client and server, track `integratedGraphics` and require usable video output (or explicit customer-supplied GPU option) on assembled builds, aggregate duplicate `(productId, variantId)` quantities against stock, and remove mock lookups from `cartParts.ts`. [Build requirements](../src/lib/builder/buildRequirements.ts#L3-L8) · [Builder store](../src/lib/store/useBuilderStore.ts#L142-L209) · [Checkout validation](../src/lib/checkout/catalog.ts#L191-L210) · [Builder view](../src/components/builder/PCBuilderView.tsx#L108-L110) · [Cart baseline](../src/lib/builder/cartParts.ts#L27-L32)

### A28. Warranty/RMA claims allowed on unfulfilled orders (freezing fulfillment) and already-returned items; `receive_return_items` ignores item-level claim scope; serials are only order-unique

1. `submit_warranty_claim` and `create_return_request` accept any paid order not yet cancelled/refunded, including `order_accepted` and `assembly_in_progress`. Because `apply_staff_order_change` blocks all fulfillment progress while any open `return_requests` row exists, a premature claim freezes warehouse fulfillment.
2. Warranty eligibility neither subtracts quantities already returned in `return_receipt_items` nor anchors warranty start to delivery/collection date (using `paid_at` instead).
3. On item-scoped warranty claims (`warranty_order_item_id`), `receive_return_items` still accepts any `order_item_id` on the order instead of restricting receipts to the claimed line and quantity.
4. `order_item_serials_order_product_number` enforces serial uniqueness only per `(order_id, product_key, upper(serial_number))`, allowing the same physical serial number to be assigned to multiple customer orders.

**Fix and verify:** Gate warranty claims to fulfilled/received statuses (`delivered`, `delivery_arrived`, `collected`, `finished`, `completed`), deduct already-returned quantities, enforce `warranty_order_item_id`/`warranty_quantity` in `receive_return_items`, and enforce cross-order serial uniqueness for active/non-returned units. [Warranty submission](../supabase/migrations/20261203090000_customer_warranty_claims.sql#L61-L98) · [Warranty items](../supabase/migrations/20261204140000_item_warranty_claims.sql#L23-L25) · [Return receipts](../supabase/migrations/20261120160000_return_receipts_without_stock.sql#L52-L67) · [Serial index](../supabase/migrations/20261120120000_order_serial_tracking.sql#L16-L17)

### A29. WhatsApp HTTP 429 retries divert immediately to manual `review`, and WhatsApp consent is missing from customer UI and guest checkout

1. On attempt 1, `startRemote()` records `remote_started_at`, then Meta HTTP `429` triggers a `"retry"` error. On attempt 2, `worker.ts:86` unconditionally throws `whatsapp_outcome_unknown` (`"review"`) whenever `remote_started_at` is set, and `repair_background_job` blocks operators from retrying non-Resend jobs once `remote_started_at` is present.
2. `worker.ts:54` silently cancels all WhatsApp notices unless `profile.whatsapp_updates === true`. Guest orders have no profile (100% of guest WhatsApp notices cancel silently), and neither registration nor `/account` Preferences provides a UI toggle for `whatsappUpdates`. When opted in, the worker sends pickup PINs to the unverified checkout `order.customer_phone`, and rejects valid Indonesian numbers entered without leading `0`/`62` (`812...`).

**Fix and verify:** Allow clean retries on known-unsent HTTP `429` responses, add explicit transactional WhatsApp consent controls (including guest checkout) bound to verified contact rules, surface delivered channels to staff, and normalize `^8` -> `628`. [Worker WhatsApp path](../src/lib/jobs/worker.ts#L48-L88) · [Meta provider](../src/lib/jobs/providers.ts#L30) · [Job repair SQL](../supabase/migrations/20261107100000_durable_jobs.sql#L72) · [Account preferences](../src/app/account/page.tsx#L1347-L1390)

### A30. Unverified hardcoded warranty, provenance, stock-image padding, and promo promises across PDP and storefront

1. `products/[id]/page.tsx` hardcodes `"24 Months Return-To-Base Precision Care"` (ignoring DB `warranty_months`), `"Flagship Store Aisle 3 / Holding Bin B-12"`, `"Authorized Distributor Indonesian Stock"`, and `"7-Day Store Immediate Replacement Policy"` (contradicting `draftPolicies.ts`).
2. `getProductOverviewData()` appends fabricated category-wide claims (e.g., `"Lifetime Limited Warranty"` on all RAM, `"5-Year"` on all Storage, `"Native DDR5"` on all CPUs, `"Clean Windows 11 installation"` on all prebuilts).
3. `getProductGalleryImages()` pads any product with fewer than 4 uploaded photos using unrelated Unsplash stock photos, and `PromotionalBanners.tsx` falls back to `CANONICAL_PROMO_SLIDES` advertising nonexistent Rp 1.5M-3.5M discounts and 3-year warranties.

**Fix and verify:** Display the actual `product.warranty_months` everywhere while keeping purchase-time snapshots, remove fabricated category copy and Unsplash gallery padding, and replace fallback promo slides with proper empty/loading states. [PDP warranty and copy](../src/app/products/%5Bid%5D/page.tsx#L887-L1033) · [Generated copy and padding](../src/lib/data/mockHardware.ts#L1669-L2041) · [Promo banner fallback](../src/components/marketing/PromotionalBanners.tsx#L31-L73)

### A31. Product detail variation defects: `[object Object]` rendered in specs, unclamped quantity on variant switch, stale SKU, null-specs crash, and Rp 0 discount display

1. `publicCatalogProduct()` keeps `specs.variations` inside `specs`, and `/products/[id]` iterates `Object.entries(componentItem!.specs)` calling `.toString()`, rendering `Variations: [object Object],...` in customer-visible tables (and risking `TypeError` when `specs` is null).
2. Switching from a high-stock variant to a low-stock variant does not clamp `quantity`, letting customers add more units than available stock.
3. PDP displays parent `product.sku` instead of `activeVariation?.sku || product.sku`, and treats `salePrice === 0` on a variant as `-100% OFF` (`Rp 0`).

**Fix and verify:** Exclude non-scalar objects (`variations`, `shipping`) from displayed spec tables with null-safe guards, clamp `quantity` on variant change, show variant SKU, and require `salePrice >= 1` for discounts. [PDP specs and variant state](../src/app/products/%5Bid%5D/page.tsx#L226-L379) · [Specs table](../src/app/products/%5Bid%5D/page.tsx#L983-L1008) · [Public serializer](../src/lib/api/publicCatalog.ts#L63-L68)

### A32. Out-of-stock prebuilts addable from cards, CartDrawer lets OOS items increment to 99, empty images crash `next/image`, and guest wishlist/cart never merge on login

1. `PrebuiltSystemCard` never disables `"Add to Cart"` when `stockCount <= 0`.
2. `CartDrawer` and `useCartStore` fall back to `maxStock = 99` when `stockCount === 0`, letting buyers increment OOS items to 99 units, and look up `MOCK_COMPONENTS`/`PREBUILT_SYSTEMS` to invent slashed original prices.
3. Passing `images: []` renders `<Image src="" />`, throwing a Next.js runtime error on cards and cart thumbnails.
4. `useAuthStore.login()` and `register()` never call `/api/wishlist/merge` (so guest wishlists vanish on sign-in), `useAuthStore.logout()` leaves the previous user's `localStorage` cart intact on shared devices, and guest cookie format mismatches (`gst_<uuid>` vs 43-char regex in `routeGuard.ts:104`) break legacy cookie merges.

**Fix and verify:** Enforce OOS gating on `PrebuiltSystemCard` and `CartDrawer`, guard empty image URLs with a valid fallback, remove mock lookups from `CartDrawer`, unify guest token format, and invoke `/api/wishlist/merge` on auth. [Prebuilt card](../src/components/products/PrebuiltSystemCard.tsx#L31-L200) · [Cart drawer](../src/components/navigation/CartDrawer.tsx#L24-L464) · [Cart store](../src/lib/store/useCartStore.ts#L193-L195) · [Auth store](../src/lib/store/useAuthStore.ts#L32-L87) · [Guest cookie regex](../src/lib/auth/routeGuard.ts#L104-L106)

### A33. Broken WhatsApp CTAs: placeholder phone `6281234567890` on homepage hero and discarded inquiry message in `WhatsAppInquiryButton`

The homepage custom-PC hero links `"Chat with Technician"` to fake number `https://wa.me/6281234567890`. Meanwhile, `WhatsAppNotificationService.generateProductInquiryUrl()` and `generateBuilderInquiryUrl()` return `/contact?message=...`, which `WhatsAppInquiryButton` opens in a new tab, but `/contact/page.tsx` never reads `searchParams.message`, silently discarding the customer's product/build inquiry.

**Fix and verify:** Derive all customer WhatsApp links from `getStorefrontProfile().whatsapp` (falling back to `/contact` only when unconfigured and simulating in demo mode), and remove `6281234567890` from config and UI. [Homepage CTA](../src/app/page.tsx#L313-L321) · [Homepage defaults](../src/lib/data/homepageConfig.ts#L50-L51) · [WhatsApp helper](../src/lib/notifications/whatsapp.ts#L36-L63) · [Inquiry button](../src/components/whatsapp/WhatsAppInquiryButton.tsx#L24-L38)

### A34. Direct product creation fabricates phantom stock (`10`), 80% `cost_price`, and 24-month warranty; variation starting stock is silently dropped as `0` and collides with parent stock

1. `POST /api/admin/products` defaults omitted `initial_stock` to `10`, `cost_price` to `80%` of retail (hit on every Admin UI creation because no cost input exists), and `warranty_months` to `24`, contradicting the safe defaults already implemented for CSV imports.
2. During creation, `ProductVariationsManager` displays an `"Inventory Stock (Units)"` field defaulting to `10`, but both SQL (`hardware_catalog.sql:97-99`) and demo mode (`catalogWrites.ts:58-59`) ignore it and save `stock_quantity = 0`. If staff also leave parent `initial_stock > 0` while adding variants, creation fails with HTTP 409 (`"Adjust parent stock to zero before adding the first variant."`).

**Fix and verify:** Align `POST /api/admin/products` defaults with CSV import (`stock = 0`, `cost_price = null`, explicit warranty, draft by default until published), add a `Cost Price` input, and either record variant opening stock transactionally or hide starting-stock inputs during variant creation. [Product input](../src/lib/admin/productInput.ts#L159) · [Product POST route](../src/app/api/admin/products/route.ts#L93-L106) · [Product editor](../src/components/admin/AdminProductEditor.tsx#L137-L590) · [Variant SQL](../supabase/migrations/20261120110000_hardware_catalog.sql#L51-L100)

### A35. Catalog CSV export omits variant rows/stock and breaks round-trip import; CSV import has case-sensitive variant SKU collision bypass, brand overwrite, and slug crashes

1. `generateCatalogCsv()` emits only parent rows and blanks stock for variant products (omitting all variant SKUs/stocks/prices), exports `pre-built-systems` rows that `validateBulkCsvRows()` immediately rejects on re-import, and allows 10 MB exports vs the 6 MB import limit.
2. `commit_staff_catalog_import` checks `where v.sku = imported_sku` case-sensitively (CSV uppercases SKUs while Admin permits mixed-case variant SKUs), allowing duplicate parent SKUs to collide with variant SKUs. Blank `brand` cells on CSV updates overwrite existing brands (`AMD`, `ASUS`) with `"Incus"`, and identical product names collide on `products.slug unique not null`, aborting the entire batch.

**Fix and verify:** Add per-variant inventory export (or exclude `pre-built-systems` and clearly label parent-only exports), match variant SKUs with `upper(btrim(v.sku))`, omit blank `brand` from update patches, and deduplicate generated slugs. [CSV engine](../src/lib/csv/productCsv.ts#L329-L616) · [Export route](../src/app/api/admin/products/bulk/export/route.ts#L59-L68) · [Import SQL](../supabase/migrations/20261204090000_safe_catalog_import_defaults.sql#L88) · [Import prep](../src/lib/admin/catalogImport.ts#L53-L70)

### A36. Custom specifications saved in Admin are silently stripped from the storefront and cannot be deleted

`ProductHardwareSpecs` invites staff to add custom key/value specifications, and `readSpecs()` saves them to `products.specs`. However, `publicCatalogProduct()` filters `specs` against a hardcoded key allowlist, dropping every custom spec before `/api/products` responds. Additionally, neither the UI nor `write_staff_catalog_base` (`before_row->'specs' || p_patch->'specs'`) supports deleting a custom spec key once saved.

**Fix and verify:** Store/expose explicitly customer-facing custom specifications separately from internal keys (`shipping`, `assembled_shipping`, `variations`), and add key deletion support in both `ProductHardwareSpecs` and `write_staff_catalog`. [Specs editor](../src/components/admin/ProductHardwareSpecs.tsx#L115-L163) · [Public catalog filter](../src/lib/api/publicCatalog.ts#L8-L68) · [SQL merge](../supabase/migrations/20261119120000_transactional_staff_audit.sql#L216-L221)

### A37. Admin operational UI and RBAC defects: unpaid orders labeled `"Settled / Paid"`, CRM orders showing `Rp 0`, broken role gates, and overbroad sales-report RBAC

1. `admin/orders/[id]/page.tsx:755-758` unconditionally renders a green `"Settled / Paid"` badge even on `pending_payment`, `cancelled`, or `refunded` orders (risking release of unpaid goods).
2. `FluxCustomerDrawer` and `FluxCrmTab` read `ord.total_amount || ord.totalPrice` instead of `ord.total` (rendering `Rp 0` for every order), match `user_id` instead of `customer_id`, filter only Page 1 of loaded orders, and omit `0 -> 62` conversion on WhatsApp links.
3. `CATALOG_MANAGER` holds `products:write` and `promotions:write` in `rbac.ts`, yet `/admin/page.tsx` gates `<AdminProductCreator>` and Promotions on `isSuperAdmin` (leaving a dead `"Add Product"` button) while exposing `"Customer Directory"` (403). `FluxOrderDrawer:346` ignores its `canDispatch` prop, order views ignore `product_title_snapshot` and camelCase `postalCode`, and `orders/[id]` lets read-only roles edit Warehouse Notes.
4. `GET /api/admin/orders/sales-report` falls through to `orders:read` (`routeGuard.ts:45`), exposing store COGS, revenue, and profit margins to `SUPPORT_AGENT` and `FULFILLMENT_OPERATOR`.

**Fix and verify:** Derive payment badges from `paid_at`/`status`, use canonical `order.total`/`customer_id`/`product_title_snapshot`/`postalCode`, align every admin UI control with `ROLE_PERMISSIONS`, and restrict `/api/admin/orders/sales-report` to authorized finance/admin roles. [Order detail](../src/app/admin/orders/%5Bid%5D/page.tsx#L755-L902) · [CRM drawer](../src/components/admin/FluxCustomerDrawer.tsx#L36-L199) · [Admin shell](../src/app/admin/page.tsx#L109-L1582) · [Order drawer](../src/components/admin/FluxOrderDrawer.tsx#L225-L358) · [Route guard](../src/lib/auth/routeGuard.ts#L45)

### A38. `free_shipping` promos accepted on Click & Collect (burning voucher caps for Rp 0), and `/api/shipping/estimate` breaks on missing dimensions and omits insurance

1. On `click_and_collect` orders (`deliveryFee = 0`), `pricePromotion()` accepts `free_shipping` codes for Rp 0 discount, and `commit_checkout` increments `usage_count` and consumes the customer's `promotion_claims` cap.
2. When `items` omits `dimensionsCm`, `/api/shipping/estimate` sends a fallback item without `dimensionsCm`, which `biteship.getRates:306` rejects with HTTP 409 in connected mode. Even when valid, `getAggregatedShippingRates` omits `insuranceValue`, quoting uninsured prices that diverge from checkout.

**Fix and verify:** Reject `free_shipping` promos when `deliveryFee <= 0` in `pricePromotion()`. Supply validated parcel dimensions and `insuranceValue` in `/api/shipping/estimate` and `registry.ts`. [Promotion pricing](../src/lib/checkout/pricing.ts#L15-L61) · [Estimate route](../src/app/api/shipping/estimate/route.ts#L32-L57) · [Rate aggregator](../src/lib/shipping/registry.ts#L26-L31)

### A39. Instant couriers (Gojek/Grab) unconditionally disabled in production while advertised; legacy `Tethera` branding, `localhost:3000` links, and unescaped HTML in emails and tracking

1. In non-demo mode, `biteship.getRates()` omits origin coordinates and marks all `gojek`/`grab` rates unavailable, while `dispatch.ts` and `parcels.ts` reject them unconditionally, yet storefront delivery widgets still advertise instant delivery.
2. Customer-facing legacy branding and unsafe HTML remain: `worker.ts:30` sends subject `"Invoice #... - Tethera"`; `notifications/email.ts` contains `Tethera`, `http://localhost:3000` CTA links, fake phone `+62 812-3456-7890`, hardcoded hours, and raw unescaped HTML interpolation of `customerName`/`address`/`messageBody`; `api/orders/track/route.ts:32-35` hardcodes `"Tethera Flagship Experience Store"`, `Mon-Sat 09:00 - 18:00`, and `+62 21 555 0199`; `orders/track/page.tsx:227` prompts for `TET-...` instead of `INC...`.

**Fix and verify:** Either wire verified origin coordinates and instant-courier booking or remove Gojek/Grab from live UI copy. Replace all legacy Tethera strings/URLs/phones with `getStorefrontProfile()` and configured `APP_ORIGIN`, and HTML-escape every dynamic value in `email.ts`. [Instant courier gate](../src/lib/shipping/biteship.ts#L347-L374) · [Invoice subject](../src/lib/jobs/worker.ts#L30) · [Email templates](../src/lib/notifications/email.ts#L46-L282) · [Track API](../src/app/api/orders/track/route.ts#L32-L35)

---

## Medium & Low Severity Engineering Backlog

### A40. Storefront CSRF/origin gaps and client-trusted `/api/promotions/validate`
- `checkOrigin(req, "storefront")` (`session.ts:119`) allows missing `Origin` and `Sec-Fetch-Site: same-site`, falls back to `req.nextUrl.origin` when `APP_URL` is unset, and splits origin config across `APP_URL` (`session.ts`) vs `APP_ORIGIN` (`payment/gateway.ts`).
- `POST /api/builder/builds` omits `checkOrigin(request)`.
- `POST /api/promotions/validate` has no `checkOrigin`, trusts client-supplied subtotals/items, ignores `max_uses_per_user`, and enables unauthenticated promo enumeration (uncalled by storefront; retire or harden). [Origin check](../src/lib/auth/session.ts#L91-L122) · [Builds POST](../src/app/api/builder/builds/route.ts#L7) · [Promo validate](../src/app/api/promotions/validate/route.ts#L14-L69)

### A41. HSTS omitted behind TLS-terminating proxies and `/api/health` coupled to visitor DB rate limits
- `applySecurityHeaders()` only sets `Strict-Transport-Security` when `req.nextUrl.protocol === "https:"` (which is `http:` behind Nginx/Cloudflare/ALB TLS termination) and omits `includeSubDomains`.
- `/api/health` is routed through the shared visitor `read` DB rate-limit bucket, so traffic spikes (especially with `ABUSE_TRUSTED_IP_HEADER` blank) can cause load balancer health checks to fail with HTTP 429. [Security headers](../src/lib/operations/securityHeaders.ts#L15-L17) · [Middleware](../src/middleware.ts#L9-L12) · [Health route](../src/app/api/health/route.ts#L5-L12)

### A42. Checkout UX defects: untypeable spaces in Pickup Name, premature promo failure, dead checkbox, and stranded guest payment return
- Click & Collect Pickup Name (`checkout/page.tsx:884`) uses `value={`${firstName} ${lastName}`.trim()}`, stripping trailing spaces on every keystroke so multi-word names cannot be typed.
- Applying a promo code before filling full address/rates calls `/api/checkout/quote` and fails 400; switching couriers with `free_shipping` caps the displayed discount at the previous courier fee; `saveInfoForNextTime` (line 121) is never read or saved.
- On `/checkout/payment`, `/api/checkout/midtrans/status` omits `orderNumber` on `settled` responses, leaving guest buyers with no order number, no invoice link, and a `/transactions` link that requires sign-in. [Checkout form](../src/app/checkout/page.tsx#L281-L389) · [Pickup input](../src/app/checkout/page.tsx#L884) · [Payment status page](../src/app/checkout/payment/page.tsx#L50-L94)

### A43. Assembled Custom PC builds omit external peripherals from shipping weight and dimensions
For `srv-standard` / `srv-express` builds, `checkout/catalog.ts:215-222` bundles all slot values into one assembled tower parcel using only the case's `assembled_shipping` dimensions, omitting external peripheral boxes (`keyboard`, `mouse`, `headphones`, `mousepad`, `other_peripherals`) from Biteship weight and volume. [Parcel builder](../src/lib/checkout/catalog.ts#L215-L222)

### A44. Guest tracking and `/transactions` item-name, status-stepper, and error-handling bugs
- `api/orders/track/route.ts:65-70` reads `it.product?.name` instead of `it.product_title_snapshot || it.products?.name`, losing item names/SKUs; `orders/track/page.tsx:83-109` omits `delivery_arrived`, `cancelled`, `refunded`, `partially_refunded`, and `courier_failed` (defaulting them to `"Payment Confirmed"`) and renders a permanently `"PENDING"` pickup PIN box.
- `/transactions` hardcodes a green `"Settlement Verified"` badge on every status (including `pending_payment` and `refunded`), stores API failures in `errorNotice` without ever rendering it, and uses a 32px copy button (below the 44px minimum tap target). [Track route](../src/app/api/orders/track/route.ts#L64-L75) · [Track page](../src/app/orders/track/page.tsx#L83-L109) · [Transactions page](../src/app/transactions/page.tsx#L177-L464)

### A45. Admin Analytics, Overview, and Purchasing accuracy gaps
- Sales Analytics filters, sorts, and exports only Page 1 (20 items) of products (`admin/page.tsx:405-409`) and uses UTC date in the export filename instead of WIB.
- Overview tab flags any product with a retired (`isActive: false`, `stockCount: 0`) variant as Low Stock (`FluxOverviewTab.tsx:195`) and displays Page 1 row counts (`products.length`, `orders.length`) instead of `meta.total`.
- Supplier Purchasing blocks PO lines for `is_active = false` draft/restocking SKUs (`supplier_purchases.sql:203`) and `PurchaseCosts.tsx:40` calculates margin on tax-inclusive selling price instead of ex-tax net price. [Analytics tab](../src/components/admin/FluxAnalyticsTab.tsx#L67-L105) · [Overview tab](../src/components/admin/FluxOverviewTab.tsx#L187-L383) · [Purchasing SQL](../supabase/migrations/20261121090000_supplier_purchases.sql#L200-L208) · [Purchase costs](../src/components/admin/PurchaseCosts.tsx#L35-L41)

### A46. Admin Promotions, Categories, Banners, and Revert edge cases
- Promotions allow `discount_value = 0`, `max_global_uses = 0`, `max_uses_per_user = 0`, and unvalidated `buy_x_get_y` SKUs, and lack an Edit modal despite `PUT /api/admin/promotions` existing.
- `POST /api/admin/products/categories` records no `CATEGORY_CREATED` audit log (unlike `DELETE`); `BannerDestinationPicker` omits custom categories; `RevertOrderButton` displays on non-revertible states and revert SQL omits `ip_address`/`user_agent` from `admin_audit_logs`. [Promo validator](../src/lib/admin/promotionInput.ts#L23-L116) · [Categories API](../src/app/api/admin/products/categories/route.ts#L16-L42) · [Banner picker](../src/app/admin/banners/%5Bid%5D/BannerDestinationPicker.tsx#L12-L16) · [Revert SQL](../supabase/migrations/20261123090000_revert_order_advance.sql#L38-L55)

### A47. Missing production SEO files, soft-404 responses, and global `no-store` middleware header
The app lacks `src/app/robots.ts`, `src/app/sitemap.ts`, `src/app/not-found.tsx`, and `src/app/error.tsx`; `layout.tsx` omits `metadataBase`/OpenGraph metadata; missing `/products/[id]` and `/components/[category]` pages return HTTP 200 soft-404s with generic titles; and `middleware.ts:13` applies `Cache-Control: private, no-store` to every page route including public catalog pages. [Root layout](../src/app/layout.tsx#L27-L31) · [Middleware](../src/middleware.ts#L13)

### A48. Dead storefront controls, catalog sorting/navigation gaps, and misleading review/delivery widgets
- `PersistentHeader.tsx:361-368` renders an unwired Notifications Bell button; `/prebuilts` and `/prebuilts/workstations` have a no-op `"Built to order"` filter and dead `"More filters"` button; `/components` `"Newest First"` sorts by UUID string instead of `created_at`; `/components/software` returns Category Not Found.
- `ProductReviewsSection` lets guests type and submit a review before hitting 401; `ProductDeliverySimulation` hardcodes Click & Collect availability even when `profile.openingHours` is `null`. [Header](../src/components/navigation/PersistentHeader.tsx#L360-L368) · [Prebuilts](../src/app/prebuilts/page.tsx#L91-L95) · [Components sort](../src/app/components/page.tsx#L309-L311) · [Reviews modal](../src/components/products/ProductReviewsSection.tsx#L86-L146)

### A49. Minor API, cookie, and error-contract hardening
- `GET /api/internal/operations` accepts raw `Authorization: <secret>` without requiring `Bearer `.
- `POST /api/orders/rma` persists unvalidated `photos` array strings; `/api/cart` and `/api/wishlist` echo `HttpOnly` cookie tokens in JSON bodies; `/api/auth/register` and `/api/auth/reset-password` omit `Cache-Control: no-store`.
- Live Midtrans settlements hardcode `orders.payment_method = 'Midtrans'` instead of preserving `payment_type`; `/api/webhooks/midtrans` returns 503 instead of 400 on malformed JSON.
- Incomplete-registration sessions (OTP verified, no profile yet) trigger HTTP 409 on public `GET /api/products/[id]/reviews` and break guest fallback in `assertOrderOwner`. [Internal ops auth](../src/app/api/internal/operations/route.ts#L7-L8) · [RMA route](../src/app/api/orders/rma/route.ts#L80-L86) · [Auth handlers](../src/lib/auth/handlers.ts#L46-L50) · [Midtrans webhook](../src/app/api/webhooks/midtrans/route.ts#L15-L37) · [Route guard](../src/lib/auth/routeGuard.ts#L20-L24)

### A50. Privacy erasure requests lack a server-side execution RPC
`review_privacy_request` only records ticket status and evidence notes; there is no audited `SECURITY DEFINER` RPC to scrub non-retained customer PII (`customer_profiles`, `custom_builds`, `customer_wishlist`, `stock_notifications`, `carts`) and revoke `auth_sessions` while preserving legally required order/tax records when an erasure request is approved. [Privacy SQL](../supabase/migrations/20261109090000_operational_controls.sql#L73-L84) · [Privacy service](../src/lib/operations/privacy.ts#L32-L41)

### A51. Cleanup, seed script safety, and UI polish
- `scripts/seed-supabase.ts` writes Tethera fixture records (`flagship@tethera.com`, fake phones, fabricated 80% cost and 10 stock) into whatever Supabase URL is in `.env.local` with no production environment guard.
- Dormant `CrmDatabase` (`crmService.ts:25-39`) seeds fake campaign data outside demo mode; unused `ComponentSelectModal.tsx` and legacy `public/tethera*.png` remain in the repo.
- `PredictiveSearchDropdown.tsx:90` hijacks `/` inside `<textarea>` inputs; `StorefrontFooter.tsx:17` links publicly to `/admin`; corrupted `?` glyphs appear in place of ellipses/dashes across admin and `FloatingWhatsAppWidget.tsx:14`; `CartDrawer` misses spaces (`"SaveRp"`, `"Variation:"`) and displays distinct line count instead of total unit quantity. [Seed script](../scripts/seed-supabase.ts#L29-L140) · [CRM service](../src/lib/crm/crmService.ts#L21-L43) · [Search shortcut](../src/components/navigation/PredictiveSearchDropdown.tsx#L90) · [Footer](../src/components/navigation/StorefrontFooter.tsx#L17)

---

## Verified Strong Controls

Direct inspection confirmed the following controls are solid and should be preserved during remediation:
- **Fail-closed demo isolation:** `isDemoMode()`, `instrumentation.ts`, `abuse.ts`, and `db/client.ts` strictly forbid demo mode and in-memory fallbacks in production or connected runs.
- **Database least-privilege and RLS:** Application tables enable RLS, revoke `CREATE` on `public`, set `search_path = ''` on `SECURITY DEFINER` functions, protect append-only audit/ledger tables from `service_role` `UPDATE`/`DELETE`, and expose `application_security_audit()` / `application_schema_health()`.
- **Media upload hardening:** `media/images.ts` and `media/storage.ts` enforce byte/pixel/dimension/concurrency limits, reject SVG/APNG, re-encode via `sharp` stripping metadata, store privately with SHA-256 verification, serve `/api/uploads/[file]` with `sandbox` CSP and `nosniff`, and retire `/uploads/:path*`.
- **Signature and session verification:** Midtrans and Biteship webhooks use `timingSafeEqual` and reconcile against provider APIs; live admin auth validates provider sessions, revocation records, and active `admin_users` roles per request; shared tracking tokens cannot access invoices, payments, or RMAs.

---

## Business Decisions, Intentional Design Notes & Hosted Pre-Launch Rehearsal

- **Prebuilt inventory model:** Unmodified prebuilts reserve a finished-system SKU, while customized builds reserve individual component SKUs. Confirm whether finished systems are pre-allocated separately from loose stock or require BOM/stock-transfer rules to prevent double-selling. [Checkout normalization](../src/lib/checkout/catalog.ts#L69)
- **Staff visibility of pickup PIN:** `GET /api/admin/orders/[id]` and `admin/orders/[id]/page.tsx:856-861` currently display the paid 4-digit pickup code directly above the verification input for `SUPER_ADMIN` and `FULFILLMENT_OPERATOR` (explicitly asserted in `tests/order-serial-tracking.test.ts:80-90`). Confirm whether staff should verify the customer's code blindly (hiding the PIN from staff screens) to ensure true proof of possession at counter handoff.
- **Supplier receiving vs live stock:** `apply_supplier_purchase` (`action = 'receive'`) intentionally records landed costs without adding sellable stock (`tests/purchasing.test.ts:11,64`). Confirm operational SOP for manual stock adjustments (or opt-in atomic restocking) after supplier deliveries.
- **Hosted environment verification:** Before enabling live traffic, verify `STOREFRONT_BUSINESS_JSON` (`status: "published"` + `openingHours`), `APP_URL` and `APP_ORIGIN`, `BITESHIP_ORIGIN_*`, `TAX_POLICY_CONFIRMED`, `ABUSE_HMAC_SECRET`, `ABUSE_TRUSTED_IP_HEADER` (with direct origin access blocked), `BACKGROUND_JOB_SECRET` + 1-minute scheduler for `npm run jobs:run`, `OPERATIONS_MONITOR_SECRET`, `RESEND_API_KEY` / `EMAIL_FROM`, and approved `WHATSAPP_*` templates.
- **Hosted staging rehearsal:** Keep the dummy environment for local simulations. On a separate hosted staging deployment with provider test credentials, verify end-to-end delivery and Click & Collect flows: Biteship empty-body webhook registration, insured courier booking, Midtrans `deny -> retry -> settle`, abandoned Snap expiry, post-capture reversal hold, partial refund + remaining-item fulfillment, background worker recovery and alerting, and database/media backup restoration. Record the exact Git commit and migration set that passed before promoting to production.

---

## Independent Verification Performed (10 December 2026)

- **TypeScript (`npm run typecheck`):** Passed (exit 0).
- **Production dependency audit (`npm audit --omit=dev`):** Passed (0 known vulnerabilities).
- **Unit, API, migration, and security test suite (`npm test` / Vitest 4.1.12):** Passed (72/72 test files, 835/835 tests passed in 41.52s).
- **Isolated production compilation (`NEXT_DIST_DIR=.next-audit npm run build`, Next.js 15.5.29):** Passed (exit 0, 53/53 routes compiled; temporary build output removed and `tsconfig.json` / `next-env.d.ts` restored).
- **Scope not yet executed against live infrastructure:** Connected Supabase staging/production execution, live Midtrans/Biteship/Resend/Meta WhatsApp sandbox calls, and full Playwright browser E2E runs (`npm run validate -- --stage browser`) remain to be executed after blocker fixes.
