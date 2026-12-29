"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  AlertCircle,
  ExternalLink,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  User,
} from "lucide-react";
import { getStatusBadge } from "@/components/admin/FluxOverviewTab";
import { formatRupiah } from "@/lib/utils/currency";
import { formatClaimReasonLabel, getClaimStatusBadge } from "@/lib/refunds/reasonLabels";

interface CustomerProfileData {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  address_line1: string;
  address_line2: string | null;
  subdistrict: string;
  city: string;
  province: string;
  postal_code: string;
  country: string;
  customer_segment: string;
  crm_status: string;
  marketing_opt_in: boolean;
  tags: string[];
  created_at: string;
  is_registered: boolean;
}

interface WarrantyEntry {
  id: string;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  purchasedAt: string | null;
  itemName: string;
  sku: string | null;
  variant: string | null;
  quantity: number;
  warrantyMonths: number | null;
  status: "active" | "expired" | "cancelled_or_refunded" | "awaiting_payment" | "no_warranty";
  expiresAt: string | null;
  daysRemaining: number | null;
  claims: Array<{
    id: string;
    rmaNumber: string;
    status: string;
    reason: string;
    requestedAt: string | null;
  }>;
}

interface CustomerOrderEntry {
  id: string;
  order_number?: string;
  created_at?: string;
  paid_at?: string | null;
  status: string;
  refund_status?: string | null;
  payment_method?: string | null;
  fulfillment_type?: string;
  total: number;
  items: Array<{
    id: string;
    item_name: string;
    item_sku: string | null;
    quantity: number;
    unit_price: number;
  }>;
  claims: Array<{
    id: string;
    rma_number: string;
    status: string;
    reason: string;
    requested_at: string | null;
  }>;
  open_claims_count: number;
}

interface CustomerProfileResponse {
  success: boolean;
  customer: CustomerProfileData;
  orders: CustomerOrderEntry[];
  warranties: WarrantyEntry[];
  summary: {
    totalOrders: number;
    totalSpent: number;
    activeWarrantiesCount: number;
    totalWarrantyItems: number;
    openDisputesCount: number;
  };
}

interface FluxCustomerProfileViewProps {
  customerId: string;
  originTab?: "orders" | "issues" | "crm" | null;
  onBackToDirectory: () => void;
  onBackToOrigin?: () => void;
}

function formatDateShort(value?: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "N/A";
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatRemainingTime(entry: WarrantyEntry): string {
  if (entry.status === "cancelled_or_refunded") return "Voided (Cancelled/Refunded)";
  if (entry.status === "awaiting_payment") return "Starts after payment";
  if (entry.status === "no_warranty" || entry.daysRemaining === null) return "No warranty recorded";
  const days = entry.daysRemaining;
  if (entry.status === "expired" || days <= 0) {
    const ago = Math.abs(days);
    return ago <= 1 ? "Expired today" : `Expired ${ago} days ago`;
  }
  if (days >= 365) {
    const years = Math.floor(days / 365);
    const months = Math.floor((days % 365) / 30);
    return months > 0
      ? `${years} yr${years > 1 ? "s" : ""} ${months} mo left (${days}d)`
      : `${years} yr${years > 1 ? "s" : ""} left (${days}d)`;
  }
  if (days >= 60) {
    const months = Math.floor(days / 30);
    const remDays = days % 30;
    return remDays > 0
      ? `${months} mo ${remDays}d left (${days}d)`
      : `${months} mo left (${days}d)`;
  }
  return days === 1 ? "Less than 1 day left" : `${days} days left`;
}

function getWarrantyBadge(entry: WarrantyEntry) {
  if (entry.status === "active") {
    const expiringSoon = (entry.daysRemaining ?? 999) <= 30;
    return expiringSoon
      ? { label: "Expiring Soon", dotColor: "bg-amber-400", classes: "bg-amber-500/15 text-amber-300 border-amber-500/30" }
      : { label: "Active", dotColor: "bg-emerald-400", classes: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" };
  }
  if (entry.status === "expired") {
    return { label: "Expired", dotColor: "bg-red-400", classes: "bg-red-500/15 text-red-300 border-red-500/30" };
  }
  if (entry.status === "awaiting_payment") {
    return { label: "Pending Payment", dotColor: "bg-slate-400", classes: "bg-white/10 text-slate-300 border-white/15" };
  }
  if (entry.status === "cancelled_or_refunded") {
    return { label: "Voided", dotColor: "bg-red-400", classes: "bg-red-500/10 text-red-300 border-red-500/25" };
  }
  return { label: "Not Recorded", dotColor: "bg-slate-400", classes: "bg-white/5 text-slate-300 border-white/10" };
}

function whatsappHref(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^0-9]/g, "").replace(/^0/, "62").replace(/^8/, "628");
  return /^62\d{8,13}$/.test(digits) ? `https://wa.me/${digits}` : null;
}

export function FluxCustomerProfileView({
  customerId,
  originTab,
  onBackToDirectory,
  onBackToOrigin,
}: FluxCustomerProfileViewProps) {
  const [data, setData] = useState<CustomerProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warrantyFilter, setWarrantyFilter] = useState<"all" | "active" | "expired">("all");

  const loadCustomer = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(customerId)}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Could not load customer profile.");
      }
      setData(json);
    } catch (err: any) {
      setError(err?.message || "Could not load customer profile.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    void loadCustomer();
  }, [loadCustomer]);

  const customer = data?.customer;
  const waUrl = whatsappHref(customer?.phone);
  const fullAddress = customer
    ? [
        customer.address_line1,
        customer.address_line2,
        customer.subdistrict,
        customer.city,
        customer.province,
        customer.postal_code,
        customer.country,
      ]
        .filter(Boolean)
        .join(", ")
    : "";

  const visibleWarranties = (data?.warranties || []).filter((w) => {
    if (warrantyFilter === "active") return w.status === "active";
    if (warrantyFilter === "expired") return w.status === "expired" || w.status === "cancelled_or_refunded";
    return true;
  });

  return (
    <div className="bg-[#12141A] rounded-2xl border border-white/10 shadow-xl overflow-hidden divide-y divide-white/5 flux-animate-fade flux-animate-slide-up">
      {/* Top Action / Breadcrumb Bar */}
      <div className="px-5 py-3.5 bg-white/[0.015] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={onBackToDirectory}
            className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 hover:text-white inline-flex items-center gap-2 font-semibold transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Customer Directory</span>
          </button>
          {onBackToOrigin && (originTab === "orders" || originTab === "issues") && (
            <button
              type="button"
              onClick={onBackToOrigin}
              className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 text-slate-300 hover:text-white inline-flex items-center gap-2 font-semibold transition-colors cursor-pointer"
            >
              <span>{originTab === "orders" ? "Back to Orders" : "Back to Issues & Refunds"}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => void loadCustomer()}
          disabled={loading}
          className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RotateCcw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh Profile</span>
        </button>
      </div>

      {/* Loading State */}
      {loading && !data && (
        <div className="p-12 text-center text-xs text-slate-400">
          Loading customer profile, orders, and warranty coverage...
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div role="alert" className="p-10 text-center space-y-3">
          <AlertCircle className="w-7 h-7 text-rose-400 mx-auto" />
          <p className="text-sm font-bold text-white">{error}</p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => void loadCustomer()}
              className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={onBackToDirectory}
              className="min-h-[44px] px-4 rounded-xl border border-white/15 text-slate-200 hover:text-white text-xs font-semibold cursor-pointer"
            >
              Back to Directory
            </button>
          </div>
        </div>
      )}

      {data && customer && (
        <>
          {/* Customer Profile Summary */}
          <section className="p-5 sm:p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/5 pb-5">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-12 h-12 rounded-xl bg-[#37baf2]/15 border border-[#37baf2]/30 text-[#37baf2] flex items-center justify-center font-bold text-lg shrink-0">
                  {customer.full_name ? customer.full_name.charAt(0).toUpperCase() : <User className="w-5 h-5" />}
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-black text-white tracking-tight">
                      {customer.full_name}
                    </h2>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                        customer.is_registered
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : "bg-white/10 text-slate-300 border-white/15"
                      }`}
                    >
                      {customer.is_registered ? "Registered Account" : "Order Profile"}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">
                    Customer ID: {customer.id} · Member since {formatDateShort(customer.created_at)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {customer.email && (
                  <a
                    href={`mailto:${customer.email}`}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 inline-flex items-center gap-2"
                  >
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    <span>Email</span>
                  </a>
                )}
                {waUrl && (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-bold text-emerald-300 inline-flex items-center gap-2"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </a>
                )}
              </div>
            </div>

            {/* Contact Fields */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Email Address
                </div>
                <div className="text-white font-medium break-all">
                  {customer.email || "No email on record"}
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <Phone className="w-3 h-3" />
                  <span>Phone Number</span>
                </div>
                <div className="text-white font-medium">
                  {customer.phone || "No phone on record"}
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <MapPin className="w-3 h-3" />
                  <span>Address</span>
                </div>
                <div className="text-slate-200">
                  {fullAddress || "No address on record"}
                </div>
              </div>
            </div>

            {/* Metrics Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-white/5">
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Total Orders
                </div>
                <div className="text-xl font-black text-white">{data.summary.totalOrders}</div>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Paid Lifetime Spend
                </div>
                <div className="text-xl font-black text-white">
                  {formatRupiah(data.summary.totalSpent)}
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Active Warranties
                </div>
                <div className="text-xl font-black text-emerald-400">
                  {data.summary.activeWarrantiesCount}
                  <span className="text-xs font-semibold text-slate-400 ml-1">
                    / {data.summary.totalWarrantyItems} items
                  </span>
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Open Disputes / RMA
                </div>
                <div
                  className={`text-xl font-black ${
                    data.summary.openDisputesCount > 0 ? "text-amber-400" : "text-white"
                  }`}
                >
                  {data.summary.openDisputesCount}
                </div>
              </div>
            </div>
          </section>

          {/* Warranty Coverage Table */}
          <section>
            <div className="p-5 border-b border-white/5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-white uppercase tracking-tight">
                  Warranty Coverage &amp; Remaining Time
                </h3>
              </div>
              <div role="group" aria-label="Filter warranty items" className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: "all", label: "All Items", count: data.warranties.length },
                    { id: "active", label: "Active", count: data.warranties.filter((w) => w.status === "active").length },
                    {
                      id: "expired",
                      label: "Expired / Voided",
                      count: data.warranties.filter(
                        (w) => w.status === "expired" || w.status === "cancelled_or_refunded"
                      ).length,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={warrantyFilter === tab.id}
                    onClick={() => setWarrantyFilter(tab.id)}
                    className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                      warrantyFilter === tab.id
                        ? "bg-[#37baf2] text-[#0A0B0E] font-bold"
                        : "bg-white/5 hover:bg-white/10 text-slate-300 border border-white/5"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                        warrantyFilter === tab.id ? "bg-[#0A0B0E]/20 text-[#0A0B0E]" : "bg-white/10 text-slate-400"
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {visibleWarranties.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-400">
                No warranty records match the selected filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-white/[0.015]">
                      <th className="py-3.5 px-5">Item &amp; SKU</th>
                      <th className="py-3.5 px-4">Order</th>
                      <th className="py-3.5 px-4">Purchased</th>
                      <th className="py-3.5 px-4">Term</th>
                      <th className="py-3.5 px-4">Expires</th>
                      <th className="py-3.5 px-4">Warranty Status</th>
                      <th className="py-3.5 px-5">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs">
                    {visibleWarranties.map((entry) => {
                      const badge = getWarrantyBadge(entry);
                      return (
                        <tr key={entry.id} className="hover:bg-white/[0.02]">
                          <td className="py-3.5 px-5">
                            <div className="font-semibold text-white">
                              {entry.itemName}
                              {entry.quantity > 1 ? ` (x${entry.quantity})` : ""}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {[entry.sku, entry.variant].filter(Boolean).join(" · ") || "No SKU"}
                            </div>
                            {entry.claims.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mt-1.5">
                                {entry.claims.map((claim) => {
                                  const cb = getClaimStatusBadge(claim.status);
                                  return (
                                    <span
                                      key={claim.id}
                                      title={formatClaimReasonLabel(claim.reason)}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${cb.classes}`}
                                    >
                                      <span>{claim.rmaNumber}</span>
                                      <span>({cb.label})</span>
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <Link
                              href={`/admin/orders/${encodeURIComponent(entry.orderId)}`}
                              className="font-bold text-white hover:text-[#37baf2] hover:underline inline-flex items-center min-h-[44px]"
                            >
                              #{entry.orderNumber}
                            </Link>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-slate-300">
                            {formatDateShort(entry.purchasedAt)}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-slate-200">
                            {entry.warrantyMonths
                              ? `${entry.warrantyMonths} month${entry.warrantyMonths === 1 ? "" : "s"}`
                              : "Not set"}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-slate-300">
                            {entry.expiresAt ? formatDateShort(entry.expiresAt) : "N/A"}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap ${badge.classes}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${badge.dotColor}`} />
                              <span>{badge.label}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-5 whitespace-nowrap">
                            <span
                              className={
                                entry.status === "active"
                                  ? (entry.daysRemaining ?? 999) <= 30
                                    ? "font-semibold text-amber-300"
                                    : "font-semibold text-emerald-300"
                                  : "text-slate-400"
                              }
                            >
                              {formatRemainingTime(entry)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Order History Table */}
          <section>
            <div className="p-5 border-b border-white/5 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-[#37baf2]" />
              <h3 className="text-sm font-bold text-white uppercase tracking-tight">
                Order History ({data.orders.length})
              </h3>
            </div>

            {data.orders.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-400">
                This customer has no orders yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-white/[0.015]">
                      <th className="py-3.5 px-5">Order ID &amp; Date</th>
                      <th className="py-3.5 px-4">Items</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4">Claims</th>
                      <th className="py-3.5 px-4">Payment</th>
                      <th className="py-3.5 px-4 text-right">Total</th>
                      <th className="py-3.5 px-5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-xs">
                    {data.orders.map((order) => {
                      const badge = getStatusBadge(order.status);
                      return (
                        <tr key={order.id} className="hover:bg-white/[0.02]">
                          <td className="py-3.5 px-5 whitespace-nowrap">
                            <div className="font-bold text-white">
                              #{order.order_number || order.id}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {formatDateShort(order.created_at)}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="space-y-0.5 max-w-[260px]">
                              {order.items.length === 0 ? (
                                <span className="text-slate-400">No items</span>
                              ) : (
                                order.items.slice(0, 3).map((item) => (
                                  <div key={item.id} className="text-slate-200 truncate">
                                    {item.quantity}x {item.item_name}
                                  </div>
                                ))
                              )}
                              {order.items.length > 3 && (
                                <div className="text-[11px] text-slate-400">
                                  +{order.items.length - 3} more item{order.items.length - 3 > 1 ? "s" : ""}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap ${badge.classes}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${badge.dotColor}`} />
                              <span>{badge.label}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {order.claims.length === 0 ? (
                              <span className="text-slate-500">None</span>
                            ) : (
                              <div className="flex flex-col items-start gap-1">
                                {order.claims.map((claim) => {
                                  const cb = getClaimStatusBadge(claim.status);
                                  return (
                                    <span
                                      key={claim.id}
                                      title={formatClaimReasonLabel(claim.reason)}
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${cb.classes}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${cb.dotColor}`} />
                                      <span>{cb.label}</span>
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-white">
                              {order.payment_method || "Midtrans Online"}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {order.paid_at ? `Paid ${formatDateShort(order.paid_at)}` : "Unpaid"}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-right font-bold text-white">
                            {formatRupiah(Number(order.total) || 0)}
                          </td>
                          <td className="py-3.5 px-5 whitespace-nowrap text-right">
                            <Link
                              href={`/admin/orders/${encodeURIComponent(order.id)}`}
                              className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <span>Order Detail</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
