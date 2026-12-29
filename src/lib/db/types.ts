// ==============================================================================
// TETHERA SERVER-SIDE DATABASE SCHEMA TYPES
// Matches PostgreSQL tables defined in supabase/schema.sql
// ==============================================================================

import type { HardwareSpecs } from "@/lib/data/hardwareSpecs";
import type { BannerCrop } from "@/lib/media/bannerCrop";

export type MarketplaceProvider = "ginee" | "jubelio";
export type MarketplaceChannel = "tokopedia" | "shopee" | "lazada" | "tiktok_shop";
export type FulfillmentType = "delivery" | "click_and_collect";
export type OrderStatus =
  | "order_received"
  | "order_accepted"
  | "finding_stock"
  | "ready_for_dispatch"
  | "finding_courier"
  | "dispatched"
  | "finished"
  | "on_delivery"
  | "delivery_arrived"
  | "pending_payment"
  | "payment_received"
  | "assembly_in_progress"
  | "testing_bench"
  | "ready_for_pickup"
  | "collected"
  | "shipped"
  | "partially_fulfilled"
  | "partially_refunded"
  | "courier_failed"
  | "courier_rejected"
  | "cancelled"
  | "refunded";

export interface CourierDispatchInfo {
  insurance_handoff?: import("@/lib/shipping/insuranceHandoff").InsuranceHandoff | null;
  provider: "biteship" | "jne" | "jnt" | "sicepat" | "anteraja" | "gojek" | "grab" | "custom";
  courier_company?: string; // "jne" | "jnt" | "sicepat" | "anteraja" | "gojek" | "grab"
  service_code: string;
  service_name: string;
  waybill_id?: string; // Official courier Air Waybill (AWB) number
  tracking_id?: string;
  biteship_order_id?: string;
  tracking_url?: string;
  driver_name?: string;
  driver_phone?: string;
  driver_photo_url?: string;
  vehicle_plate?: string;
  collection_method?: "pickup" | "drop_off";
  pickup_scheduled_time?: string;
  pickup_address?: string;
  dispatched_at?: string;
  estimated_arrival?: string;
  delivered_at?: string;
  status:
    | "pending"
    | "dispatched"
    | "scheduled"
    | "allocated"
    | "picking_up"
    | "picked"
    | "in_transit"
    | "dropping_off"
    | "arrived"
    | "delivered"
    | "failed"
    | "cancelled";
  status_history?: Array<{
    status: string;
  refund_status?: "none" | "partially_refunded" | "refunded" | null;
    note?: string;
    updated_at: string;
  }>;
}

export type CustomerCrmStatus = "lead" | "active_customer" | "vip" | "inactive";
export type CustomerSegment = "gamer" | "pc_builder" | "creator" | "enterprise" | "general";
export type HardwarePreference = "amd" | "intel_nvidia" | "all";
export type PcBuilderSlot =
  | "cpu"
  | "cooler"
  | "motherboard"
  | "ram"
  | "gpu"
  | "storage_primary"
  | "storage_secondary"
  | "case"
  | "psu"
  | "os"
  | "service"
  | "mouse"
  | "keyboard"
  | "headphones"
  | "mousepad"
  | "other_peripherals";

// 1. Stores Table
export interface Store {
  id: string;
  name: string;
  slug: string;
  address: string;
  city: string;
  province: string;
  postal_code: string;
  phone: string;
  whatsapp?: string | null;
  email: string;
  latitude?: number | null;
  longitude?: number | null;
  is_active: boolean;
  is_click_and_collect: boolean;
  pickup_lead_time_minutes: number;
  trading_hours: Record<string, string>;
  created_at?: string;
}

// 2. Categories Table
export interface Category {
  id: string;
  name: string;
  slug: string;
  parent_id?: string | null;
  icon?: string | null;
  sort_order: number;
  pc_builder_slot?: PcBuilderSlot | null;
}

// 3. Products Table
export interface ProductSpecs extends HardwareSpecs {
  ram_type?: "DDR4" | "DDR5";
  form_factor?: "ATX" | "Micro-ATX" | "Mini-ITX";
  tdp_watts?: number;
  length_mm?: number;
  max_gpu_length_mm?: number;
  radiator_size_mm?: number;
  [key: string]: any;
}

export interface ProductVariation {
  id: string;
  productId: string;
  name: string;
  sku?: string;
  price: number;
  originalPrice?: number;
  salePrice?: number;
  stockCount: number;
  stockOnHand?: number;
  stockReserved?: number;
  attributes: Record<string, string>;
  isActive?: boolean;
  image?: string;
  revision?: string | null;
  barcode?: string | null;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  slug: string;
  brand: string;
  description?: string | null;
  category_id?: string | null;
  category_slug?: string;
  retail_price: number;
  sale_price?: number | null;
  cost_price?: number | null;
  images: string[];
  specs: ProductSpecs;
  warranty_months: number;
  is_active: boolean;
  serial_tracking_enabled?: boolean;
  pc_builder_slot?: PcBuilderSlot | null;
  variations?: ProductVariation[];
  created_at?: string;
}

// 4. Store Inventory Table
export interface StoreInventory {
  id: string;
  store_id: string;
  product_id: string;
  stock_on_hand: number;
  stock_reserved: number;
  low_stock_threshold: number;
  aisle_bin?: string | null;
  updated_at?: string;
}

// 5. Custom Builds Table
export interface CustomBuild {
  id: string;
  share_slug: string;
  user_id?: string | null;
  build_name: string;
  platform: "intel" | "amd";
  configuration: Record<string, string>; // { cpu: "prod-uuid", gpu: "prod-uuid", ... }
  total_price: number;
  estimated_wattage: number;
  recommended_psu_wattage: number;
  assembly_tier: "parts_only" | "standard_48h" | "express_24h";
  created_at?: string;
}

// 6. Orders Table
export interface Order {
  financial_snapshot?: import("@/lib/checkout/financials").FinancialSnapshot | null;
  id: string;
  order_number: string;
  customer_id?: string | null;
  customer_email: string;
  customer_phone: string;
  customer_name: string;
  fulfillment_type: FulfillmentType;
  pickup_store_id?: string | null;
  pickup_code?: string | null;
  pickup_ready_event_id?: string | null;
  id_verified_at_pickup?: boolean;
  shipping_address?: {
    street: string;
    unit?: string;
    subdistrict: string;
    city: string;
    province: string;
    postalCode: string;
    country: string;
    label?: string;
    deliveryNotes?: string;
  } | null;
  subtotal: number;
  shipping_fee: number;
  assembly_fee: number;
  discount_amount?: number;
  promo_code?: string | null;
  total: number;
  tax_amount?: number;
  tax_rate?: number;
  dpp_amount?: number;
  status: OrderStatus;
  courier_info?: CourierDispatchInfo | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
  paid_at?: string | null;
  shipping_tax_amount?: number;
}

// 7. Order Items Table
export interface OrderItem {
  serial_tracking_required?: boolean;
  checkout_metadata?: Record<string, any> | null;
  discount_snapshot?: number;
  gross_total_snapshot?: number;
  id: string;
  order_id: string;
  product_id?: string | null;
  custom_build_id?: string | null;
  quantity: number;
  unit_price: number;
  is_custom_build: boolean;
  variant_id?: string | null;
  product_title_snapshot?: string | null;
  sku_snapshot?: string | null;
  variant_title_snapshot?: string | null;
  unit_cost_snapshot?: number | null;
  tax_rate_snapshot?: number | null;
  tax_amount_snapshot?: number | null;
}

// 7b. Product Variants Table
export interface ProductVariantRow {
  attributes?: Record<string, string> | null;
  revision?: string | null;
  barcode?: string | null;
  shipping?: {weight_grams:number;dimensions_cm:{length:number;width:number;height:number};handling:"standard"|"fragile"}|null;
  id: string;
  product_id: string;
  sku: string;
  name: string;
  attribute_type: string;
  attribute_value: string;
  price: number;
  cost_price?: number | null;
  sale_price?: number | null;
  stock_quantity: number;
  reserved_quantity: number;
  weight_grams?: number;
  image_url?: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

// 7c. Persistent Hybrid Cart & Cart Items Table
export interface Cart {
  id: string;
  user_id?: string | null;
  anonymous_session_token?: string | null;
  status: "active" | "merged" | "abandoned" | "converted";
  expires_at: string;
  created_at?: string;
  updated_at?: string;
}

export interface CartItemRow {
  id: string;
  cart_id: string;
  product_id?: string | null;
  variant_id?: string | null;
  custom_build_id?: string | null;
  quantity: number;
  created_at?: string;
  updated_at?: string;
}

// 7d. Inventory Reservations Table
export interface InventoryReservationRow {
  id: string;
  order_id: string;
  product_id: string;
  variant_id?: string | null;
  store_id: string;
  quantity: number;
  status: "reserved" | "settled" | "released";
  expires_at: string;
  created_at?: string;
  updated_at?: string;
}

// 7e. Multi-Carrier Fulfillment Table
export interface FulfillmentRow {
  package_snapshot?: Record<string,any>|null;
  id: string;
  order_id: string;
  fulfillment_number: string;
  carrier: string;
  service_code: string;
  waybill_id?: string | null;
  tracking_url?: string | null;
  status: "pending" | "processing" | "shipped" | "in_transit" | "delivered" | "failed" | "cancelled";
  shipped_at?: string | null;
  delivered_at?: string | null;
  dispatched_by?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FulfillmentItemRow {
  id: string;
  fulfillment_id: string;
  order_item_id: string;
  quantity: number;
}

// 7f. Returns (RMA) & Refunds Table
export interface ReturnRequestRow {
  id: string;
  rma_number: string;
  order_id: string;
  customer_id?: string | null;
  customer_email: string;
  status: "requested" | "approved" | "item_received" | "inspected" | "rejected" | "completed";
  reason: string;
  warranty_order_item_id?: string | null;
  warranty_quantity?: number | null;
  warranty_expires_at?: string | null;
  customer_notes?: string | null;
  admin_notes?: string | null;
  photos?: string[];
  requested_at: string;
  inspected_at?: string | null;
  resolved_at?: string | null;
  handled_by?: string | null;
}

export interface RefundRow {
  id: string;
  operation_id?: string | null;
  refund_number: string;
  order_id: string;
  return_request_id?: string | null;
  amount: number;
  currency: string;
  gateway_refund_id?: string | null;
  restock_inventory: boolean;
  reason: string;
  processed_by: string;
  status: "pending" | "completed" | "failed";
  created_at?: string;
}

// 7g. Inventory Adjustment Ledger Table
export interface InventoryAdjustmentLedgerRow {
  id: string;
  product_id: string;
  variant_id?: string | null;
  store_id: string;
  delta_quantity: number;
  previous_stock: number;
  new_stock: number;
  reason_code: "SALE" | "RESTOCK" | "RETURN" | "DAMAGE" | "MANUAL_AUDIT" | "CANCELLED_ORDER";
  reference_order_id?: string | null;
  actor_id: string;
  notes?: string | null;
  created_at?: string;
}

// 7h. Granular RBAC & Staff Audit Logs Table
export type AdminRole = "SUPER_ADMIN" | "CATALOG_MANAGER" | "FULFILLMENT_OPERATOR" | "SUPPORT_AGENT";

export interface AdminUserRow {
  id: string;
  user_id?: string | null;
  email: string;
  name: string;
  role: AdminRole;
  is_active: boolean;
  last_login_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AdminAuditLogRow {
  id: string;
  actor_id: string;
  actor_name: string;
  role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before_state?: Record<string, any> | null;
  after_state?: Record<string, any> | null;
  ip_address?: string | null;
  request_id?: string | null;
  changed_fields?: string[];
  user_agent?: string | null;
  created_at?: string;
}

// 8. Customer Profiles Table
export interface CustomerProfileRow {
  id: string;
  user_id?: string | null;
  whatsapp_updates?: boolean;
  email: string;
  full_name: string;
  phone: string;
  address_line1: string;
  address_line2?: string | null;
  subdistrict: string;
  city: string;
  province: string;
  postal_code: string;
  country: string;
  address_label?: string | null;
  delivery_notes?: string | null;
  marketing_opt_in: boolean;
  newsletter_frequency: "weekly" | "drops_only" | "monthly";
  customer_segment: CustomerSegment;
  hardware_preference: HardwarePreference;
  crm_status: CustomerCrmStatus;
  lead_source: string;
  tags: string[];
  total_orders: number;
  total_spent: number;
  last_order_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

// 9. CRM Email Campaigns Table
export interface CrmEmailCampaignRow {
  id: string;
  campaign_name: string;
  subject: string;
  target_segment: string;
  recipients_count: number;
  sent_by: string;
  content_preview?: string | null;
  sent_at?: string;
}

// 10. Marketplace Integrations Table
export interface MarketplaceIntegration {
  id: string;
  provider: MarketplaceProvider;
  channel: MarketplaceChannel;
  channel_shop_id: string;
  shop_name: string;
  is_sync_enabled: boolean;
  created_at?: string;
}

// 11. Marketplace Product Mappings Table
export interface MarketplaceProductMapping {
  id: string;
  product_id: string;
  external_provider: MarketplaceProvider;
  external_sku: string;
  external_item_id?: string | null;
  buffer_stock: number;
  last_synced_at?: string | null;
  last_synced_stock: number;
  sync_status: "synced" | "pending" | "error";
  error_message?: string | null;
}

// 12. Marketplace Sync Logs Table
export interface MarketplaceSyncLog {
  id: string;
  direction: "inbound_webhook" | "outbound_push" | "reconciliation_cron";
  provider: MarketplaceProvider;
  payload: Record<string, any>;
  status: "success" | "failed";
  response?: Record<string, any> | null;
  created_at?: string;
}

// 13. Promotions Table (ADMIN-05)
export type PromotionDiscountType =
  | "percentage"
  | "fixed_amount"
  | "free_shipping"
  | "buy_x_get_y";

export interface Promotion {
  id: string;
  code: string;
  title: string;
  description: string;
  discount_type: PromotionDiscountType;
  discount_value: number; // e.g. 15 for 15% or 500000 for Rp 500.000
  min_spend?: number | null;
  max_discount?: number | null;
  is_active: boolean;
  start_date?: string | null;
  end_date?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  usage_count: number;
  usage_limit?: number | null;
  max_global_uses?: number | null;
  max_uses_per_user?: number | null;
  total_discount_given?: number;
  eligible_categories?: string[];
  eligible_product_ids?: string[];
  buy_x_get_y?: {
    buy_sku: string;
    buy_quantity: number;
    get_sku: string;
    get_discount_percent: number;
  } | null;
  created_at?: string;
  updated_at?: string;
}

export interface PromotionValidationParams {
  subtotal: number;
  shippingFee?: number;
  items?: Array<{
    sku?: string;
    id?: string;
    product_id?: string;
    category?: string;
    category_slug?: string;
    quantity?: number;
    price?: number;
    unit_price?: number;
  }>;
  customerEmail?: string;
  customerId?: string;
}

export interface PromotionValidationResult {
  eligibleLineAmounts?: number[];
  valid: boolean;
  discountAmount: number;
  discountType?: PromotionDiscountType;
  message?: string;
  code?: string;
  promotion?: Promotion;
}

// 14. Promotional Banners Table
export interface DynamicBannerSlide {
  id: string;
  type: "content" | "image";
  title: string;
  highlight?: string;
  description?: string;
  badge?: string;
  badge_type?: "hot" | "flagship" | "event" | "bundle" | "partner";
  cta_text?: string;
  cta_link: string;
  secondary_cta_text?: string;
  secondary_cta_link?: string;
  image_url?: string;
  image_crop?: BannerCrop | null;
  hide_overlay?: boolean;
  perk?: string;
  bg_gradient?: string;
  tag_color?: string;
  is_active: boolean;
  display_order: number;
  created_at?: string;
}

// 15. Product Reviews Table (CUST-06)
export interface ProductReviewRow {
  id: string;
  product_id: string;
  user_id?: string | null;
  customer_name: string;
  customer_email: string;
  rating: number; // 1 to 5
  title: string;
  content: string;
  verified_purchase: boolean;
  helpful_votes?: number;
  created_at?: string;
}

// 16. Customer Wishlist Table (CUST-06)
export interface WishlistItemRow {
  id: string;
  user_id?: string | null;
  anonymous_session_token?: string | null;
  product_id: string;
  created_at?: string;
}

// 17. Back-in-Stock Notifications Table (CUST-01)
export interface StockNotificationRow {
  owner_id?: string|null;
  verified_contact?: boolean;
  id: string;
  product_id: string;
  variant_id?: string | null;
  email?: string | null;
  phone?: string | null;
  notified_at?: string | null;
  created_at?: string;
}

// 18. Faceted Catalog Discovery Types (CUST-01)
export interface FacetedCatalogParams {
  search?: string;
  categorySlug?: string;
  brands?: string[];
  minPrice?: number;
  maxPrice?: number;
  inStockOnly?: boolean;
  pcBuilderSlot?: string;
  sort?: "featured" | "price-asc" | "price-desc" | "newest" | "rating";
  page?: number;
  limit?: number;
}

export interface CatalogFacetAggregations {
  brands: { name: string; count: number }[];
  categories: { slug: string; name: string; count: number }[];
  priceRange: { min: number; max: number };
  inStockCount: number;
  totalMatching: number;
}

export interface FacetedCatalogResult {
  products: Product[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  facets: CatalogFacetAggregations;
}


