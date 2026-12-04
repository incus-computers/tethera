# Tethera admin security audit and hardware roadmap

Reviewed against the [admin audit specification](../../tethera_admin_security_audit_hardware_e_commerce_roadmap.md) at repository revision `968f4858` and the local working tree. This is a static review of the application and checked-in schema, supplemented by the existing isolated test suite. Severity reflects the impact and prerequisites visible in source. Deployment configuration, hosted Supabase privileges and data, provider accounts, and production behavior remain unverified.

## Executive summary

Three High findings should block launch. Manual stock adjustments can overwrite concurrent inventory changes and diverge from the stock checkout uses. Manual order updates can bypass the intended progression or overwrite a newer payment, refund, or fulfillment state. Product and promotion writes accept fields and values beyond their intended contracts.

Staff API authorization, live MFA, verified payment and refund flows, restricted database grants, and the image upload pipeline already provide substantial protection. This review identified no confirmed Critical finding in the current source. The priority is to close the remaining write paths around those controls and make audit evidence transactional.

## 1. Architecture discovery

The [file inventory](architecture.md) lists staff pages and components, all staff API handlers and methods, adjacent customer and provider APIs, request controls, database schema and migrations, media handling, and associated tooling. Two staff pages load a client-side shell and fetch staff data from protected routes. Staff mutations use HTTP route handlers. The application source has no Server Action directives or GraphQL resolver modules.

| Boundary | Source evidence |
| --- | --- |
| Staff authentication | The admin auth route delegates to dedicated handlers. Live sign-in verifies a hosted provider password and TOTP. Staff lookups require a live active directory entry and verified AAL2 token. [Auth route](../../src/app/api/admin/auth/route.ts#L1), [staff verification](../../src/lib/auth/adminAuth.ts#L13), [session validation](../../src/lib/auth/session.ts#L55) |
| Admin authorization | The shared wrapper grants permissions by route and method. The homepage configuration GET is intentionally public storefront data. Authentication handlers use dedicated logic, and several staff handlers apply a second permission or role check. [Policy mapping](../../src/lib/auth/routeGuard.ts#L31), [wrapper](../../src/lib/auth/routeGuard.ts#L67), [role matrix](../../src/lib/auth/rbac.ts#L40) |
| Request protection | Middleware adds security headers and API budgets. The API wrapper bounds bodies and normalizes server errors. The auth and access layers handle origin checks. [Middleware](../../src/middleware.ts#L5), [API wrapper](../../src/lib/operations/apiProtection.ts#L12), [origin check](../../src/lib/auth/session.ts#L88) |
| Data and providers | Repositories use privileged server access. Postgres functions implement checkout, reservation, settlement, refund, and dispatch operations. Provider and internal endpoints verify their own evidence or credentials. [DB client](../../src/lib/db/client.ts#L1), [least privilege](../../supabase/migrations/20261106230000_least_privilege.sql#L23), [Midtrans callback](../../src/app/api/webhooks/midtrans/route.ts#L12), [Biteship callback](../../src/app/api/webhooks/biteship/route.ts#L9) |
| Demonstration environment | Demo auth, stock fixtures, and provider simulations are explicitly separated from live paths. The runtime rejects demo mode with the production server. Preserve local demo access when adding new controls. [Runtime gate](../../src/lib/runtime/environment.ts#L1), [demo launcher](../../scripts/dev-demo.mjs#L1) |

## 2. Security findings

### ADM-01 · High · Manual stock writes are non-atomic and can touch the wrong stock record

Manual adjustment and bulk import read a count, calculate a target, and write an absolute value in a later database request. The stock repository then writes its ledger entry separately. Checkout and return handling lock and adjust stock inside database transactions, so an overlapping staff write can lose a movement or leave on-hand stock inconsistent with active reservations. The manual route passes a variant ID to the ledger but adjusts the product/store row. Checkout reserves variant products from `product_variants`.

**Proposed patch.** Add an inventory-adjustment RPC with a typed delta or an absolute count plus expected version. Lock the matching product/store or variant row, confirm ownership, reject an adjustment below reserved stock, and commit the balance, movement, and audit record together. Route product writes, CSV imports, and the inventory screen through the same command, with idempotency for retries.

Evidence. [Manual inventory write, lines 194–253](../../src/app/api/admin/inventory/route.ts#L194), [CSV stock write, lines 152–178](../../src/app/api/admin/products/bulk/import/route.ts#L152), [inventory repository, lines 111–178](../../src/lib/db/repositories/inventory.repository.ts#L111), [checkout stock selection, lines 158–165](../../src/lib/checkout/catalog.ts#L158), [reservation settlement, lines 25–44](../../supabase/migrations/20261106180000_inventory_transitions.sql#L25).

### ADM-02 · High · Manual order status writes lack transactional transition enforcement

Both staff order write routes use a target-status list and several checks against a separately fetched order. They then issue an update by ID. They do not consistently validate source-to-target transitions or keep the status check and write in one transaction. A concurrent provider or refund update can leave the staff request with an outdated view of the order. Pickup completion also lacks a dedicated handoff check in these routes.

**Proposed patch.** Use one locked transition RPC for both routes with explicit allowed transitions by fulfillment method, rechecked payment and refund state, and a separate pickup handoff action. Write the status event and audit record in the same transaction. Keep payment, refund, and delivery evidence in their existing provider-specific workflows, and give a stale staff action a conflict response.

Evidence. [Order collection update, lines 59–113](../../src/app/api/admin/orders/route.ts#L59), [order detail update, lines 92–160](../../src/app/api/admin/orders/%5Bid%5D/route.ts#L92), [repository update predicate, lines 119–133](../../src/lib/db/repositories/base.repository.ts#L119), [verified shipping transition, lines 110–128](../../supabase/migrations/20261107040000_packaged_fulfillment.sql#L110).

### ADM-03 · High · Product and promotion writes have broad field assignment and inconsistent validation

Product creation uses JavaScript coercion for price and stock, and a supplied zero initial quantity becomes the default stock. Product updates forward the remaining request fields to the repository after narrow shipping-field handling. Promotion creation checks some discount values, while promotion updates pass through remaining fields after limited normalization and counter checks. A permitted staff writer can persist out-of-contract catalog or campaign data. Product edits and stock-changing CSV import also run under `products:write`, though the direct stock endpoint uses `inventory:adjust`. Current role assignments include both for catalog managers, so the mismatch is a policy gap rather than a demonstrated escalation for existing roles.

**Proposed patch.** Use strict create and patch schemas shared by the admin forms and API. Validate the resulting product or promotion after merging a patch with current state, including whole IDR, quantities, percentage bounds, rule shape, dates, and effective prices. Make initial stock explicit, preserve zero, and separate stock-changing operations from catalog writes. Add database constraints after checking legacy data.

Evidence. [Product create, lines 59–108](../../src/app/api/admin/products/route.ts#L59), [product update, lines 150–206](../../src/app/api/admin/products/route.ts#L150), [promotion create, lines 58–130](../../src/app/api/admin/promotions/route.ts#L58), [promotion update, lines 177–201](../../src/app/api/admin/promotions/route.ts#L177), [CSV permission, line 36](../../src/app/api/admin/products/bulk/import/route.ts#L36), [stock permission, line 140](../../src/app/api/admin/inventory/route.ts#L140).

### ADM-04 · Medium · Audit log coverage and mutation atomicity are incomplete

The latest grant migration gives the application append-only access to audit records, but several staff routes append audit evidence only after the mutation. The order collection mutation has no equivalent audit append to the detail route. Refund and dispatch wrappers capture an actor and action but supply a fixed role label and limited transition context. Application audit writers use request headers directly for the IP, while the abuse layer has a separately configured trusted network source. The audit reader returns broad event data to roles that include catalog and fulfillment staff, and some events snapshot internal notes or entire product records.

**Proposed patch.** Derive the actor, role, request ID, and network identity from a common server request context. Store minimal before and after fields in the same transaction or a transactional outbox, and apply an audit-specific response projection and role matrix. Use a database-generated UUID and timestamp for entries.

Evidence. [Audit grants, lines 25–33 and 85](../../supabase/migrations/20261106230000_least_privilege.sql#L25), [order collection write, lines 103–130](../../src/app/api/admin/orders/route.ts#L103), [detail audit, lines 151–163](../../src/app/api/admin/orders/%5Bid%5D/route.ts#L151), [product snapshots, lines 211–224](../../src/app/api/admin/products/route.ts#L211), [audit reader, lines 16–35](../../src/app/api/admin/audit-logs/route.ts#L16), [audit ID, lines 44–53](../../src/lib/db/repositories/auditLog.repository.ts#L44), [refund logging, lines 34–37](../../src/lib/refunds/service.ts#L34), [trusted IP policy, lines 14–24](../../src/lib/operations/abuse.ts#L14).

### ADM-05 · Medium · Staff sessions lack an idle deadline and action-level step-up

Staff and customer sessions share the same one-hour application cap. Live staff MFA and active-role rechecks are in place, and logout revokes the current server session. Session reads do not track staff inactivity, and the current staff login issues no short-lived proof for a high-impact action. The separately tracked recent verification is used in customer credential flows, so it should not be counted as staff step-up.

**Proposed patch.** Give admin sessions independent idle and absolute deadlines and revoke existing admin sessions on staff deactivation or role change. Require single-use, recent MFA proof for high-impact refunds, customer data exports, and any future staff-role or gateway-setting actions.

Evidence. [Session issue, read, and revoke, lines 40–83](../../src/lib/auth/session.ts#L40), [recent verification, lines 97–107](../../src/lib/auth/session.ts#L97), [staff role and MFA, lines 13–56](../../src/lib/auth/adminAuth.ts#L13), [admin sign-in, lines 49–53](../../src/lib/auth/handlers.ts#L49), [refund actions, lines 37–55](../../src/app/api/admin/rma/route.ts#L37).

### ADM-06 · Medium · Browser origin enforcement accepts requests with missing provenance

Admin routes and staff authentication share an origin check that rejects a mismatched provided origin and a cross-site Fetch Metadata value. It accepts a state-changing browser request when both signals are absent. SameSite cookies reduce exposure. The impact depends on the browser and deployment, and no cross-site bypass was demonstrated.

**Proposed patch.** Require the configured same-origin value for browser staff mutations, or validate a session-bound CSRF token when an origin cannot be provided. Keep signed webhooks and authenticated internal jobs on separate policies. Pin the canonical origin and test under the deployment proxy.

Evidence. [Origin validation, lines 88–92](../../src/lib/auth/session.ts#L88), [access wrapper, lines 67–78](../../src/lib/auth/routeGuard.ts#L67), [auth handler, lines 11–15](../../src/lib/auth/handlers.ts#L11), [cookie settings, lines 50–53](../../src/lib/auth/session.ts#L50).

### ADM-07 · Medium · Public projections forward flexible catalog or order data

The public catalog mapper excludes the top-level cost field but spreads all `specs` and forwards variant attributes. The package migration stores product packaging metadata in that same JSON field, and anonymous database readers can select it. Customer order history removes particular private fields from broad order and line rows, so future internal columns could become public automatically. The inspected owner checks constrain which customer order can be read.

**Proposed patch.** Define positive field lists for shopper order and product DTOs, including nested keys. Separate internal package and supplier data from the public specs object and update anonymous database grants or project through a public view. Add regressions that verify newly introduced internal fields stay private.

Evidence. [Catalog projection, lines 4–10](../../src/lib/api/publicCatalog.ts#L4), [package persistence, lines 13–26](../../supabase/migrations/20261107040000_packaged_fulfillment.sql#L13), [catalog grants, lines 48–56](../../supabase/migrations/20261106230000_least_privilege.sql#L48), [customer order projection, lines 125–132](../../supabase/migrations/20261108100000_query_pagination.sql#L125), [owner check, lines 19–29](../../src/lib/auth/routeGuard.ts#L19).

### ADM-08 · Medium · Spreadsheet exports lack formula-safe text encoding

The catalog export quotes values for CSV syntax, while the analytics export joins values directly. Imported or staff-entered catalog strings can carry spreadsheet formula syntax into later exports. CSV quoting handles separators and line breaks, but spreadsheet applications can still interpret cell contents.

**Proposed patch.** Use one export encoder for both paths that neutralizes formula-leading text before applying CSV escaping, and preserves numbers as typed numeric cells. Add fixtures for leading whitespace, separators, quotes, and newlines.

Evidence. [Catalog escaping, lines 155–162](../../src/lib/csv/productCsv.ts#L155), [catalog cell writing, lines 268–328](../../src/lib/csv/productCsv.ts#L268), [analytics export, lines 100–125](../../src/components/admin/FluxAnalyticsTab.tsx#L100).

### ADM-09 · Medium · CSV imports can partially apply and are unsafe to retry

The importer validates rows first, then loops through independent product and inventory writes. A late error can leave earlier changes persisted while the caller receives an error. A retry of a delta import can reapply previous movements. The audit summary is saved only after the write loop.

**Proposed patch.** Give each import a durable ID, fingerprint, preview, and result. Then use a transactional batch or explicit per-row transactions with durable, idempotent outcomes. Include each changed SKU and inventory movement in the outcome. Reject invalid amounts rather than coercing ambiguous cells.

Evidence. [Validation and write loop, lines 76–119](../../src/app/api/admin/products/bulk/import/route.ts#L76), [writes and audit summary, lines 124–245](../../src/app/api/admin/products/bulk/import/route.ts#L124), [numeric parsing, lines 395–484](../../src/lib/csv/productCsv.ts#L395).

### ADM-10 · Low · Media body limits are enforced in two buffering layers

The shared API wrapper buffers the request up to its route budget before staff authorization and the image parser. The image parser subsequently applies a tighter size limit and its own deadline. These bounds prevent unlimited reads, but the parser deadline does not cover the first read and the first budget is larger than a valid image request.

**Proposed patch.** Authenticate staff uploads before parsing, use one streaming cap with a deadline for the full request, and enforce a matching ingress limit. Retain the signature, decoder, and re-encoding checks.

Evidence. [API wrapper and body limits, lines 12–43](../../src/lib/operations/apiProtection.ts#L12), [image parser, lines 9–47](../../src/lib/media/images.ts#L9), [upload route, lines 11–24](../../src/app/api/admin/upload/route.ts#L11).

### ADM-11 · Low · Rich-text rendering accepts unvalidated image URLs

The rich-text renderer produces React elements instead of inserting raw HTML. It takes an image URL directly from Markdown. The current CSP constrains network destinations, but there is no shared validation of saved rich-text image URLs.

**Proposed patch.** Reuse a media URL policy for both save and render. Permit approved same-origin uploads and explicit HTTPS sources, with a safe fallback for older content.

Evidence. [Rich-text image renderer, lines 117–132](../../src/components/ui/RichTextRenderer.tsx#L117), [CSP image rules, lines 1–6](../../src/lib/operations/securityHeaders.ts#L1).

### Checklist coverage

| Specification | Assessment |
| --- | --- |
| 2.1 Authentication and RBAC | Protected staff routes use server-side RBAC and active-directory checks. The nonprivileged shopper registration/update path constructs a profile field allowlist. Middleware applies security headers and budgets while route handlers authorize access. Demo credentials and the local abuse key are demo-scoped. No production staff fallback was identified in the reviewed auth path. Staff-specific timeouts and action-level MFA remain partial. [Profile writes](../../src/lib/auth/customer.ts#L31), [staff auth](../../src/lib/auth/adminAuth.ts#L13), [runtime](../../src/lib/runtime/environment.ts#L1), [abuse key selection](../../src/lib/operations/abuse.ts#L42) |
| 2.2 Object authorization | Staff mutations are permission-gated. Public products and categories are read-only routes, and shopper order access checks identity or its restricted guest proof. Nested catalog and order projections need the work in ADM-07. [Product API](../../src/app/api/products/route.ts#L72), [categories API](../../src/app/api/categories/route.ts#L28), [guest and customer ownership](../../src/lib/auth/routeGuard.ts#L19) |
| 2.3 Cookies, CSRF, CORS | HttpOnly, production Secure, and SameSite=Lax are in place. No permissive staff CORS header was identified in repository route or middleware code. Live ingress CORS remains unverified. See ADM-05 and ADM-06. [Cookie flags](../../src/lib/auth/session.ts#L52), [middleware](../../src/middleware.ts#L21) |
| 2.4 Pricing and inventory | The checkout path validates integer IDR and computes tax with basis points and whole-rupiah allocation, backed by fixed-precision database columns. Manual stock and catalog or campaign inputs are weaker. See ADM-01, ADM-03, and ADM-09. [Checkout financials](../../src/lib/checkout/financials.ts#L3), [checkout SQL checks](../../supabase/migrations/20261106150000_trusted_checkout.sql#L75) |
| 2.5 Order and refunds | Provider evidence, refunds, and return receipts have explicit transaction boundaries. Staff status writes remain inconsistent with those boundaries. See ADM-02 and the process section. |
| 2.6 Uploads | The image pipeline verifies JPEG, PNG, and WebP signatures, decodes and re-encodes bounded images, rejects SVG, generates UUID names, and checks integrity before serving. PDFs and firmware uploads are outside the implemented workflow. See ADM-10. [Image pipeline](../../src/lib/media/images.ts#L50), [media storage](../../src/lib/media/storage.ts#L32), [serve route](../../src/app/api/uploads/%5Bfile%5D/route.ts#L8) |
| 2.7 Injection and XSS | Reviewed staff displays render order notes and customer text through React. The rich-text renderer uses React elements. Collection SQL uses fixed sort fragments and bound filter arguments. Spreadsheet formula handling and image URL policy remain open. [Privacy UI](../../src/components/admin/OperationsPanel.tsx#L29), [staff notes UI](../../src/app/admin/orders/%5Bid%5D/page.tsx#L943), [bound collection query](../../supabase/migrations/20261108100000_query_pagination.sql#L98) |
| 2.8 Abuse controls and audit | Login uses a durable per-identifier fixed-window limiter and ingress/API budgets. The repository shows timed throttling rather than escalating account backoff, and production ingress enforcement requires validation. Audit records are append-only for the application role, with coverage and context gaps in ADM-04. [Login budget](../../src/lib/auth/adminAuth.ts#L23), [shared abuse controls](../../src/lib/operations/abuse.ts#L1), [audit grants](../../supabase/migrations/20261106230000_least_privilege.sql#L85) |

## 3. Process and state audit

| Process | What the source shows | Remaining work |
| --- | --- | --- |
| Checkout and reservation | The transaction compares catalog and variant snapshots, validates order totals, reserves stock with availability predicates, and serializes promotion claims. | Apply identical stock invariants to the staff writer and exercise adjustment, settlement, and expiration together in an isolated database. [Checkout RPC](../../supabase/migrations/20261106150000_trusted_checkout.sql#L56), [financial wrapper](../../supabase/migrations/20261107070000_financial_reconciliation.sql#L58) |
| Settlement, cancellation, and expiry | The reservation transition locks the order and covered inventory, validates the action, settles or releases reservations, and routes late payments for reconciliation. | Prevent generic staff edits from independently changing the status that those operations consume. Keep notes-only edits independent of transition writes. [Inventory transitions](../../supabase/migrations/20261106180000_inventory_transitions.sql#L2) |
| Fulfillment and pickup | Delivery booking checks the paid and eligible state and shipment evidence advances allocation status. Generic manual fulfillment is demo-only. | Move staff progression into the common locked path, including proof of collection when required. [Parcel booking and evidence](../../supabase/migrations/20261107040000_packaged_fulfillment.sql#L49), [demo fallback](../../src/app/api/admin/fulfillments/route.ts#L116) |
| Refunds and return receipts | Refund operations lock orders and reconcile captured amounts and prior refunds. Return receipts check cumulative return quantities and original settled stock. Only explicit restock dispositions add sellable inventory. | Enforce step-up, link serial verification and condition to receipts, and keep new/open-box/distributor quarantine balances distinct. [Refund preparation and evidence](../../supabase/migrations/20261107010000_refund_recovery.sql#L72), [receipt and restock](../../supabase/migrations/20261107010000_refund_recovery.sql#L136) |
| Pricing and promotions | Checkout revalidates active promotion terms under lock, uses a durable claim, and protects counters from direct updates. Product and campaign admin writes do not share a complete validation contract. | Enforce the same bounds when staff create or edit the source records, and make campaign changes and audit evidence consistent with checkout. [Promotion claims and counter guards](../../supabase/migrations/20261107070000_financial_reconciliation.sql#L58) |

**Verification.** `npm.cmd test` passed all 690 tests in 61 files. The suite uses demo fixtures and local PGlite for database checks. The findings above are source assessments. Existing tests do not establish concurrency safety across the manual staff mutations or verify deployment settings. [Test setup](../../tests/support/setup.ts#L1), [local database harness](../../tests/support/postgres.ts#L1).

## 4. Hardware features

| Requirement | State | Evidence and remaining scope |
| --- | --- | --- |
| 3.1.1 Serial tracking | Missing | The return form can include a serial number in free text. The shipment allocation and receipt schema do not store one serial per dispatched unit. Add scan, uniqueness, order linkage, and a warranty lookup. [Return form](../../src/app/returns/request/page.tsx#L7), [fulfillment SQL](../../supabase/migrations/20261107040000_packaged_fulfillment.sql#L74) |
| 3.1.2 Structured specs and compatibility | Partial | Specs JSON, CSV columns, faceted search, and PC Builder compatibility checks exist. Add category templates with typed fields, allowed values, units, and validation on all write paths. [Builder compatibility](../../src/lib/builder/configuration.ts#L43), [CSV template](../../src/lib/csv/productCsv.ts#L167), [facet query](../../supabase/migrations/20261108100000_query_pagination.sql#L64) |
| 3.1.3 Variants, revisions, and barcodes | Partial | The editor supports attributes, pricing, and stock, and checkout uses canonical variant rows. Admin product writes persist product-level variation data separately. Add a canonical variant write workflow, revision history, and per-variant EAN/UPC fields. [Variation editor](../../src/components/admin/ProductVariationsManager.tsx#L118), [product create](../../src/app/api/admin/products/route.ts#L90), [variant schema](../../supabase/migrations/20261105_phase2_architecture_upgrade.sql#L16) |
| 3.1.4 Bundles and frequently bought together | Partial | Custom PCs reserve underlying selected components. There is no general admin kit/BOM editor and linked-stock checkout for retail bundles, or recommendation rules for frequently bought together. [Checkout component selection](../../src/lib/checkout/catalog.ts#L127) |
| 3.1.5 Low stock, backorders, preorders, and limits | Partial | Per-store product thresholds and durable variant-aware waitlist email handling exist. Add variant thresholds, preorder and backorder allocation, and customer/household purchase policies. [Admin stock thresholds](../../src/app/api/admin/inventory/route.ts#L73), [waitlist jobs](../../supabase/migrations/20261107100000_durable_jobs.sql#L127) |
| 3.2.1 Hardware RMA | Partial | Staff can update return cases, record inspected receipts, and initiate refunds. Serial verification, explicit bench-test evidence, and assigned repair or replacement outcomes need workflow and data models. [Staff RMA route](../../src/app/api/admin/rma/route.ts#L27), [return panel](../../src/components/admin/OrderReturnsPanel.tsx#L98) |
| 3.2.2 Quarantine and open-box | Partial | Receipt dispositions distinguish inspected sellable stock from quarantine. Add condition grades, open-box SKUs, quarantine balances and locations, and distributor RMA movements. [Receipt schema](../../supabase/migrations/20261107010000_refund_recovery.sql#L20), [disposition logic](../../supabase/migrations/20261107010000_refund_recovery.sql#L151) |
| 3.3.1 Dimensional weight and flags | Partial | Product, variant, and assembled PC profiles record packed weight, dimensions, and fragile handling. Add explicit lithium, oversized freight, and carrier-eligibility rules where supported. [Package profile](../../src/lib/shipping/packages.ts#L7), [admin editor](../../src/components/admin/PackageProfileEditor.tsx#L7) |
| 3.3.2 Bulk CSV and supplier sync | Partial | The catalog has CSV preview, import and export, cost fields, and price/stock adjustments. Add auditable supplier feed ingestion, per-variant mappings, explicit cost/MSRP semantics, and resumable results. JSON request wrapping CSV is not structured catalog JSON import. [Bulk import](../../src/app/api/admin/products/bulk/import/route.ts#L47), [export](../../src/app/api/admin/products/bulk/export/route.ts#L42) |
| 3.3.3 Purchase orders and suppliers | Missing | Catalog cost fields and marketplace mappings do not form a procurement workflow. Add suppliers, purchase orders, receiving batches, landed cost, and SKU margin reporting tied to receipts. [Catalog model](../../src/lib/db/types.ts#L150), [marketplace mapping migration](../../supabase/migrations/20261107100000_durable_jobs.sql#L19) |
| 3.4.1 B2B tiers and quotes | Partial | Quantity-sensitive promotions and order invoice infrastructure cover part of the requirement. Add business account approval, tier pricing, quote documents, and quote-to-order conversion. [Promotion math](../../src/lib/checkout/promotionMath.ts#L3), [invoice service](../../src/lib/checkout/invoice.ts#L1) |
| 3.4.2 Digital product attachments | Missing | Product photos are supported. There is no managed attachment workflow for manuals, drivers, firmware, or QVL lists. Start with controlled manufacturer links and safe manual files, with separate version and provenance metadata. [Admin media manager](../../src/components/admin/ProductGalleryManager.tsx#L1), [image-only upload](../../src/lib/media/images.ts#L9) |
| 3.4.3 Margin and operations analytics | Partial | The dashboard has sales, costs, and stock analytics. Some calculations estimate missing COGS from retail prices. Add actual cost snapshots, refund-adjusted margin, defect and RMA reporting by SKU and brand, and abandoned-cart funnel metrics. [Admin margin calculation](../../src/app/admin/page.tsx#L453), [analytics export](../../src/components/admin/FluxAnalyticsTab.tsx#L100) |

## 5. Remediation checklist

- [ ] **P0 · ADM-01.** Centralize stock writes in one atomic, reservation-aware command. Cover product/store and variant inventory, CSV retries, and ledger consistency.
- [ ] **P0 · ADM-02.** Replace duplicated status updates with a locked staff order state machine. Check payment, refund, cancellation, shipment, and pickup decisions under the same transaction.
- [ ] **P0 · ADM-03.** Add strict product, variant, and promotion validation and enforce separate inventory permissions. Backstop invariants with database constraints.
- [ ] **P1 · ADM-04, ADM-05, ADM-06.** Complete transactional audit evidence, staff session expiry and step-up, and strict browser mutation provenance. Exercise the role matrix and security controls in the dummy environment.
- [ ] **P1 · ADM-07, ADM-08, ADM-09.** Narrow public projections, secure spreadsheet export, and make bulk writes recoverable and idempotent.
- [ ] **P2 · ADM-10, ADM-11.** Apply first-read upload limits and validate rich-text media references. Verify deployment-specific ingress controls, live database grants, MFA, and provider settings in an authorized staging review.
- [ ] **Hardware roadmap.** Sequence canonical variants and typed specs first, then serial scanning and hardware RMA, followed by kit inventory, supplier operations, B2B quoting, and analytics.

The roadmap calls for the owner to choose the first High fix before implementation. The suggested starting point is ADM-01 because manual inventory, checkout, and returned goods share the same balances.

Control framework reference. [OWASP Application Security Verification Standard](https://asvs.owasp.org/).
