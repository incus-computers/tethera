# Admin audit architecture inventory

Companion to the [admin audit](report.md). Paths are relative to the repository root. HTTP methods come from the exported route handlers. The inventory includes adjacent public and internal entry points because they share staff-managed records and mutations.

## Staff pages and UI (23)

- [src/app/admin/orders/[id]/page.tsx](../../src/app/admin/orders/%5Bid%5D/page.tsx)
- [src/app/admin/page.tsx](../../src/app/admin/page.tsx)
- [src/components/admin/AdminHeader.tsx](../../src/components/admin/AdminHeader.tsx)
- [src/components/admin/AdminSidebar.tsx](../../src/components/admin/AdminSidebar.tsx)
- [src/components/admin/BackgroundJobsPanel.tsx](../../src/components/admin/BackgroundJobsPanel.tsx)
- [src/components/admin/FluxAnalyticsTab.tsx](../../src/components/admin/FluxAnalyticsTab.tsx)
- [src/components/admin/FluxBulkCsvModal.tsx](../../src/components/admin/FluxBulkCsvModal.tsx)
- [src/components/admin/FluxCrmTab.tsx](../../src/components/admin/FluxCrmTab.tsx)
- [src/components/admin/FluxCustomerDrawer.tsx](../../src/components/admin/FluxCustomerDrawer.tsx)
- [src/components/admin/FluxOrderDrawer.tsx](../../src/components/admin/FluxOrderDrawer.tsx)
- [src/components/admin/FluxOrdersTab.tsx](../../src/components/admin/FluxOrdersTab.tsx)
- [src/components/admin/FluxOverviewTab.tsx](../../src/components/admin/FluxOverviewTab.tsx)
- [src/components/admin/FluxProductsTab.tsx](../../src/components/admin/FluxProductsTab.tsx)
- [src/components/admin/FluxPromotionsTab.tsx](../../src/components/admin/FluxPromotionsTab.tsx)
- [src/components/admin/OperationsPanel.tsx](../../src/components/admin/OperationsPanel.tsx)
- [src/components/admin/OrderParcelsPanel.tsx](../../src/components/admin/OrderParcelsPanel.tsx)
- [src/components/admin/OrderReturnsPanel.tsx](../../src/components/admin/OrderReturnsPanel.tsx)
- [src/components/admin/PackageProfileEditor.tsx](../../src/components/admin/PackageProfileEditor.tsx)
- [src/components/admin/ProductGalleryManager.tsx](../../src/components/admin/ProductGalleryManager.tsx)
- [src/components/admin/ProductVariationsManager.tsx](../../src/components/admin/ProductVariationsManager.tsx)
- [src/components/ui/RichTextEditor.tsx](../../src/components/ui/RichTextEditor.tsx)
- [src/components/ui/RichTextRenderer.tsx](../../src/components/ui/RichTextRenderer.tsx)
- [src/lib/store/useAdminStore.ts](../../src/lib/store/useAdminStore.ts)

## Staff API (21)

- [src/app/api/admin/audit-logs/route.ts](../../src/app/api/admin/audit-logs/route.ts) ? GET
- [src/app/api/admin/auth/route.ts](../../src/app/api/admin/auth/route.ts) ? POST, GET, DELETE
- [src/app/api/admin/banners/route.ts](../../src/app/api/admin/banners/route.ts) ? GET, POST, PUT, DELETE
- [src/app/api/admin/courier/dispatch/route.ts](../../src/app/api/admin/courier/dispatch/route.ts) ? POST
- [src/app/api/admin/customers/route.ts](../../src/app/api/admin/customers/route.ts) ? GET
- [src/app/api/admin/fulfillments/route.ts](../../src/app/api/admin/fulfillments/route.ts) ? GET, POST
- [src/app/api/admin/homepage-modules/route.ts](../../src/app/api/admin/homepage-modules/route.ts) ? GET, PUT
- [src/app/api/admin/inventory/expire/route.ts](../../src/app/api/admin/inventory/expire/route.ts) ? POST
- [src/app/api/admin/inventory/route.ts](../../src/app/api/admin/inventory/route.ts) ? GET, POST
- [src/app/api/admin/jobs/route.ts](../../src/app/api/admin/jobs/route.ts) ? GET, POST
- [src/app/api/admin/operations/route.ts](../../src/app/api/admin/operations/route.ts) ? GET
- [src/app/api/admin/orders/[id]/route.ts](../../src/app/api/admin/orders/%5Bid%5D/route.ts) ? GET, PUT, PATCH
- [src/app/api/admin/orders/route.ts](../../src/app/api/admin/orders/route.ts) ? GET, PUT
- [src/app/api/admin/privacy/route.ts](../../src/app/api/admin/privacy/route.ts) ? GET, POST
- [src/app/api/admin/products/bulk/export/route.ts](../../src/app/api/admin/products/bulk/export/route.ts) ? GET
- [src/app/api/admin/products/bulk/import/route.ts](../../src/app/api/admin/products/bulk/import/route.ts) ? POST
- [src/app/api/admin/products/route.ts](../../src/app/api/admin/products/route.ts) ? GET, POST, PUT, DELETE
- [src/app/api/admin/products/shipping/route.ts](../../src/app/api/admin/products/shipping/route.ts) ? GET, PUT
- [src/app/api/admin/promotions/route.ts](../../src/app/api/admin/promotions/route.ts) ? GET, POST, PUT, DELETE
- [src/app/api/admin/rma/route.ts](../../src/app/api/admin/rma/route.ts) ? GET, PUT, POST
- [src/app/api/admin/upload/route.ts](../../src/app/api/admin/upload/route.ts) ? POST

## Adjacent API, provider callbacks, and internal jobs (51)

- [src/app/api/account/orders/route.ts](../../src/app/api/account/orders/route.ts) ? GET
- [src/app/api/account/privacy/route.ts](../../src/app/api/account/privacy/route.ts) ? GET, POST
- [src/app/api/account/update/route.ts](../../src/app/api/account/update/route.ts) ? PUT
- [src/app/api/auth/environment/route.ts](../../src/app/api/auth/environment/route.ts) ? GET
- [src/app/api/auth/login/route.ts](../../src/app/api/auth/login/route.ts) ? POST
- [src/app/api/auth/logout/route.ts](../../src/app/api/auth/logout/route.ts) ? POST
- [src/app/api/auth/me/route.ts](../../src/app/api/auth/me/route.ts) ? GET
- [src/app/api/auth/register/route.ts](../../src/app/api/auth/register/route.ts) ? POST
- [src/app/api/auth/reset-password/route.ts](../../src/app/api/auth/reset-password/route.ts) ? POST
- [src/app/api/auth/send-otp/route.ts](../../src/app/api/auth/send-otp/route.ts) ? POST
- [src/app/api/auth/verify-otp/route.ts](../../src/app/api/auth/verify-otp/route.ts) ? POST
- [src/app/api/builder/builds/[code]/route.ts](../../src/app/api/builder/builds/%5Bcode%5D/route.ts) ? GET
- [src/app/api/builder/builds/route.ts](../../src/app/api/builder/builds/route.ts) ? POST
- [src/app/api/cart/merge/route.ts](../../src/app/api/cart/merge/route.ts) ? POST
- [src/app/api/cart/route.ts](../../src/app/api/cart/route.ts) ? GET, POST, DELETE
- [src/app/api/categories/route.ts](../../src/app/api/categories/route.ts) ? GET
- [src/app/api/checkout/create-order/route.ts](../../src/app/api/checkout/create-order/route.ts) ? POST
- [src/app/api/checkout/midtrans/charge/route.ts](../../src/app/api/checkout/midtrans/charge/route.ts) ? POST
- [src/app/api/checkout/midtrans/status/route.ts](../../src/app/api/checkout/midtrans/status/route.ts) ? POST
- [src/app/api/checkout/payment-success/route.ts](../../src/app/api/checkout/payment-success/route.ts) ? POST
- [src/app/api/checkout/quote/route.ts](../../src/app/api/checkout/quote/route.ts) ? POST
- [src/app/api/checkout/session/route.ts](../../src/app/api/checkout/session/route.ts) ? GET
- [src/app/api/checkout/shipping-rates/route.ts](../../src/app/api/checkout/shipping-rates/route.ts) ? POST
- [src/app/api/health/route.ts](../../src/app/api/health/route.ts) ? GET
- [src/app/api/internal/inventory/expire/route.ts](../../src/app/api/internal/inventory/expire/route.ts) ? POST
- [src/app/api/internal/jobs/run/route.ts](../../src/app/api/internal/jobs/run/route.ts) ? POST
- [src/app/api/internal/operations/route.ts](../../src/app/api/internal/operations/route.ts) ? GET
- [src/app/api/internal/payments/reconcile/route.ts](../../src/app/api/internal/payments/reconcile/route.ts) ? POST
- [src/app/api/internal/refunds/reconcile/route.ts](../../src/app/api/internal/refunds/reconcile/route.ts) ? POST
- [src/app/api/internal/shipping/reconcile/route.ts](../../src/app/api/internal/shipping/reconcile/route.ts) ? POST
- [src/app/api/orders/invoice/route.ts](../../src/app/api/orders/invoice/route.ts) ? GET
- [src/app/api/orders/invoice/send/route.ts](../../src/app/api/orders/invoice/send/route.ts) ? POST
- [src/app/api/orders/rma/route.ts](../../src/app/api/orders/rma/route.ts) ? GET, POST
- [src/app/api/orders/track/route.ts](../../src/app/api/orders/track/route.ts) ? GET, POST
- [src/app/api/products/[id]/notify-stock/route.ts](../../src/app/api/products/%5Bid%5D/notify-stock/route.ts) ? POST
- [src/app/api/products/[id]/reviews/route.ts](../../src/app/api/products/%5Bid%5D/reviews/route.ts) ? GET, POST
- [src/app/api/products/[id]/route.ts](../../src/app/api/products/%5Bid%5D/route.ts) ? GET
- [src/app/api/products/route.ts](../../src/app/api/products/route.ts) ? GET
- [src/app/api/promotions/validate/route.ts](../../src/app/api/promotions/validate/route.ts) ? POST
- [src/app/api/shipping/areas/route.ts](../../src/app/api/shipping/areas/route.ts) ? GET
- [src/app/api/shipping/estimate/route.ts](../../src/app/api/shipping/estimate/route.ts) ? POST
- [src/app/api/shipping/google/autocomplete/route.ts](../../src/app/api/shipping/google/autocomplete/route.ts) ? GET
- [src/app/api/shipping/google/geocode/route.ts](../../src/app/api/shipping/google/geocode/route.ts) ? GET
- [src/app/api/shipping/product-estimate/route.ts](../../src/app/api/shipping/product-estimate/route.ts) ? POST
- [src/app/api/storefront/route.ts](../../src/app/api/storefront/route.ts) ? GET
- [src/app/api/uploads/[file]/route.ts](../../src/app/api/uploads/%5Bfile%5D/route.ts) ? GET
- [src/app/api/webhooks/biteship/route.ts](../../src/app/api/webhooks/biteship/route.ts) ? POST, GET
- [src/app/api/webhooks/marketplace/route.ts](../../src/app/api/webhooks/marketplace/route.ts) ? POST
- [src/app/api/webhooks/midtrans/route.ts](../../src/app/api/webhooks/midtrans/route.ts) ? POST
- [src/app/api/wishlist/merge/route.ts](../../src/app/api/wishlist/merge/route.ts) ? POST
- [src/app/api/wishlist/route.ts](../../src/app/api/wishlist/route.ts) ? GET, POST, DELETE

## Auth, middleware, and request controls (21)

- [.env.example](../../.env.example)
- [.env.local.example](../../.env.local.example)
- [next.config.mjs](../../next.config.mjs)
- [src/instrumentation.ts](../../src/instrumentation.ts)
- [src/lib/auth/adminAuth.ts](../../src/lib/auth/adminAuth.ts)
- [src/lib/auth/customer.ts](../../src/lib/auth/customer.ts)
- [src/lib/auth/demo.ts](../../src/lib/auth/demo.ts)
- [src/lib/auth/errors.ts](../../src/lib/auth/errors.ts)
- [src/lib/auth/handlers.ts](../../src/lib/auth/handlers.ts)
- [src/lib/auth/otpService.ts](../../src/lib/auth/otpService.ts)
- [src/lib/auth/rbac.ts](../../src/lib/auth/rbac.ts)
- [src/lib/auth/routeGuard.ts](../../src/lib/auth/routeGuard.ts)
- [src/lib/auth/session.ts](../../src/lib/auth/session.ts)
- [src/lib/operations/abuse.ts](../../src/lib/operations/abuse.ts)
- [src/lib/operations/apiProtection.ts](../../src/lib/operations/apiProtection.ts)
- [src/lib/operations/monitor.ts](../../src/lib/operations/monitor.ts)
- [src/lib/operations/privacy.ts](../../src/lib/operations/privacy.ts)
- [src/lib/operations/securityHeaders.ts](../../src/lib/operations/securityHeaders.ts)
- [src/lib/operations/telemetry.ts](../../src/lib/operations/telemetry.ts)
- [src/lib/runtime/environment.ts](../../src/lib/runtime/environment.ts)
- [src/middleware.ts](../../src/middleware.ts)

## Schema, migrations, database access, and media pipeline (50)

- [src/lib/db/README.md](../../src/lib/db/README.md)
- [src/lib/db/client.ts](../../src/lib/db/client.ts)
- [src/lib/db/collectionPage.ts](../../src/lib/db/collectionPage.ts)
- [src/lib/db/collectionQueries.ts](../../src/lib/db/collectionQueries.ts)
- [src/lib/db/demoVariants.ts](../../src/lib/db/demoVariants.ts)
- [src/lib/db/errors.ts](../../src/lib/db/errors.ts)
- [src/lib/db/health.ts](../../src/lib/db/health.ts)
- [src/lib/db/index.ts](../../src/lib/db/index.ts)
- [src/lib/db/pagination.ts](../../src/lib/db/pagination.ts)
- [src/lib/db/repositories/adminAudit.repository.ts](../../src/lib/db/repositories/adminAudit.repository.ts)
- [src/lib/db/repositories/auditLog.repository.ts](../../src/lib/db/repositories/auditLog.repository.ts)
- [src/lib/db/repositories/banners.repository.ts](../../src/lib/db/repositories/banners.repository.ts)
- [src/lib/db/repositories/base.repository.ts](../../src/lib/db/repositories/base.repository.ts)
- [src/lib/db/repositories/cart.repository.ts](../../src/lib/db/repositories/cart.repository.ts)
- [src/lib/db/repositories/categories.repository.ts](../../src/lib/db/repositories/categories.repository.ts)
- [src/lib/db/repositories/customBuilds.repository.ts](../../src/lib/db/repositories/customBuilds.repository.ts)
- [src/lib/db/repositories/customers.repository.ts](../../src/lib/db/repositories/customers.repository.ts)
- [src/lib/db/repositories/fulfillment.repository.ts](../../src/lib/db/repositories/fulfillment.repository.ts)
- [src/lib/db/repositories/fulfillments.repository.ts](../../src/lib/db/repositories/fulfillments.repository.ts)
- [src/lib/db/repositories/homepageSettings.repository.ts](../../src/lib/db/repositories/homepageSettings.repository.ts)
- [src/lib/db/repositories/inventory.repository.ts](../../src/lib/db/repositories/inventory.repository.ts)
- [src/lib/db/repositories/inventoryLedger.repository.ts](../../src/lib/db/repositories/inventoryLedger.repository.ts)
- [src/lib/db/repositories/orders.repository.ts](../../src/lib/db/repositories/orders.repository.ts)
- [src/lib/db/repositories/products.repository.ts](../../src/lib/db/repositories/products.repository.ts)
- [src/lib/db/repositories/promotions.repository.ts](../../src/lib/db/repositories/promotions.repository.ts)
- [src/lib/db/repositories/reviews.repository.ts](../../src/lib/db/repositories/reviews.repository.ts)
- [src/lib/db/repositories/rma.repository.ts](../../src/lib/db/repositories/rma.repository.ts)
- [src/lib/db/repositories/stockNotifications.repository.ts](../../src/lib/db/repositories/stockNotifications.repository.ts)
- [src/lib/db/repositories/stores.repository.ts](../../src/lib/db/repositories/stores.repository.ts)
- [src/lib/db/repositories/wishlist.repository.ts](../../src/lib/db/repositories/wishlist.repository.ts)
- [src/lib/db/types.ts](../../src/lib/db/types.ts)
- [src/lib/media/images.ts](../../src/lib/media/images.ts)
- [src/lib/media/policy.ts](../../src/lib/media/policy.ts)
- [src/lib/media/storage.ts](../../src/lib/media/storage.ts)
- [supabase/migrations/20261105_phase2_architecture_upgrade.sql](../../supabase/migrations/20261105_phase2_architecture_upgrade.sql)
- [supabase/migrations/20261106090000_verified_auth_sessions.sql](../../supabase/migrations/20261106090000_verified_auth_sessions.sql)
- [supabase/migrations/20261106120000_durable_feature_storage.sql](../../supabase/migrations/20261106120000_durable_feature_storage.sql)
- [supabase/migrations/20261106150000_trusted_checkout.sql](../../supabase/migrations/20261106150000_trusted_checkout.sql)
- [supabase/migrations/20261106180000_inventory_transitions.sql](../../supabase/migrations/20261106180000_inventory_transitions.sql)
- [supabase/migrations/20261106210000_midtrans_attempts.sql](../../supabase/migrations/20261106210000_midtrans_attempts.sql)
- [supabase/migrations/20261106230000_least_privilege.sql](../../supabase/migrations/20261106230000_least_privilege.sql)
- [supabase/migrations/20261106233000_biteship_dispatch.sql](../../supabase/migrations/20261106233000_biteship_dispatch.sql)
- [supabase/migrations/20261107010000_refund_recovery.sql](../../supabase/migrations/20261107010000_refund_recovery.sql)
- [supabase/migrations/20261107040000_packaged_fulfillment.sql](../../supabase/migrations/20261107040000_packaged_fulfillment.sql)
- [supabase/migrations/20261107070000_financial_reconciliation.sql](../../supabase/migrations/20261107070000_financial_reconciliation.sql)
- [supabase/migrations/20261107100000_durable_jobs.sql](../../supabase/migrations/20261107100000_durable_jobs.sql)
- [supabase/migrations/20261107130000_safe_media_storage.sql](../../supabase/migrations/20261107130000_safe_media_storage.sql)
- [supabase/migrations/20261108100000_query_pagination.sql](../../supabase/migrations/20261108100000_query_pagination.sql)
- [supabase/migrations/20261109090000_operational_controls.sql](../../supabase/migrations/20261109090000_operational_controls.sql)
- [supabase/schema.sql](../../supabase/schema.sql)

## Inventory, price, order, shipping, and background writes (50)

- [src/lib/api/publicCatalog.ts](../../src/lib/api/publicCatalog.ts)
- [src/lib/builder/savedBuilds.ts](../../src/lib/builder/savedBuilds.ts)
- [src/lib/checkout/catalog.ts](../../src/lib/checkout/catalog.ts)
- [src/lib/checkout/errors.ts](../../src/lib/checkout/errors.ts)
- [src/lib/checkout/financials.ts](../../src/lib/checkout/financials.ts)
- [src/lib/checkout/handler.ts](../../src/lib/checkout/handler.ts)
- [src/lib/checkout/invoice.ts](../../src/lib/checkout/invoice.ts)
- [src/lib/checkout/pricing.ts](../../src/lib/checkout/pricing.ts)
- [src/lib/checkout/promotionClaims.ts](../../src/lib/checkout/promotionClaims.ts)
- [src/lib/checkout/promotionMath.ts](../../src/lib/checkout/promotionMath.ts)
- [src/lib/checkout/repository.ts](../../src/lib/checkout/repository.ts)
- [src/lib/crm/crmService.ts](../../src/lib/crm/crmService.ts)
- [src/lib/csv/productCsv.ts](../../src/lib/csv/productCsv.ts)
- [src/lib/integrations/marketplace.ts](../../src/lib/integrations/marketplace.ts)
- [src/lib/inventory/demoTransaction.ts](../../src/lib/inventory/demoTransaction.ts)
- [src/lib/inventory/lifecycle.ts](../../src/lib/inventory/lifecycle.ts)
- [src/lib/jobs/effects.ts](../../src/lib/jobs/effects.ts)
- [src/lib/jobs/monitor.ts](../../src/lib/jobs/monitor.ts)
- [src/lib/jobs/providers.ts](../../src/lib/jobs/providers.ts)
- [src/lib/jobs/stockAlerts.ts](../../src/lib/jobs/stockAlerts.ts)
- [src/lib/jobs/store.ts](../../src/lib/jobs/store.ts)
- [src/lib/jobs/types.ts](../../src/lib/jobs/types.ts)
- [src/lib/jobs/worker.ts](../../src/lib/jobs/worker.ts)
- [src/lib/notifications/email.ts](../../src/lib/notifications/email.ts)
- [src/lib/notifications/whatsapp.ts](../../src/lib/notifications/whatsapp.ts)
- [src/lib/payment/attempts.ts](../../src/lib/payment/attempts.ts)
- [src/lib/payment/gateway.ts](../../src/lib/payment/gateway.ts)
- [src/lib/payment/midtrans.ts](../../src/lib/payment/midtrans.ts)
- [src/lib/refunds/contracts.ts](../../src/lib/refunds/contracts.ts)
- [src/lib/refunds/provider.ts](../../src/lib/refunds/provider.ts)
- [src/lib/refunds/service.ts](../../src/lib/refunds/service.ts)
- [src/lib/shipping/biteship.ts](../../src/lib/shipping/biteship.ts)
- [src/lib/shipping/dispatch.ts](../../src/lib/shipping/dispatch.ts)
- [src/lib/shipping/distance.ts](../../src/lib/shipping/distance.ts)
- [src/lib/shipping/gateway.ts](../../src/lib/shipping/gateway.ts)
- [src/lib/shipping/locationValidation.ts](../../src/lib/shipping/locationValidation.ts)
- [src/lib/shipping/packages.ts](../../src/lib/shipping/packages.ts)
- [src/lib/shipping/parcels.ts](../../src/lib/shipping/parcels.ts)
- [src/lib/shipping/registry.ts](../../src/lib/shipping/registry.ts)
- [src/lib/shipping/types.ts](../../src/lib/shipping/types.ts)
- [src/lib/storefront/businessConfig.ts](../../src/lib/storefront/businessConfig.ts)
- [src/lib/storefront/draftPolicies.ts](../../src/lib/storefront/draftPolicies.ts)
- [src/lib/storefront/profile.ts](../../src/lib/storefront/profile.ts)
- [src/lib/storefront/routes.ts](../../src/lib/storefront/routes.ts)
- [src/lib/storefront/types.ts](../../src/lib/storefront/types.ts)
- [src/lib/tax/policy.ts](../../src/lib/tax/policy.ts)
- [src/lib/tax/taxCalculation.ts](../../src/lib/tax/taxCalculation.ts)
- [src/lib/utils/invoiceDownload.ts](../../src/lib/utils/invoiceDownload.ts)
- [src/lib/utils/orderTracking.ts](../../src/lib/utils/orderTracking.ts)
- [src/lib/utils/orderWorkflow.ts](../../src/lib/utils/orderWorkflow.ts)

## Related storefront pages (16)

- [src/app/account/page.tsx](../../src/app/account/page.tsx)
- [src/app/auth/page.tsx](../../src/app/auth/page.tsx)
- [src/app/auth/recover/page.tsx](../../src/app/auth/recover/page.tsx)
- [src/app/checkout/page.tsx](../../src/app/checkout/page.tsx)
- [src/app/checkout/payment/page.tsx](../../src/app/checkout/payment/page.tsx)
- [src/app/checkout/success/page.tsx](../../src/app/checkout/success/page.tsx)
- [src/app/orders/track/page.tsx](../../src/app/orders/track/page.tsx)
- [src/app/products/[id]/page.tsx](../../src/app/products/%5Bid%5D/page.tsx)
- [src/app/returns/request/page.tsx](../../src/app/returns/request/page.tsx)
- [src/app/transactions/page.tsx](../../src/app/transactions/page.tsx)
- [src/components/products/BackInStockModal.tsx](../../src/components/products/BackInStockModal.tsx)
- [src/components/products/HardwareSpecIcon.tsx](../../src/components/products/HardwareSpecIcon.tsx)
- [src/components/products/PrebuiltSystemCard.tsx](../../src/components/products/PrebuiltSystemCard.tsx)
- [src/components/products/ProductItemTileImage.tsx](../../src/components/products/ProductItemTileImage.tsx)
- [src/components/products/ProductReviewsSection.tsx](../../src/components/products/ProductReviewsSection.tsx)
- [src/components/products/WishlistToggleButton.tsx](../../src/components/products/WishlistToggleButton.tsx)

## Database, worker, demo, and validation tooling (13)

- [.github/workflows/validation.yml](../../.github/workflows/validation.yml)
- [scripts/dev-demo.mjs](../../scripts/dev-demo.mjs)
- [scripts/harden-api.mjs](../../scripts/harden-api.mjs)
- [scripts/localize-storefront.mjs](../../scripts/localize-storefront.mjs)
- [scripts/preview-builder.mjs](../../scripts/preview-builder.mjs)
- [scripts/run-background-jobs.mjs](../../scripts/run-background-jobs.mjs)
- [scripts/seed-supabase.ts](../../scripts/seed-supabase.ts)
- [scripts/test-supabase.mjs](../../scripts/test-supabase.mjs)
- [scripts/test-supabase.ts](../../scripts/test-supabase.ts)
- [scripts/validate.mjs](../../scripts/validate.mjs)
- [scripts/validation/environment.mjs](../../scripts/validation/environment.mjs)
- [scripts/validation/start-demo.mjs](../../scripts/validation/start-demo.mjs)
- [scripts/validation/workspace.mjs](../../scripts/validation/workspace.mjs)

## Server Actions and GraphQL

0 files with a Server Action directive. 0 files named as GraphQL routes or resolver modules. Staff mutations use HTTP route handlers.

Inventory entries: 245.

## Staff route authorization cross-check

Read and write policies below reflect the exported methods and the checks reached from them. Shared mappings are listed in [routeGuard.ts](../../src/lib/auth/routeGuard.ts#L31) and the role assignments in [rbac.ts](../../src/lib/auth/rbac.ts#L40).

| Path under `/api/admin` | Server policy |
| --- | --- |
| `/auth` | POST signs in through the staff provider and session issuer. GET verifies staff access. DELETE revokes the current admin session. |
| `/audit-logs` | GET `audit_logs:read`. |
| `/banners` | GET `promotions:read`. POST, PUT, DELETE `promotions:write` plus a superadmin check. |
| `/courier/dispatch` | POST `orders:dispatch`. |
| `/customers` | GET `customers:read`. |
| `/fulfillments` | GET `orders:read`. POST `orders:dispatch`. |
| `/homepage-modules` | GET public storefront settings. PUT `promotions:write`. |
| `/inventory` | GET `inventory:read`. POST `inventory:adjust`. |
| `/inventory/expire` | POST `inventory:adjust`. |
| `/jobs` | GET `jobs:read`. POST `jobs:manage`. |
| `/operations` | GET `operations:read`. |
| `/orders` | GET `orders:read`. PUT `orders:write`. |
| `/orders/[id]` | GET `orders:read`. PUT and PATCH `orders:write`. |
| `/privacy` | GET `privacy:read`. POST `privacy:manage`. |
| `/products` | GET `products:read`. POST and PUT `products:write`. DELETE `products:delete`. |
| `/products/bulk/export` | GET `products:read`. |
| `/products/bulk/import` | POST `products:write`. |
| `/products/shipping` | GET `products:read`. PUT `products:write`. |
| `/promotions` | GET `promotions:read`. POST, PUT, DELETE `promotions:write`. |
| `/rma` | GET `refunds:read`. PUT and POST `refunds:write`. |
| `/upload` | POST `products:write`. |
