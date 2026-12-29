"use client";

import React, { useState, useMemo, useEffect } from "react";
import {
  Users,
  Search,
  X,
  MessageSquare,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { CustomerProfileRow } from "@/lib/db/types";
import { formatRupiah } from "@/lib/utils/currency";
import { type usePagedCollection } from "@/components/ui/CollectionPager";

interface FluxCrmTabProps {
  customers: CustomerProfileRow[];
  orders: any[];
  pagination?: Pick<ReturnType<typeof usePagedCollection>, "meta" | "query" | "setQuery" | "loading" | "error">;
  onInspectCustomer: (customer: CustomerProfileRow) => void;
}

function normalizeWhatsappNumber(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^0-9]/g, "").replace(/^0/, "62").replace(/^8/, "628");
  return /^62\d{8,13}$/.test(digits) ? digits : null;
}

export function FluxCrmTab({
  customers,
  orders,
  pagination,
  onInspectCustomer,
}: FluxCrmTabProps) {
  const [searchTerm, setSearchTerm] = useState(pagination?.query.search || "");
  const [tierFilter, setTierFilter] = useState<"all" | "vip" | "core" | "standard">("all");
  const [sortBy, setSortBy] = useState<"spend-desc" | "orders-desc" | "name-asc">("spend-desc");

  useEffect(() => {
    if (!pagination) return;
    const trimmed = searchTerm.trim();
    if (trimmed === (pagination.query.search || "")) return;
    const timer = window.setTimeout(() => {
      pagination.setQuery({ ...pagination.query, page: 1, search: trimmed });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchTerm, pagination]);

  const customerStats = useMemo(() => {
    return customers.map((c) => {
      const cOrders = orders.filter((o) => {
        const oCustomerId = o.customer_id || o.user_id || o.userId;
        const oEmail = (o.customer_email || o.user?.email || "").toLowerCase();
        const cEmail = (c.email || "").toLowerCase();
        return (oCustomerId && oCustomerId === c.id) || (oEmail && cEmail && oEmail === cEmail);
      });

      const computedOrderSpend = cOrders.reduce(
        (sum, o) => sum + (Number(o.total ?? o.total_amount ?? o.totalPrice) || 0),
        0
      );
      const totalSpent = Number(c.total_spent) || computedOrderSpend;
      const orderCount = Number((c as any).order_count) || c.total_orders || cOrders.length;

      let tier: "vip" | "core" | "standard" = "standard";
      if (totalSpent >= 50000000) tier = "vip";
      else if (totalSpent >= 20000000) tier = "core";

      return {
        ...c,
        calculatedSpent: totalSpent,
        calculatedOrderCount: orderCount,
        tier,
      };
    });
  }, [customers, orders]);

  const filteredCustomers = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return customerStats
      .filter((c) => {
        if (tierFilter !== "all" && c.tier !== tierFilter) return false;
        if (q) {
          const name = (c.full_name || "").toLowerCase();
          const email = (c.email || "").toLowerCase();
          const phone = (c.phone || "").toLowerCase();
          const city = (c.city || "").toLowerCase();
          if (!name.includes(q) && !email.includes(q) && !phone.includes(q) && !city.includes(q)) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "spend-desc") return b.calculatedSpent - a.calculatedSpent;
        if (sortBy === "orders-desc") return b.calculatedOrderCount - a.calculatedOrderCount;
        return (a.full_name || "").localeCompare(b.full_name || "");
      });
  }, [customerStats, tierFilter, searchTerm, sortBy]);

  return (
    <div className="space-y-6 flux-animate-fade flux-animate-slide-up">
      {/* Unified Filter & Search Container */}
      <div className="bg-[#12141A] rounded-2xl border border-white/10 p-5 shadow-xl space-y-4">
        <div role="group" aria-label="Customer tier filters" className="flex flex-wrap items-center gap-2 border-b border-white/5 pb-4">
          {[
            { id: "all", label: "All Customers", count: customerStats.length },
            { id: "vip", label: "VIP Enthusiasts (> 50M)", count: customerStats.filter((c) => c.tier === "vip").length },
            { id: "core", label: "Core Builders (> 20M)", count: customerStats.filter((c) => c.tier === "core").length },
            { id: "standard", label: "Standard Customers", count: customerStats.filter((c) => c.tier === "standard").length },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={tierFilter === tab.id}
              onClick={() => setTierFilter(tab.id as any)}
              className={`min-h-[44px] px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-all cursor-pointer ${
                tierFilter === tab.id
                  ? "bg-[#37baf2] text-[#0A0B0E] font-bold shadow-md shadow-[#37baf2]/20"
                  : "bg-white/5 hover:bg-white/10 text-slate-300 border border-white/5"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                  tierFilter === tab.id
                    ? "bg-[#0A0B0E]/20 text-[#0A0B0E]"
                    : "bg-white/10 text-slate-400"
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}

          {pagination && (
            <nav
              aria-label="Customer pages (top)"
              className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-2.5 min-h-[44px] text-xs text-slate-300"
            >
              <span className="whitespace-nowrap px-1">
                Page <strong className="text-white">{pagination.meta.page}</strong> of{" "}
                <strong className="text-white">{pagination.meta.totalPages}</strong>
                <span className="hidden sm:inline text-slate-400">
                  {" "}· {pagination.meta.total} results
                </span>
              </span>
              <button
                type="button"
                aria-label="Previous page"
                disabled={pagination.loading || pagination.meta.page <= 1}
                onClick={() => pagination.setQuery({ ...pagination.query, page: pagination.meta.page - 1 })}
                className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-white/10 text-slate-200 disabled:opacity-35 inline-flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Next page"
                disabled={
                  pagination.loading ||
                  pagination.meta.page >= pagination.meta.totalPages ||
                  pagination.meta.page >= 10000
                }
                onClick={() => pagination.setQuery({ ...pagination.query, page: pagination.meta.page + 1 })}
                className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-white/10 text-slate-200 disabled:opacity-35 inline-flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </nav>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && pagination) {
                  e.preventDefault();
                  pagination.setQuery({ ...pagination.query, page: 1, search: searchTerm.trim() });
                }
              }}
              placeholder="Search by name, email, phone, or city..."
              className="w-full min-h-[44px] pl-10 pr-9 py-2 text-xs bg-white/5 border border-white/10 rounded-xl text-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#37baf2] focus:border-[#37baf2] transition-all"
            />
            {searchTerm && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchTerm("");
                  if (pagination) {
                    pagination.setQuery({ ...pagination.query, page: 1, search: "" });
                  }
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-400 shrink-0">
            <span>Sort by:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="min-h-[44px] px-3 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-[#37baf2]"
            >
              <option value="spend-desc" className="bg-[#12141A]">Highest Spend</option>
              <option value="orders-desc" className="bg-[#12141A]">Most Orders</option>
              <option value="name-asc" className="bg-[#12141A]">Name (A-Z)</option>
            </select>
          </label>
        </div>
        {pagination?.error && (
          <p role="alert" className="text-xs text-rose-300">
            {pagination.error}
          </p>
        )}
      </div>

      {/* Dense Scannable Table (matches Orders & Issues tabs) */}
      <div className="bg-[#12141A] rounded-2xl border border-white/10 shadow-xl overflow-hidden">
        {filteredCustomers.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <Users className="w-8 h-8 text-slate-500 mx-auto" />
            <p className="text-sm font-semibold text-slate-300">
              No customers found matching the criteria.
            </p>
            {(tierFilter !== "all" || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setTierFilter("all");
                  setSearchTerm("");
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white inline-flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/5 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-white/[0.015]">
                  <th className="py-3.5 px-5">Customer</th>
                  <th className="py-3.5 px-4">Phone</th>
                  <th className="py-3.5 px-4">Location</th>
                  <th className="py-3.5 px-4">Tier</th>
                  <th className="py-3.5 px-4">Orders</th>
                  <th className="py-3.5 px-4 text-right">Lifetime Spend</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-xs">
                {filteredCustomers.map((cust) => {
                  const isVip = cust.tier === "vip";
                  const isCore = cust.tier === "core";
                  const waDigits = normalizeWhatsappNumber(cust.phone);

                  return (
                    <tr
                      key={cust.id}
                      onClick={() => onInspectCustomer(cust)}
                      className="hover:bg-white/[0.03] transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-3 min-w-[200px]">
                          <div className="w-9 h-9 rounded-lg bg-[#37baf2]/15 border border-[#37baf2]/30 text-[#37baf2] flex items-center justify-center font-bold text-xs shrink-0">
                            {cust.full_name ? cust.full_name.charAt(0).toUpperCase() : "C"}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-white truncate">
                              {cust.full_name || "Customer"}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {cust.email || "No email"}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap text-slate-300">
                        {cust.phone || "No phone"}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap text-slate-300">
                        {[cust.city, cust.province].filter(Boolean).join(", ") || "Indonesia"}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap ${
                            isVip
                              ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                              : isCore
                              ? "bg-[#37baf2]/15 text-[#37baf2] border-[#37baf2]/30"
                              : "bg-white/5 text-slate-300 border-white/15"
                          }`}
                        >
                          {isVip ? "VIP" : isCore ? "Core" : "Standard"}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap text-slate-200 font-semibold">
                        {cust.calculatedOrderCount} {cust.calculatedOrderCount === 1 ? "Order" : "Orders"}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap text-right font-bold text-white">
                        {formatRupiah(cust.calculatedSpent)}
                      </td>

                      <td className="py-3.5 px-5 whitespace-nowrap text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {waDigits && (
                            <a
                              href={`https://wa.me/${waDigits}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="min-h-[44px] min-w-[44px] rounded-xl text-emerald-400 hover:bg-emerald-500/10 inline-flex items-center justify-center transition-colors"
                              title="Chat on WhatsApp"
                              aria-label={`Message ${cust.full_name} on WhatsApp`}
                            >
                              <MessageSquare className="w-4 h-4" />
                            </a>
                          )}

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectCustomer(cust);
                            }}
                            className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                            aria-label={`Open profile for ${cust.full_name}`}
                          >
                            <span>View Profile</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pagination && (
          <nav
            aria-label="Customer pages"
            className="border-t border-white/5 px-5 py-3 bg-white/[0.015] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300"
          >
            <span role="status">
              Page <strong className="text-white">{pagination.meta.page}</strong> of{" "}
              <strong className="text-white">{pagination.meta.totalPages}</strong> ·{" "}
              {pagination.meta.total} results
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.loading || pagination.meta.page <= 1}
                onClick={() => pagination.setQuery({ ...pagination.query, page: pagination.meta.page - 1 })}
                className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5 disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={
                  pagination.loading ||
                  pagination.meta.page >= pagination.meta.totalPages ||
                  pagination.meta.page >= 10000
                }
                onClick={() => pagination.setQuery({ ...pagination.query, page: pagination.meta.page + 1 })}
                className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5 disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </nav>
        )}
      </div>
    </div>
  );
}

export default FluxCrmTab;
