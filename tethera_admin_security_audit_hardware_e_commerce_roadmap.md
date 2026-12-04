# Tethera Admin Security Audit & Feature Gap Specification

> **Project:** `incus-computers/tethera`  
> **Domain:** Computer Hardware & Accessories E-Commerce  
> **Purpose:** Reference specification for automated/agentic code auditing (Codex) and Admin Dashboard feature completion.

---

## Part 1: Prompt for Codex (Copy & Paste to Run Scan)

Place this file (`ADMIN_AUDIT_SPEC.md`) in the root of your `tethera` repository, then run the following prompt in Codex:

```text
Read @ADMIN_AUDIT_SPEC.md in the root directory. Acting as a Principal Application Security Engineer and E-Commerce Architect, perform a complete static code audit of this repository focusing on the Admin pages, Admin API routes/Server Actions, authentication/authorization middleware, and database mutations.

Execute the following steps in order:
1. ARCHITECTURE DISCOVERY: List every file in the repository related to admin UI routes, admin API endpoints/controllers/server actions, authentication/session middleware, database schemas, and file uploads.
2. SECURITY VULNERABILITY SCAN: Evaluate every discovered file against Checklist Sections 2.1 through 2.8 in @ADMIN_AUDIT_SPEC.md. For every vulnerability or flaw found, report:
   - Severity (Critical / High / Medium / Low)
   - Exact File Path & Line Numbers
   - Vulnerability Description & Root Cause
   - Concrete Code Fix / Patch
3. ADMIN PROCESS & STATE LOGIC AUDIT: Verify order state transitions, inventory stock deduction/restocking, refund/cancellation flows, and pricing/discount mutations for race conditions or logic bypasses.
4. FEATURE GAP ANALYSIS: Compare the current Admin implementation against Section 3 of @ADMIN_AUDIT_SPEC.md (Computer Hardware & Accessories Admin Requirements) and list what is currently implemented, partially implemented, or missing.
5. REMEDIATION PLAN: Output a prioritized checklist of code changes required to secure the Admin portal before production launch, and ask me which High/Critical fixes you should apply first.
```

---

## Part 2: Admin Security & Process Audit Checklist

When auditing the **Tethera** codebase, verify the following security controls across both the frontend Admin UI and all backend Admin processes.

### 2.1 Authentication & Role-Based Access Control (RBAC)
- [ ] **Server-Side Role Verification on Every Request:** Ensure admin status is verified on the **server** (via database lookup or cryptographically signed/verified session token) for every API route, Server Action, and GraphQL resolver—not just hidden in the client-side UI or checked via client-modifiable cookies/localStorage.
- [ ] **Middleware Coverage Gaps:** Check if route protection middleware (e.g., `/admin/*`) accidentally excludes API routes (e.g., `/api/admin/*`, `/api/products`, `/api/orders`) or static data endpoints.
- [ ] **Privilege Escalation Prevention (Mass Assignment):** Verify that user registration and profile update endpoints explicitly disallow setting `role`, `isAdmin`, or `permissions` fields in the request body.
- [ ] **Hardcoded Credentials / Fallback Secrets:** Ensure no default admin passwords, hardcoded API keys, or fallback JWT secrets (e.g., `process.env.JWT_SECRET || 'secret'`) exist in the codebase.
- [ ] **Multi-Factor Authentication (MFA) & Re-Authentication:** Sensitive admin actions (changing payout/payment gateway settings, exporting customer PII, elevating another user to admin) should require session re-verification or MFA.

### 2.2 Broken Object Level Authorization (BOLA / IDOR) & API Security
- [ ] **Mutation Endpoint Protection:** Verify that `POST`, `PUT`, `PATCH`, and `DELETE` endpoints for products, categories, inventory, coupons, and orders cannot be called by regular authenticated users or unauthenticated guests.
- [ ] **Data Exposure in Responses:** Ensure customer-facing product or order endpoints do not leak internal admin fields (e.g., supplier wholesale cost `cost_price`, internal admin notes, supplier SKU, or other customers' PII).

### 2.3 Session Management, CSRF & CORS
- [ ] **Cookie Hardening:** Admin session cookies must enforce `HttpOnly`, `Secure` (in production), and `SameSite=Lax` or `SameSite=Strict`.
- [ ] **CSRF Protection on Admin Mutations:** If cookie-based sessions are used, ensure all state-changing admin actions enforce anti-CSRF tokens or strict origin verification.
- [ ] **Short Session Timeouts & Revocation:** Admin sessions should have shorter idle/absolute timeouts than shopper sessions, with server-side session invalidation upon logout or role change.

### 2.4 Product, Pricing & Inventory Process Integrity
- [ ] **Negative Price / Quantity Validation:** Ensure admin product and coupon forms (and their backend handlers) strictly validate that prices, discounts, and stock quantities are non-negative numbers ($price \ge 0$, $stock \ge 0$, $0 \le discount\% \le 100$).
- [ ] **Floating-Point Currency Flaws:** Verify that product prices, tax calculations, and order totals are stored and calculated in integer minor units (e.g., cents) or fixed-precision decimal types (`DECIMAL(10,2)`) rather than IEEE 754 floating-point numbers.
- [ ] **Atomic Inventory Updates:** When an admin manually adjusts stock while orders are being placed, ensure stock updates use atomic database operations (`UPDATE products SET stock = stock + ?`) or transactions to prevent race conditions and overselling high-demand hardware.

### 2.5 Order Lifecycle & Refund Process Flaws
- [ ] **Strict Order State Machine:** Prevent invalid state transitions (e.g., transitioning an order from `CANCELLED` or `REFUNDED` directly to `SHIPPED` without payment verification, or issuing multiple refunds exceeding the original captured amount).
- [ ] **Payment Gateway Webhook vs. Manual Admin Override:** Ensure manual status changes in the Admin dashboard reconcile properly with the payment processor (e.g., Stripe/PayPal) and restock inventory only once upon cancellation/return.

### 2.6 File Upload Security (Product Images, Spec Sheets, Firmware/Drivers)
- [ ] **Strict MIME Type & Magic-Byte Validation:** Do not rely solely on file extensions or the `Content-Type` header. Validate file signatures and restrict uploads to safe image formats (`webp`, `png`, `jpg`) or PDFs for manuals.
- [ ] **SVG / Stored XSS Prevention:** If SVG uploads are permitted for brand logos or icons, sanitize them server-side to strip `<script>` tags and event handlers (`onload`, `onerror`), or serve uploads from a separate, sandboxed CDN domain with `Content-Disposition: attachment`.
- [ ] **Path Traversal & Filename Sanitization:** Generate randomized UUID filenames on the server rather than trusting user-supplied filenames.
- [ ] **File Size Limits:** Enforce strict payload size limits on upload endpoints to prevent Denial of Service (DoS) / storage exhaustion.

### 2.7 Injection, XSS & Input Sanitization in Admin Views
- [ ] **Stored XSS via Customer Inputs:** Customer-controlled fields rendered inside the Admin panel (order notes, shipping addresses, product reviews, RMA descriptions, support tickets) must be properly escaped before rendering.
- [ ] **Rich-Text Product Descriptions:** If admins can enter HTML or Markdown for product descriptions/specs, sanitize HTML output (e.g., via DOMPurify) to prevent self-XSS or compromised-admin XSS affecting shoppers.
- [ ] **Parameterized Search & Filtering:** Ensure admin search bars, sorting parameters (`ORDER BY`), and date filters use parameterized queries or ORM bindings to prevent SQL/NoSQL injection.

### 2.8 Rate Limiting & Immutable Audit Logging
- [ ] **Brute-Force Protection:** Enforce strict rate limiting and account lockout/backoff on the Admin login endpoint.
- [ ] **Immutable Admin Audit Trail:** Every critical admin action (price change, stock adjustment, coupon creation, order refund, role change) should write an immutable log entry recording `actor_id`, `action`, `target_entity_id`, `before_state`, `after_state`, `ip_address`, and `timestamp`.

---

## Part 3: What's Missing? Admin Features for a Computer Hardware & Accessories Store

Standard e-commerce templates only provide basic CRUD (`Title`, `Description`, `Price`, `Image`, `Stock`). A specialized **Computer Hardware & Accessories Store (Tethera)** requires domain-specific admin workflows to operate efficiently and reduce support overhead:

### 3.1 Hardware-Specific Catalog & Inventory Management
1. **Serial Number / S/N Tracking per Order:**
   - High-value computer hardware (GPUs, CPUs, monitors, motherboards, prebuilt systems) requires recording the exact manufacturer Serial Number scanned at fulfillment to prevent return fraud (e.g., customers swapping a broken unit into the box) and validate warranties.
2. **Structured Technical Specifications & Compatibility Schema:**
   - Instead of an unstructured text blob for specs, admins need structured attribute templates by category (e.g., *Socket Type: AM5/LGA1700*, *RAM Type: DDR5*, *Form Factor: ATX/mATX/ITX*, *Switch Type: Linear/Tactile*, *Connector: USB-C / DisplayPort 2.1*, *TDP Wattage*).
   - This powers storefront faceted filtering and "PC Compatibility Checkers."
3. **Product Variants & Revision Tracking:**
   - Support for hardware revisions (e.g., Rev 1.0 vs. Rev 1.1 PCB) and accessory variants (cable length, color, keycap profile, switch type) with independent SKUs, EAN/UPC barcodes, and stock levels.
4. **Bundle / Kit & "Frequently Bought Together" Builder:**
   - Ability to create dynamic bundles (e.g., CPU + Motherboard + RAM combo deals, or Keyboard + Coiled Cable + Wrist Rest) that automatically deduct stock from the underlying individual component SKUs when sold.
5. **Low-Stock Thresholds, Backorders & Pre-Order Controls:**
   - Per-SKU low-stock alerts, automated "Restock Notification" email triggers for waitlisted customers, and purchase-quantity limits per customer/household for high-demand hardware releases (anti-scalper limits).

### 3.2 RMA, Warranty & Returns Management (Crucial for PC Hardware)
1. **Dedicated RMA (Return Merchandise Authorization) Workflow:**
   - Computer hardware has Dead-on-Arrival (DOA) and warranty claims that differ from simple apparel returns.
   - Admin workflow for: `RMA Requested` $\rightarrow$ `Serial Number Verified` $\rightarrow$ `Item Received & Bench Tested` $\rightarrow$ `Approved (Replacement / Repair / Refund)` or `Rejected (User Damage / Bent Pins)`.
2. **Defective / Open-Box Inventory Quarantine:**
   - When a returned item is processed, admins need a toggle to route the stock into `Sellable (New)`, `Open-Box / Refurbished (Discounted SKU)`, or `Quarantined (RMA to Distributor/Manufacturer)` rather than automatically adding it back to new stock.

### 3.3 Fulfillment, Shipping & Supplier Operations
1. **Dimensional Weight & Special Shipping Flags:**
   - Hardware varies wildly from tiny M.2 screws and thermal paste (letter/small parcel) to tempered-glass PC cases and ultrawide monitors (heavy/fragile/oversized freight). Admin product forms need physical dimensions ($L \times W \times H$), weight, and fragile/lithium-battery flags for accurate carrier calculation.
2. **Bulk CSV / Supplier Price & Stock Sync:**
   - Hardware margins fluctuate rapidly. Admins need a bulk price/stock editor and CSV/JSON import/export tool to update supplier costs (`cost_price`), retail prices (`msrp`, `sale_price`), and distributor stock feeds without clicking into products one by one.
3. **Purchase Order (PO) & Supplier Management:**
   - Track which distributor/vendor supplied each batch of stock, unit landed cost, and gross margin percentage per SKU right inside the Admin product view.

### 3.4 Promotions, B2B & Customer Experience
1. **Tiered / B2B Volume Pricing & Custom Quotes:**
   - Offices, schools, and system integrators often buy accessories (mice, keyboards, monitors, cables) in bulk. Admin tools to approve B2B accounts, set volume discount tiers (e.g., $5\%$ off $10+$ units), and generate downloadable PDF tax invoices/quotes.
2. **Digital Asset Attachment per Product:**
   - Ability for admins to attach downloadable files or links to product pages (BIOS updates, RGB software/drivers, PDF user manuals, QVL memory lists).
3. **Admin Analytics & Margin Dashboard:**
   - Beyond gross revenue, show **Net Margin after COGS (Cost of Goods Sold)**, top-selling categories, RMA/defect rate by brand/SKU (to identify faulty hardware batches early), and abandoned cart recovery metrics.