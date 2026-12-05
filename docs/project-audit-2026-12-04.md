# INCUS Computers project audit

**Launch decision, 5 December 2026. Hold real orders.** The [launch review](#launch-review-of-5-december-2026) found additional payment, fulfilment and catalogue issues after the original twenty items received a disposition. The [agent handoff](INCUS-LAUNCH-AGENT-HANDOFF.md) gives the repair order and acceptance checks.

4 December 2026 · [Reviewed revision b6b3ac4c](https://github.com/incus-computers/tethera/commit/b6b3ac4c5ccf0dffa346eeec322d927d2547266f)

The first repair should be the catalogue import. A successful import can create stock, publish a listing and promise warranty coverage from blank fields. Check existing imported SKUs for those defaults and for Rp 0 selling prices before the next live sale. Then address the gaps affecting paid orders, insurance and customer sign-out. The dashboard figures should be reconciled before using them to make purchasing decisions.

## Remediation progress

The original findings describe revision `b6b3ac4c`. The table records the fixes committed in `8cf5b193` and the database migrations confirmed by the operator.

| Item | Status | Change |
| --- | --- | --- |
| 1 | Implemented · migration confirmed | Incomplete new imports stay unpublished. Blank stock starts at zero and blank warranty creates no coverage. |
| 2 | Implemented · migration confirmed | Active listings and their variants require positive selling prices. Checkout rejects unpriced items. |
| 3 | Implemented · migration confirmed | Blank update fields preserve existing catalogue values. The import preview distinguishes omitted values from explicit changes. |
| 4 | Implemented · migration confirmed | Overview and Sales Analytics use database-wide paid sales and refunds. Missing inputs leave profit unavailable. |
| 5 | Implemented | Parts Only uses the individual product and variant packages. Assembled builds use the assembled package. |
| 6 | Implemented · migration confirmed | Missing or insufficient insurance holds warehouse handoff. Reported pickups under the hold are flagged for review. |
| 7 | Implemented · demo verified | Customer sign-out waits for confirmation and can be retried on failure. Success clears browser-held addresses, checkout drafts and receipts across open tabs. |
| 8 | Implemented · demo verified | Confirmed expiry or cancellation enables a fresh quote and order for the same basket. Unresolved payments keep their existing attempt. |
| 9 | Implemented · migration confirmed | Super Admins alone can export order history. Each CSV batch records the actor, date range, scope and included order IDs. [Export audit migration](../supabase/migrations/20261204130000_staff_order_history_export_audit.sql) |
| 10 | Skipped · pre-launch | The audit used test orders. There are no live historical orders to backfill, and checkout already records the warranty term at purchase. |
| 11 | Implemented · migration confirmed | The warranty page lists purchases by item across orders. Staff can save bench tests and decisions only for the item on the warranty claim. [Item warranty migration](../supabase/migrations/20261204140000_item_warranty_claims.sql) |
| 12 | Accepted · existing workflow | Each receipt line can have one open warranty claim. The customer chooses the affected quantity when submitting a claim for a line with multiple units. |
| 13 | Implemented · migration confirmed | Each pickup-readiness transition has its own notification pair. Workers check that the transition is still current before sending. Staff confirm before marking an order ready. [Pickup notification migration](../supabase/migrations/20261205090000_pickup_ready_notification_events.sql) |
| 14 | Skipped · pre-launch | The store has no historical paid deliveries to recover. Checkout saves the insurance quote for new delivery orders. |
| 15 | Implemented · migration confirmed | Database readiness checks the warranty submission and item-list functions, the claim columns and their permissions. The shared test database applies the full migration directory in filename order. [Warranty readiness migration](../supabase/migrations/20261205100000_warranty_schema_readiness.sql) |
| 16 | Implemented | Orders require a positive merchandise balance after discounts. A Buy X, Get Y code can price the qualifying gift at Rp 0 in the cart and checkout. |
| 17 | Implemented · demo verified | The builder, prebuilt editor and checkout require a separate CPU cooler unless the selected CPU or variation is marked Boxed (cooler included). |
| 18 | Implemented · migration confirmed | The shipping worker skips delivered parcels with verified full-value insurance and retains active shipments and review cases. [Shipping reconciliation migration](../supabase/migrations/20261205110000_shipping_reconciliation_candidates.sql) |
| 19 | Implemented · demo verified · migration confirmed | Pickup guidance follows the order's actual readiness. The database update replaces old seeded banner promises while preserving edited fields. [Pickup banner migration](../supabase/migrations/20261205120000_pickup_banner_copy.sql) |
| 20 | Implemented · demo verified | Catalogue lists and admin selectors show verified products as server pages arrive. Retrying a later page preserves the products already loaded. |

## Findings in priority order

High priority means potential stock or money loss, loss of account privacy, misleading financial information, or a blocked paid checkout journey. Medium priority means a narrower customer, staff or operational failure. The numbered items distinguish verified code behaviour from deployment-dependent exposure.

### 1. A CSV import can publish stock and warranty coverage the store never entered

**High priority.** In a disposable database, adding one new SKU with stock and warranty omitted produced 10 units on hand and a 24-month warranty. The CSV parser also treats an empty status as active. Customers could pay for stock the warehouse never received and see coverage the store never agreed to provide.

**Suggested fix and check.** Create incomplete new SKUs as drafts, with zero available stock and warranty awaiting confirmation. In the import preview, distinguish a blank cell from an explicit zero. Test a new SKU with all three fields blank.

[Import defaults](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261201100000_catalog_import_rollback.sql#L75) · [CSV status](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/csv/productCsv.ts#L590)

### 2. A zero-priced product can be included in a paid order

**High priority.** The catalogue accepts Rp 0 as a selling price. Checkout validates the minimum charge on the basket total, while accepting zero for an individual line. A stocked SSD awaiting pricing can therefore go out free alongside a paid item. Its declared value also contributes zero to shipping insurance.

**Suggested fix and check.** Require a positive sellable price when activating an ordinary SKU or variant and check it at checkout. Give intentional promotional gifts an explicit rule. Test a mixed basket containing one normally priced item and one unpriced item.

[Catalogue constraints](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261119110000_catalog_promotion_validation.sql#L5) · [Line pricing](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/checkout/catalog.ts#L146) · [Basket total](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/checkout/pricing.ts#L40)

### 3. Blank CSV fields can change the terms of an existing listing

**High priority.** The importer sends these fields on every update. A blank cost becomes 80% of retail, a blank sale price becomes null, and blank status becomes active. An otherwise routine import can replace a known acquisition cost, end a sale or republish a draft. The transaction can complete successfully because these are accepted values.

**Suggested fix and check.** Use separate create and update rules. Preserve omitted values on existing SKUs and provide an explicit way to clear a price or change publication status. Test a stock-only change against a discounted, inactive SKU with a known cost.

[Import patch](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/admin/catalogImport.ts#L49) · [CSV price parsing](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/csv/productCsv.ts#L499) · [Database update](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261201100000_catalog_import_rollback.sql#L83)

### 4. The dashboard can report sales and profit that did not occur

**High priority.** Sales Analytics includes every loaded order except cancelled orders, including unpaid and refunded orders. It can assume an 18% profit when cost is missing. The Overview falls back to historical sales when the current week is zero and spreads that amount across seven days, generating order counts as well. Both calculations draw on the loaded order page.

**Suggested fix and check.** Calculate settled sales and refunds by transaction date across the database. Use recorded costs or show profit as unavailable. Test an empty week following a busy week, an unpaid order, a partial refund and a change of admin list page.

[Order page used](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/admin/page.tsx#L125) · [Revenue and margin](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/admin/page.tsx#L414) · [Weekly fallback](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/admin/FluxOverviewTab.tsx#L262) · [Generated daily figures](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/admin/FluxOverviewTab.tsx#L333)

### 5. Parts Only shipping uses an assembled PC package

**High priority.** The self-assembly offer promises individually boxed components. Checkout constructs one parcel using the case’s assembled-PC measurements for every builder delivery. Customers can receive the wrong shipping charge or be unable to check out when individual package measurements are complete but the assembled profile is missing.

**Suggested fix and check.** Build the manifest according to the purchased service. For Parts Only, use the individual product and variant packages. Test the same selection with standard assembly and self-assembly and reconcile each manifest with its insured goods value.

[Self-assembly offer](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/data/mockHardware.ts#L2056) · [Checkout manifest](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/checkout/catalog.ts#L182) · [Package selection](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/shipping/packages.ts#L14)

### 6. A parcel can show as dispatched while insurance is under review

**High priority.** The database marks the shipping operation for review when the carrier’s confirmed insured value is missing or too low. It still derives the order’s dispatch and arrival statuses from parcel progress. The admin instruction to hold the parcel only appears while it is processing. This matters for an expensive PC whose buyer paid for full-value cover.

**Suggested fix and check.** Keep the carrier’s factual tracking events, add a warehouse handoff hold until coverage matches, and escalate any reported pickup while the hold is active. Test missing, partial and subsequently confirmed insurance against pickup and delivery events.

[Carrier evidence and order status](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261107040000_packaged_fulfillment.sql#L115) · [Warehouse message](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/admin/OrderShipmentHistory.tsx#L67)

### 7. Signing out can leave the session or a previous shopper’s address on a shared device

**High priority.** The account page navigates away immediately after calling the asynchronous logout function. A failed logout can leave the session active. Even after successful logout, the device-wide saved delivery location remains available to prefill guest checkout. An unfinished checkout can also leave contact and address details in the tab’s session storage.

**Suggested fix and check.** Wait for confirmed logout and show a retry on failure. Clear account-derived address history, checkout drafts and receipt data on successful sign-out. Test a failed logout and then switch from a signed-in customer to a guest in the same browser.

[Sign-out button](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/account/page.tsx#L458) · [Logout cleanup](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/store/useAuthStore.ts#L39) · [Location storage](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/store/useLocationStore.ts#L52) · [Guest checkout prefill](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/checkout/page.tsx#L211) · [Checkout draft](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/checkout/page.tsx#L457)

### 8. A confirmed expired payment can trap the customer in the same checkout attempt

**High priority.** When a hosted payment is cancelled or expires, the payment page links back to checkout. For an unchanged basket and customer details, checkout can reuse the saved request and original order. The charge endpoint then returns a conflict for the same terminal attempt. The client clears its saved key for a conflict during order creation, but leaves it intact for a conflict during charging.

**Suggested fix and check.** Return a distinct terminal cancellation state and offer a fresh quote, reservation and order after server confirmation. Preserve the existing attempt while payment is pending or its outcome is unknown. Test expiry followed by retry with an unchanged basket.

[Checkout retry handling](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/checkout/page.tsx#L445) · [Charge response handling](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/checkout/page.tsx#L492) · [Terminal payment states](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/payment/attempts.ts#L36) · [Payment status page](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/checkout/payment/page.tsx#L13)

### 9. Staff with ordinary order access can download customer purchase history in bulk

**Medium priority.** The order-history CSV inherits the general order-read permission, which catalog, fulfillment and support staff have. It includes customer names, purchase totals, payment methods and dates. The export handler records no staff audit event for the download. Actual exposure depends on the roles assigned.

**Suggested fix and check.** Give bulk order export its own permission. Log the staff identity, range and scope with each export. Test a role that can open individual orders but has no export approval.

[Route permission](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/auth/routeGuard.ts#L45) · [Staff roles](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/auth/rbac.ts#L67) · [CSV fields](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/orders/historyExport.ts#L8) · [Export handler](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/api/admin/orders/export/route.ts#L12)

### 10. Editing a product can shorten an existing customer’s warranty

**Medium priority.** New purchases snapshot their warranty term. For a legacy order without that snapshot, the claim procedure reads the current product. In a disposable database, a 45-day-old purchase qualified under a 24-month catalogue term and was rejected as expired after the catalogue term changed to one month.

**Suggested fix and check.** Backfill from historical sale evidence where available. Send unresolved historical coverage to staff for adjudication. Verify both shortening and extending a current catalogue warranty leave the recorded eligibility of an older sale intact.

[Claim eligibility](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261203090000_customer_warranty_claims.sql#L74) · [Customer warranty listing](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/orders/warranty.ts#L75)

### 11. A warranty case can use testing evidence from a different part in the order

**Medium priority.** The admin screen offers all order lines when recording a bench test. The database verifies the tested item belongs to the order, and a decision verifies the test belongs to the case. Neither check binds the test to the specific part named in the customer’s warranty claim. A motherboard decision could therefore rely on a test recorded against the SSD.

**Suggested fix and check.** Restrict warranty-case item selection and enforce the same rule when saving the test and decision. Verify a two-item order permits evidence for the claimed part and rejects evidence for the other part. Keep general return cases available for multi-item returns.

[Admin case controls](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/admin/OrderReturnsPanel.tsx#L125) · [Bench test validation](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261120140000_return_bench_tests.sql#L81) · [Decision validation](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261120150000_return_decisions.sql#L99)

### 12. A second faulty unit on the same receipt line can be lost from a warranty case

**Medium priority.** Only one open claim is allowed per order line. In a disposable test, a second submission for two units with updated notes returned the existing one-unit case and kept its original notes. The customer interface also treats an open case as covering the line.

**Suggested fix and check.** Distinguish retries from a request about another unit. Allow the customer to add the second unit to the case, or create a linked case with quantity and serial checks. Confirm the staff view shows both units and their reported faults.

[Unique claim and duplicate handling](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261203090000_customer_warranty_claims.sql#L91) · [Customer claim controls](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/orders/CustomerWarranty.tsx#L95)

### 13. Reverting pickup readiness can suppress the next genuine pickup notification

**Medium priority.** Email and WhatsApp jobs use one permanent key per order and channel. A worker can cancel a pending notice after the order is reverted. When staff later mark the order ready again, the queue returns the existing job, including a cancelled one. The customer can miss the genuine collection notice.

**Suggested fix and check.** Use an identifier for each transition to ready, preserving retry protection within that transition. Test ready → revert → worker runs → ready again, and verify exactly one current notice per eligible channel.

[Pickup trigger](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261122090000_pickup_ready_notifications.sql#L9) · [Job uniqueness](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261107100000_durable_jobs.sql#L27) · [Worker check](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/jobs/worker.ts#L31)

### 14. Some older paid deliveries have no route to an insured booking

**Medium priority.** Live dispatch requires a saved quote containing both the insured value and fee. Checkout writes that snapshot. Older deliveries missing it fail before booking. The shipment-history recovery control checks an existing booking, so it cannot repair an order that never reached booking preparation. The number of affected live orders is unknown.

**Suggested fix and check.** Identify paid, unshipped deliveries missing the snapshot. Provide an audited way to obtain full-value coverage on the original service, with store approval for any extra cost. Verify the paid customer total stays fixed.

[Snapshot creation](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/checkout/handler.ts#L44) · [Dispatch gate](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/shipping/dispatch.ts#L45) · [Existing booking recovery](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/admin/OrderShipmentHistory.tsx#L73)

### 15. A healthy database result can conceal missing warranty support

**Medium priority.** The shared test database returned ready while the claim procedure was absent. The shared bootstrap ends before the warranty migration, and the warranty-specific suite loads it separately. The model/schema test identified the three missing warranty columns. This finding concerns the check itself, including for future deployments.

**Suggested fix and check.** Apply the migration directory in order in the shared test bootstrap. Extend readiness to verify the required claim function, columns and grants. Test one database immediately before the migration and another after it.

[Readiness check](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/db/health.ts#L7) · [Shared bootstrap](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/tests/support/postgres.ts#L72) · [Warranty-specific setup](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/tests/customer-warranty.test.ts#L9) · [Model/schema assertion](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/tests/database-migrations.test.ts#L67)

### 16. Published discount codes can make an otherwise valid pickup impossible to complete

**Medium priority.** The discount editor and promotion engine accept 100% off. If that code or a fixed discount covers the full value of a pickup with no assembly fee, checkout refuses the zero total. Staff can publish an offer that the intended customer cannot redeem.

**Suggested fix and check.** Choose a zero-balance order policy. Either support a fully discounted order with inventory and redemption recorded once, or prevent publication or application of offers that the checkout cannot honor. Test full and partial discounts for pickup.

**Policy confirmed.** At least one item must be paid for. Customers can add both products to the cart and apply the Buy X, Get Y code to price the gift at Rp 0. Cart edits clear the applied preview so the code is checked against the new basket. Orders with fully discounted merchandise are rejected even if shipping or assembly would incur a charge.

[Discount editor](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/admin/CreateDiscountCodeDialog.tsx#L72) · [Promotion calculation](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/checkout/promotionMath.ts#L11) · [Minimum payable total](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/checkout/pricing.ts#L40)

### 17. The builder and checkout disagree about whether a CPU cooler is required

**Medium priority.** The builder and admin prebuilt editor require a cooler. The checkout service validates a cooler when present but omits it from the required list, allowing a different result for the same build if submitted from another client or an older saved configuration.

**Suggested fix and check.** Use one authoritative required-parts rule across the builder, listing editor and checkout. If CPUs with a bundled cooler qualify, represent that in the catalogue. Verify the three entry points agree on the same configurations.

**Policy confirmed.** Set CPU packaging on the CPU listing or set Packaging on each CPU variation. Boxed CPUs with an included cooler can omit the cooler slot. Tray CPUs and CPUs with unspecified packaging require a separate cooler in the build.

[Builder requirements](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/builder/configuration.ts#L8) · [Admin listing validation](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/admin/prebuiltListing.ts#L65) · [Checkout validation](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/checkout/catalog.ts#L165)

### 18. Carrier reconciliation keeps polling completed deliveries

**Medium priority.** The provider update leaves a delivered operation in the booked state. The recurring worker checks one shipping candidate per run, and its query selects booked operations without removing confirmed deliveries. As the archive grows, completed deliveries keep taking turns ahead of active shipments.

**Suggested fix and check.** Remove terminal, fully reconciled deliveries from routine polling while keeping unresolved insurance and exceptions eligible. Test a backlog of delivered orders plus a new shipment and measure time to its first status update.

**Verified locally.** With 500 older delivered parcels in disposable PostgreSQL, the next one-parcel worker sweep contacted only the active shipment and recorded its in-transit status. Missing insurance, conflicting coverage, unknown bookings and carrier exceptions stayed in the queue. The existing carrier callback and staff reconciliation paths still accept evidence for delivered parcels.

[Provider state mapping](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/supabase/migrations/20261106233000_biteship_dispatch.sql#L67) · [Reconciliation selection](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/shipping/dispatch.ts#L133) · [Recurring worker limit](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/jobs/worker.ts#L64)

### 19. The storefront promises one-hour pickup without checking actual readiness

**Medium priority.** Product pages, prebuilt cards and search all construct a service with a 60-minute promise independent of sourcing or order state. The cart displays that promise. The account page also contains a fixed one-hour pickup message. This conflicts with the instruction to wait until parts are sourced and the store confirms pickup.

**Suggested fix and check.** Use one fulfillment promise across these entry points. Only show a timed collection promise for a confirmed, eligible ready-stock service. Test a built-to-order prebuilt through product details, search, cart and the account page.

[Product details](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/products/%5Bid%5D/page.tsx#L350) · [Listing card](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/products/PrebuiltSystemCard.tsx#L58) · [Search](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/navigation/PredictiveSearchDropdown.tsx#L160) · [Cart display](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/navigation/CartDrawer.tsx#L248) · [Account message](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/app/account/page.tsx#L814)

### 20. Large categories wait for every catalogue page before showing their first product

**Medium priority.** The component and prebuilt catalogue hooks fetch 100 products at a time, in sequence, and publish the result only after the final request. If a later page fails, already fetched results are discarded. The all-components page and admin prebuilt selector both use this path.

**Suggested fix and check.** Render the first verified page as soon as it arrives, and use server-side search or pagination for the remainder. Test with a slow final page and a failed later request so the first products remain usable.

[Component catalogue](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/data/useComponentCatalog.ts#L21) · [Prebuilt catalogue](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/lib/data/usePrebuiltCatalog.ts#L16) · [Admin selector](https://github.com/incus-computers/tethera/blob/b6b3ac4c5ccf0dffa346eeec322d927d2547266f/src/components/admin/PrebuiltComponentsEditor.tsx#L21)

## Verification and remaining uncertainty

The post-remediation run passed 835 tests across 72 files, plus TypeScript and desktop and mobile checks for pickup readiness and catalogue loading. The operator confirmed item 9's export audit migration in Supabase. All 20 findings now have a recorded disposition, including the pre-launch skips for items 10 and 14.

- The review covered customer and admin flows, catalogue and stock imports, the PC builder, pricing and promotions, checkout and payment recovery, fulfillment, insurance, pickup jobs, returns and warranty, reporting, role permissions, browser data, database readiness and release tests. Findings are tied to the pushed revision. The unpublished customer account designs were excluded.
- The full local Vitest run had **785 passing and 5 failing tests across 70 files**. One failure detected the three missing warranty columns in the shared bootstrap. One fulfillment-role test expected a successful dispatch and received a conflict. Two prebuilt catalogue assertions and one workstation catalogue assertion expected product content during static rendering and received the loading screen. Those three failures do not establish that hydrated customer pages are empty. Update the fixtures and exercise the client-loaded state, then rerun the complete suite. [Dispatch test](https://github.com/incus-computers/tethera/blob/b6b3ac4c/tests/phase3-rbac-and-audit-logs.test.ts#L99) · [Prebuilt tests](https://github.com/incus-computers/tethera/blob/b6b3ac4c/tests/prebuilts-page.test.tsx) · [Workstation tests](https://github.com/incus-computers/tethera/blob/b6b3ac4c/tests/workstations-page.test.tsx)
- TypeScript passed. The npm production dependency audit reported zero known advisories for the audited dependency tree. Neither result establishes the correctness of business or authorization rules.
- Separate checks in disposable PostgreSQL confirmed the stock and warranty defaults, the multi-unit claim behaviour, the change in historical eligibility after a product edit, and the readiness false positive. Other findings were traced through application and database code.
- Hosted deployment settings, production records, browser end-to-end journeys, and actual Midtrans, Biteship, email and WhatsApp delivery were outside this verification. The review does not establish how many live orders or customers have been affected. Application code and production data were left untouched during the review.

## Launch review of 5 December 2026

This review covers the application, SQL migrations and tests committed in `8cf5b1936d37e88cefe4200ea588f20d1026cd72`. The earlier table describes the individual repairs. The findings below trace what happens when those features interact. A successful Supabase readiness result establishes that the checked database objects are present. Several of the incorrect outcomes below occur on a database with all the migrations applied.

### Fix before accepting real orders

| ID | What can go wrong | Evidence and acceptance check |
| --- | --- | --- |
| L1 | **A reversed payment can still release hardware.** A verified denial after settlement leaves the payment settled and the order eligible for dispatch. Chargeback statuses also fall outside the application's accepted status list. | **Reproduced in disposable PostgreSQL.** After applying reversal evidence, the order retained its paid timestamp and `ready_for_dispatch`. Put verified reversals and disputes on a visible financial hold, including at pickup and courier handoff. Escalate an order already handed over. Test duplicate and delayed events. [Payment transition](../supabase/migrations/20261106210000_midtrans_attempts.sql#L75) · [Accepted statuses](../src/lib/payment/gateway.ts#L52) · [Midtrans status cycle](https://docs.midtrans.com/docs/transaction-status-cycle) |
| L2 | **A successful retry can follow a cancelled shop order.** Snap permits another payment method after a decline on the same order. The application can cancel the order and release stock on the first denial and binds the attempt to one provider transaction ID. | **Source and provider contract.** Track each transaction under the Snap order. In the sandbox, decline the first method and settle the second. Verify one paid order, one stock movement and one receipt, including out-of-order notifications. [Evidence validation](../src/lib/payment/gateway.ts#L52) · [Inventory cancellation](../supabase/migrations/20261106210000_midtrans_attempts.sql#L77) · [Midtrans multiple payment attempts](https://docs.midtrans.com/docs/snap-advanced-feature) |
| L3 | **Customers can still have a payment window after their stock hold expires.** Stock is held from order creation. The Snap request supplies a relative duration without a start time. For asynchronous channels the provider can start its clock when the customer chooses the method. A status lookup with no provider record also leaves a saved redirect eligible for reuse. | **Source and provider contract.** Set a shared deadline for the payment page, payment method and stock hold. Test delaying method selection, abandoning an unopened payment, and a late settlement after someone else buys the last unit. Surface any received money that cannot be fulfilled. [Reservation](../supabase/migrations/20261106150000_trusted_checkout.sql#L110) · [Snap request](../src/lib/payment/gateway.ts#L40) · [Retry](../src/lib/payment/attempts.ts#L14) · [Midtrans expiry rules](https://docs.midtrans.com/docs/snap-advanced-feature) |
| L4 | **Paying for Click & Collect can tell the customer to visit before staff have sourced the goods.** Settlement sets an ordinary pickup order directly to Ready for Pickup. The database then queues the readiness messages. The admin confirmation protects the staff button only. | **Confirmed by the SQL path and its existing regression test.** After payment, an ordinary stock item or an unmodified prebuilt must wait for staff preparation. Confirm no pickup notice is queued until staff explicitly mark the order ready. [Settlement](../supabase/migrations/20261106180000_inventory_transitions.sql#L46) · [Notice trigger](../supabase/migrations/20261205090000_pickup_ready_notification_events.sql) · [Existing test](../tests/checkout-transactions.test.ts#L265) |
| L5 | **The connected storefront can sell the appearance of stock that the shop does not carry.** The homepage component list is populated from fixtures. Featured prebuilts can fall back to fixtures during an outage. Product detail can revive a matching fixture after a failed lookup. Checkout can consequently reject a product the customer just selected. | **Browser reproduction:** a product API response of 404 for `cpu-1` still displayed the Ryzen 7 7800X3D. Use fixtures only in the explicit dummy environment. Check an inactive SKU, an empty catalogue and a network failure on the homepage and detail page. [Homepage](../src/app/page.tsx#L204) · [Featured systems](../src/app/page.tsx#L250) · [Product lookup](../src/app/products/%5Bid%5D/page.tsx#L53) |
| L6 | **An ordinary accessory can enter the cart as a prebuilt PC and lose its variation.** The product page uses the absence of a builder slot to choose the PC purchase path. The server then reads only the parent product ID. | **Browser reproduction:** selecting a cable variant produced a prebuilt cart entry with no variant. Identify prebuilts positively. Buy a cable in a custom category and check the same variant SKU, price and stock movement in cart, invoice and inventory. [Product purchase action](../src/app/products/%5Bid%5D/page.tsx#L337) · [Checkout normalization](../src/lib/checkout/catalog.ts#L69) |
| L7 | **Customers can be promised a warranty the store will refuse.** The product details show a fixed 24-month term while checkout records the actual product term. Generated hardware copy also makes category-wide promises about warranty or provenance. | **Browser reproduction:** a one-month SKU displayed 24 months. Use the approved product term everywhere and keep the purchase-time snapshot. Check zero, one and 24 months through listing, checkout, invoice and claim eligibility. [Warranty text](../src/app/products/%5Bid%5D/page.tsx#L1023) · [Purchase snapshot](../src/lib/checkout/catalog.ts#L165) · [Generated copy](../src/lib/data/mockHardware.ts#L2019) |
| L8 | **Couriers receive a legacy dispatch identity and phone number.** Checkout saves a hard-coded Tethera warehouse contact on the order. Dispatch sends that contact to Biteship. Customer-facing pickup tracking has yet another phone number and hard-coded hours. Invoice email subjects still name Tethera. | **Traced from quote to booking request.** Configure the dispatch contact and customer-facing store details, then check a sandbox booking, tracking view and delivered email against the approved INCUS details. [Warehouse contact](../src/lib/shipping/biteship.ts#L26) · [Order snapshot](../src/lib/checkout/handler.ts#L44) · [Booking](../src/lib/shipping/dispatch.ts#L48) · [Pickup tracking](../src/app/api/orders/track/route.ts#L29) · [Invoice email](../src/lib/jobs/worker.ts#L30) |

### Operational, customer account and privacy findings

| ID | Finding | Action and source |
| --- | --- | --- |
| L9 | **A partial refund can strand the remaining paid goods.** Completing the refund replaces the physical fulfilment status with `partially_refunded`. The normal warehouse workflow has no next step from there. | Keep financial and fulfilment progress separately. Refund one line before dispatch, then fulfil the other through the normal staff page. Preserve the store's manual restocking policy. [Refund completion](../supabase/migrations/20261107010000_refund_recovery.sql#L129) · [Staff transitions](../supabase/migrations/20261119100000_staff_order_transitions.sql#L79) |
| L10 | **Parts Only can enter assembly and bench testing.** The packaging logic correctly ships parts individually. The payment workflow sees the builder flag on every part and starts assembly anyway. | Save the selected assembly service even at zero fee. Check the warehouse states for Parts Only, Standard and Express, including a mixed basket. [Checkout lines and service](../src/lib/checkout/catalog.ts#L165) · [Settlement](../supabase/migrations/20261106180000_inventory_transitions.sql#L46) · [Bench testing](../supabase/migrations/20261119100000_staff_order_transitions.sql#L89) |
| L11 | **A phone-registered customer can miss their invoice and pickup email.** Registration can save a synthetic email address. Authenticated checkout overwrites the email supplied at checkout with that profile address. The sending worker rejects it. | Give customers a way to verify a deliverable notification address. Keep account ownership tied to verified credentials. Test phone signup, purchase, receipt and pickup email together. [Session](../src/lib/auth/session.ts#L74) · [Registration](../src/lib/auth/customer.ts#L94) · [Checkout](../src/lib/auth/routeGuard.ts#L151) · [Worker](../src/lib/jobs/worker.ts#L45) |
| L12 | **Pickup WhatsApp messages can be silently skipped from the customer's perspective.** Registration defaults WhatsApp consent off and the worker cancels the job for a missing or opted-out profile. The customer screens provide no matching opt-in for this notification, including guest checkout. | Offer explicit transactional WhatsApp consent and show staff which channel was actually delivered. Test an opted-in customer, opted-out customer and guest. [Profile setup](../src/lib/auth/customer.ts#L74) · [Delivery decision](../src/lib/jobs/worker.ts#L54) |
| L13 | **The PC builder accepts a technician-assembled PC with no graphics output.** A GPU is optional for every CPU. Checkout never establishes that a GPU-less CPU and motherboard combination can drive a display. | Record integrated graphics capability and require a usable output for builds sold as assembled and tested. Explicitly support a customer's own GPU if the shop offers that service. [Required slots](../src/lib/builder/buildRequirements.ts#L3) · [Checkout checks](../src/lib/checkout/catalog.ts#L195) |
| L14 | **Guest tracking links have a renewable privacy window.** Viewing an order with a valid shared link returns a freshly signed link with a new 30-day lifetime. | Keep the original expiry when displaying the order. Allow fresh links through an authenticated or verified customer request. Test expiry with a simulated clock. [Tracking response](../src/app/api/orders/track/route.ts#L20) · [Token lifetime](../src/lib/utils/orderTracking.ts#L11) |
| L15 | **The direct product-creation path can invent stock, cost and warranty.** An active non-variant SKU with omitted opening stock defaults to ten through the API. The creation handler also supplies 80% of retail as cost and 24 months of warranty when absent. The usual editor submits a stock value, so the ten-unit issue depends on the creation path. | Apply the same commercial defaults agreed for CSV imports to all creation paths. Create an incomplete product through each entry point and verify the listing, actual stock, unknown cost and warranty. [Product input](../src/lib/admin/productInput.ts#L148) · [Creation defaults](../src/app/api/admin/products/route.ts#L96) |
| L16 | **Margin reporting loses known costs and cannot attribute refunds to individual products.** Checkout supplies the sale price but omits the item cost used by analytics. Refund entries in the SQL report have no product ID. A product report can therefore miss the effect of its own refund. | Snapshot an approved SKU cost at purchase, distinguish unknown cost, and show the scope of refund allocation. Reconcile a known-cost sale and an item refund against the store and product reports. [Checkout line](../src/lib/checkout/catalog.ts#L165) · [Sales report](../supabase/migrations/20261204110000_staff_sales_report.sql#L21) |
| L17 | **Catalogue export leaves out variant inventory.** It emits parent rows and intentionally blanks the stock of products with active variations. Staff cannot reconcile all saleable SKUs from the export. | Provide a per-variant inventory export or label the current download as parent-only. Keep import safety checks. Test a product with two variants and different stocks and prices. [Exporter](../src/lib/csv/productCsv.ts#L349) |
| L18 | **Custom specifications can disappear between admin and storefront.** The editor accepts staff-named specifications while the public serializer only passes recognized names. | Store explicitly customer-facing custom specifications separately from internal metadata. Save a cable length and confirm it appears on the public product page. [Editor](../src/components/admin/ProductHardwareSpecs.tsx) · [Public catalogue](../src/lib/api/publicCatalog.ts#L63) |
| L19 | **An accepted product image URL can fail in catalogue tiles.** The admin validator accepts general HTTPS links but the optimized image component only permits the configured remote hosts, currently two Unsplash hosts. | Make the editor validate the same hosts as the renderer or ingest approved images through the existing upload flow. Verify an uploaded photo and a permitted supplier image in the grid. [Input](../src/lib/admin/productInput.ts#L37) · [Image configuration](../next.config.mjs#L15) · [Tile](../src/components/products/ProductItemTileImage.tsx#L34) |

### Decisions and hosted checks

- **Stock model for prebuilt systems.** An unmodified prebuilt reserves one finished-system SKU. A customized PC consumes the individual parts. The first model works when a finished PC has already been set aside. If the shop sources both from the same loose inventory, use a bill of materials or a stock transfer into finished systems to avoid selling the same hardware twice. [Checkout normalization](../src/lib/checkout/catalog.ts#L69)
- **Delivery and refunds.** The live rate path excludes Grab and Gojek pending verified coordinates. Only advertise launch services you can book. The in-app refund path also rejects bank transfers and restricts some wallets to full refunds. Agree how staff will execute and reconcile a bank-transfer refund before enabling that payment channel. [Instant delivery](../src/lib/shipping/biteship.ts#L374) · [Refund channels](../src/lib/refunds/provider.ts#L40)
- **Store settings.** Publish the approved terms, warranty and insurance wording, pickup hours, dispatch phone and customer contact. The app explicitly blocks connected checkout on draft policies and blocks collection without opening hours. Hosted overrides and merchant settings require verification in the intended deployment. [Checkout policy validation](../src/lib/storefront/profile.ts#L54)
- **Release rehearsal.** Keep the dummy shop for unrestricted simulations. On a separate hosted staging deployment using provider test credentials, reconcile one delivery and one collection from purchase through invoice, stock, notices and handoff. Include a declined payment followed by success, an expired hold, a partial refund and a verified insured booking. Verify scheduled jobs run, failed jobs reach a named staff member, and a database and media backup can be restored. Record which Git revision and migration set passed before promoting them.

### Verification for this review

- TypeScript and the production build passed. The npm audit of production dependencies reported zero known vulnerabilities at the time of the check.
- The isolated unit, API and database suite passed 834 of 835 tests. One purchasing test reached its five-second timeout. Both tests in the purchasing file passed when rerun separately.
- The isolated browser suite reached its eight-minute limit. Of 56 desktop and mobile scenarios, 17 passed, eight failed and 31 did not run. Passing journeys included a variant checkout through dummy payment and invoice, cancellation and retry, staff pickup confirmation, and per-item warranty claims. Failures included builder, purchasing, return handling, catalogue loading and admin screens. Two admin failure snapshots showed that repeated test sign-ins had reached the rate limit. Repeat with isolated test identities and sufficient time before drawing conclusions about each failed screen. Local validation runs write reports under `validation-results/`. Run `npm run validate` in an agent checkout to generate fresh reports.
- Separate local checks reproduced L1 using the project's database migrations and L5, L6 and L7 using controlled browser responses. The remaining findings identify specific application paths, configuration limitations or provider contract mismatches. This review used no live customer data, payment, courier booking or outbound customer communication. The running production revision, hosted permissions and provider configuration remain unverified.
