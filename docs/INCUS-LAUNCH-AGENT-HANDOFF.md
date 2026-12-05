# INCUS Computers launch audit and agent handoff

**Hold real orders.** The 5 December 2026 review identified eight launch blockers and eleven additional findings. The reviewed application, migrations and tests are committed on `main` at `8cf5b1936d37e88cefe4200ea588f20d1026cd72`. Use that commit as the baseline for L1–L19. Repository links below are relative to this file in `docs/`.

## Assignment

Start with **L1, reversed payments**. Verify the behaviour against the current checkout, payment and fulfilment code. Use a disposable database with the project migrations. Settle an order, apply a verified reversal, and check that staff can see the issue and that both the pickup and dispatch paths enforce the hold. Include an order that was already handed over and duplicate provider notifications.

Work through L2 and L3 next because both affect when reserved stock can safely be released. Continue with L4 through L8 before enabling real orders. For each finding, record the change, regression test, result, any migration to apply, and any remaining hosted check. If the current branch already handles a finding, record the evidence and move on. Keep the dummy environment available for full transaction simulations. Preserve manual restocking after a return and the warranty term recorded at purchase.

## Fix before accepting real orders

### L1. A reversed payment can still release hardware

A verified denial after settlement leaves the payment settled and the order eligible for dispatch. Chargeback statuses also fall outside the application's accepted status list.

**Reproduced in disposable PostgreSQL.** After applying reversal evidence, the order retained its paid timestamp and `ready_for_dispatch`. Put verified reversals and disputes on a visible financial hold, including at pickup and courier handoff. Escalate an order already handed over. Test duplicate and delayed events. [Payment transition](../supabase/migrations/20261106210000_midtrans_attempts.sql#L75) · [Accepted statuses](../src/lib/payment/gateway.ts#L52) · [Midtrans status cycle](https://docs.midtrans.com/docs/transaction-status-cycle)

### L2. A successful retry can follow a cancelled shop order

Snap permits another payment method after a decline on the same order. The application can cancel the order and release stock on the first denial and binds the attempt to one provider transaction ID.

**Source and provider contract.** Track each transaction under the Snap order. In the sandbox, decline the first method and settle the second. Verify one paid order, one stock movement and one receipt, including out-of-order notifications. [Evidence validation](../src/lib/payment/gateway.ts#L52) · [Inventory cancellation](../supabase/migrations/20261106210000_midtrans_attempts.sql#L77) · [Midtrans multiple payment attempts](https://docs.midtrans.com/docs/snap-advanced-feature)

### L3. Customers can still have a payment window after their stock hold expires

Stock is held from order creation. The Snap request supplies a relative duration without a start time. For asynchronous channels the provider can start its clock when the customer chooses the method. A status lookup with no provider record also leaves a saved redirect eligible for reuse.

**Source and provider contract.** Set a shared deadline for the payment page, payment method and stock hold. Test delaying method selection, abandoning an unopened payment, and a late settlement after someone else buys the last unit. Surface any received money that cannot be fulfilled. [Reservation](../supabase/migrations/20261106150000_trusted_checkout.sql#L110) · [Snap request](../src/lib/payment/gateway.ts#L40) · [Retry](../src/lib/payment/attempts.ts#L14) · [Midtrans expiry rules](https://docs.midtrans.com/docs/snap-advanced-feature)

### L4. Paying for Click & Collect can tell the customer to visit before staff have sourced the goods

Settlement sets an ordinary pickup order directly to Ready for Pickup. The database then queues the readiness messages. The admin confirmation protects the staff button only.

**Confirmed by the SQL path and its existing regression test.** After payment, an ordinary stock item or an unmodified prebuilt must wait for staff preparation. Confirm no pickup notice is queued until staff explicitly mark the order ready. [Settlement](../supabase/migrations/20261106180000_inventory_transitions.sql#L46) · [Notice trigger](../supabase/migrations/20261205090000_pickup_ready_notification_events.sql) · [Existing test](../tests/checkout-transactions.test.ts#L265)

### L5. The connected storefront can sell the appearance of stock that the shop does not carry

The homepage component list is populated from fixtures. Featured prebuilts can fall back to fixtures during an outage. Product detail can revive a matching fixture after a failed lookup. Checkout can consequently reject a product the customer just selected.

**Browser reproduction:** a product API response of 404 for `cpu-1` still displayed the Ryzen 7 7800X3D. Use fixtures only in the explicit dummy environment. Check an inactive SKU, an empty catalogue and a network failure on the homepage and detail page. [Homepage](../src/app/page.tsx#L204) · [Featured systems](../src/app/page.tsx#L250) · [Product lookup](../src/app/products/%5Bid%5D/page.tsx#L53)

### L6. An ordinary accessory can enter the cart as a prebuilt PC and lose its variation

The product page uses the absence of a builder slot to choose the PC purchase path. The server then reads only the parent product ID.

**Browser reproduction:** selecting a cable variant produced a prebuilt cart entry with no variant. Identify prebuilts positively. Buy a cable in a custom category and check the same variant SKU, price and stock movement in cart, invoice and inventory. [Product purchase action](../src/app/products/%5Bid%5D/page.tsx#L337) · [Checkout normalization](../src/lib/checkout/catalog.ts#L69)

### L7. Customers can be promised a warranty the store will refuse

The product details show a fixed 24-month term while checkout records the actual product term. Generated hardware copy also makes category-wide promises about warranty or provenance.

**Browser reproduction:** a one-month SKU displayed 24 months. Use the approved product term everywhere and keep the purchase-time snapshot. Check zero, one and 24 months through listing, checkout, invoice and claim eligibility. [Warranty text](../src/app/products/%5Bid%5D/page.tsx#L1023) · [Purchase snapshot](../src/lib/checkout/catalog.ts#L165) · [Generated copy](../src/lib/data/mockHardware.ts#L2019)

### L8. Couriers receive a legacy dispatch identity and phone number

Checkout saves a hard-coded Tethera warehouse contact on the order. Dispatch sends that contact to Biteship. Customer-facing pickup tracking has yet another phone number and hard-coded hours. Invoice email subjects still name Tethera.

**Traced from quote to booking request.** Configure the dispatch contact and customer-facing store details, then check a sandbox booking, tracking view and delivered email against the approved INCUS details. [Warehouse contact](../src/lib/shipping/biteship.ts#L26) · [Order snapshot](../src/lib/checkout/handler.ts#L44) · [Booking](../src/lib/shipping/dispatch.ts#L48) · [Pickup tracking](../src/app/api/orders/track/route.ts#L29) · [Invoice email](../src/lib/jobs/worker.ts#L30)


## Operational, customer account and privacy findings

### L9. A partial refund can strand the remaining paid goods

Completing the refund replaces the physical fulfilment status with `partially_refunded`. The normal warehouse workflow has no next step from there.

Keep financial and fulfilment progress separately. Refund one line before dispatch, then fulfil the other through the normal staff page. Preserve the store's manual restocking policy. [Refund completion](../supabase/migrations/20261107010000_refund_recovery.sql#L129) · [Staff transitions](../supabase/migrations/20261119100000_staff_order_transitions.sql#L79)

### L10. Parts Only can enter assembly and bench testing

The packaging logic correctly ships parts individually. The payment workflow sees the builder flag on every part and starts assembly anyway.

Save the selected assembly service even at zero fee. Check the warehouse states for Parts Only, Standard and Express, including a mixed basket. [Checkout lines and service](../src/lib/checkout/catalog.ts#L165) · [Settlement](../supabase/migrations/20261106180000_inventory_transitions.sql#L46) · [Bench testing](../supabase/migrations/20261119100000_staff_order_transitions.sql#L89)

### L11. A phone-registered customer can miss their invoice and pickup email

Registration can save a synthetic email address. Authenticated checkout overwrites the email supplied at checkout with that profile address. The sending worker rejects it.

Give customers a way to verify a deliverable notification address. Keep account ownership tied to verified credentials. Test phone signup, purchase, receipt and pickup email together. [Session](../src/lib/auth/session.ts#L74) · [Registration](../src/lib/auth/customer.ts#L94) · [Checkout](../src/lib/auth/routeGuard.ts#L151) · [Worker](../src/lib/jobs/worker.ts#L45)

### L12. Pickup WhatsApp messages can be silently skipped from the customer's perspective

Registration defaults WhatsApp consent off and the worker cancels the job for a missing or opted-out profile. The customer screens provide no matching opt-in for this notification, including guest checkout.

Offer explicit transactional WhatsApp consent and show staff which channel was actually delivered. Test an opted-in customer, opted-out customer and guest. [Profile setup](../src/lib/auth/customer.ts#L74) · [Delivery decision](../src/lib/jobs/worker.ts#L54)

### L13. The PC builder accepts a technician-assembled PC with no graphics output

A GPU is optional for every CPU. Checkout never establishes that a GPU-less CPU and motherboard combination can drive a display.

Record integrated graphics capability and require a usable output for builds sold as assembled and tested. Explicitly support a customer's own GPU if the shop offers that service. [Required slots](../src/lib/builder/buildRequirements.ts#L3) · [Checkout checks](../src/lib/checkout/catalog.ts#L195)

### L14. Guest tracking links have a renewable privacy window

Viewing an order with a valid shared link returns a freshly signed link with a new 30-day lifetime.

Keep the original expiry when displaying the order. Allow fresh links through an authenticated or verified customer request. Test expiry with a simulated clock. [Tracking response](../src/app/api/orders/track/route.ts#L20) · [Token lifetime](../src/lib/utils/orderTracking.ts#L11)

### L15. The direct product-creation path can invent stock, cost and warranty

An active non-variant SKU with omitted opening stock defaults to ten through the API. The creation handler also supplies 80% of retail as cost and 24 months of warranty when absent. The usual editor submits a stock value, so the ten-unit issue depends on the creation path.

Apply the same commercial defaults agreed for CSV imports to all creation paths. Create an incomplete product through each entry point and verify the listing, actual stock, unknown cost and warranty. [Product input](../src/lib/admin/productInput.ts#L148) · [Creation defaults](../src/app/api/admin/products/route.ts#L96)

### L16. Margin reporting loses known costs and cannot attribute refunds to individual products

Checkout supplies the sale price but omits the item cost used by analytics. Refund entries in the SQL report have no product ID. A product report can therefore miss the effect of its own refund.

Snapshot an approved SKU cost at purchase, distinguish unknown cost, and show the scope of refund allocation. Reconcile a known-cost sale and an item refund against the store and product reports. [Checkout line](../src/lib/checkout/catalog.ts#L165) · [Sales report](../supabase/migrations/20261204110000_staff_sales_report.sql#L21)

### L17. Catalogue export leaves out variant inventory

It emits parent rows and intentionally blanks the stock of products with active variations. Staff cannot reconcile all saleable SKUs from the export.

Provide a per-variant inventory export or label the current download as parent-only. Keep import safety checks. Test a product with two variants and different stocks and prices. [Exporter](../src/lib/csv/productCsv.ts#L349)

### L18. Custom specifications can disappear between admin and storefront

The editor accepts staff-named specifications while the public serializer only passes recognized names.

Store explicitly customer-facing custom specifications separately from internal metadata. Save a cable length and confirm it appears on the public product page. [Editor](../src/components/admin/ProductHardwareSpecs.tsx) · [Public catalogue](../src/lib/api/publicCatalog.ts#L63)

### L19. An accepted product image URL can fail in catalogue tiles

The admin validator accepts general HTTPS links but the optimized image component only permits the configured remote hosts, currently two Unsplash hosts.

Make the editor validate the same hosts as the renderer or ingest approved images through the existing upload flow. Verify an uploaded photo and a permitted supplier image in the grid. [Input](../src/lib/admin/productInput.ts#L37) · [Image configuration](../next.config.mjs#L15) · [Tile](../src/components/products/ProductItemTileImage.tsx#L34)


## Decisions and hosted checks

- **Stock model for prebuilt systems.** An unmodified prebuilt reserves one finished-system SKU. A customized PC consumes the individual parts. The first model works when a finished PC has already been set aside. If the shop sources both from the same loose inventory, use a bill of materials or a stock transfer into finished systems to avoid selling the same hardware twice. [Checkout normalization](../src/lib/checkout/catalog.ts#L69)
- **Delivery and refunds.** The live rate path excludes Grab and Gojek pending verified coordinates. Only advertise launch services you can book. The in-app refund path also rejects bank transfers and restricts some wallets to full refunds. Agree how staff will execute and reconcile a bank-transfer refund before enabling that payment channel. [Instant delivery](../src/lib/shipping/biteship.ts#L374) · [Refund channels](../src/lib/refunds/provider.ts#L40)
- **Store settings.** Publish the approved terms, warranty and insurance wording, pickup hours, dispatch phone and customer contact. The app explicitly blocks connected checkout on draft policies and blocks collection without opening hours. Hosted overrides and merchant settings require verification in the intended deployment. [Checkout policy validation](../src/lib/storefront/profile.ts#L54)
- **Release rehearsal.** Keep the dummy shop for unrestricted simulations. On a separate hosted staging deployment using provider test credentials, reconcile one delivery and one collection from purchase through invoice, stock, notices and handoff. Include a declined payment followed by success, an expired hold, a partial refund and a verified insured booking. Verify scheduled jobs run, failed jobs reach a named staff member, and a database and media backup can be restored. Record which Git revision and migration set passed before promoting them.

## Verification for this review

- TypeScript and the production build passed. The npm audit of production dependencies reported zero known vulnerabilities at the time of the check.
- The isolated unit, API and database suite passed 834 of 835 tests. One purchasing test reached its five-second timeout. Both tests in the purchasing file passed when rerun separately.
- The isolated browser suite reached its eight-minute limit. Of 56 desktop and mobile scenarios, 17 passed, eight failed and 31 did not run. Passing journeys included a variant checkout through dummy payment and invoice, cancellation and retry, staff pickup confirmation, and per-item warranty claims. Failures included builder, purchasing, return handling, catalogue loading and admin screens. Two admin failure snapshots showed that repeated test sign-ins had reached the rate limit. Repeat with isolated test identities and sufficient time before drawing conclusions about each failed screen. Local validation runs write reports under `validation-results/`. Run `npm run validate` in an agent checkout to generate fresh reports.
- Separate local checks reproduced L1 using the project's database migrations and L5, L6 and L7 using controlled browser responses. The remaining findings identify specific application paths, configuration limitations or provider contract mismatches. This review used no live customer data, payment, courier booking or outbound customer communication. The running production revision, hosted permissions and provider configuration remain unverified.
