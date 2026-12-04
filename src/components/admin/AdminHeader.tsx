"use client";

import React from "react";
import { AdminThemeToggle } from "./AdminTheme";
import {
  Menu,
  RefreshCw,
  Search,
  Bell,
  Plus,
  ShieldCheck,
  Calendar,
} from "lucide-react";
import { AdminTab } from "./AdminSidebar";

interface AdminHeaderProps {
  activeTab: AdminTab;
  onRefresh: () => void;
  loadingData: boolean;
  onOpenMobileMenu: () => void;
  onQuickAction?: () => void;
  quickActionLabel?: string;
  user: any;
  isSuperAdmin: boolean;
}

const TAB_TITLES: Record<AdminTab, { title: string; subtitle: string }> = {
  overview: {
    title: "Store Overview",
    subtitle: "Real-time revenue, orders velocity, and hardware metrics",
  },
  orders: {
    title: "Order Fulfillment",
    subtitle: "Manage transactions, dispatch couriers, and track delivery status",
  },
  products: {
    title: "Products & Stock",
    subtitle: "",
  },
  purchasing: {
    title: "Purchasing",
    subtitle: "Suppliers, purchase orders, and deliveries",
  },
  promotions: {
    title: "Promotions & Layout",
    subtitle: "Discount codes and homepage content",
  },
  crm: {
    title: "Customer Directory",
    subtitle: "Customer purchasing profiles, lifetime value, and communication logs",
  },
  analytics: {
    title: "Sales Analytics",
    subtitle: "Product margins, revenue breakdowns, and performance reporting",
  },
};

export function AdminHeader({
  activeTab,
  onRefresh,
  loadingData,
  onOpenMobileMenu,
  onQuickAction,
  quickActionLabel,
  user,
  isSuperAdmin,
}: AdminHeaderProps) {
  const currentTabInfo = TAB_TITLES[activeTab] || TAB_TITLES.overview;

  return (
    <header className="sticky top-0 z-30 h-16 bg-[#12141A]/85 backdrop-blur-md border-b border-white/10 px-4 sm:px-6 flex items-center justify-between gap-4">
      {/* Left: Mobile Toggle & Breadcrumbs */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/5 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        <nav aria-label="Breadcrumb" className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-slate-400 font-medium">
            <span className="hover:text-slate-300 transition-colors">Admin</span>
            <span className="text-slate-600 shrink-0" aria-hidden="true">/</span>
            <span aria-current="page" className="text-white font-bold truncate">
              {currentTabInfo.title}
            </span>
          </div>
          <div className="hidden sm:block text-[11px] text-slate-400 truncate">
            {currentTabInfo.subtitle}
          </div>
        </nav>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <AdminThemeToggle />

        {/* Refresh Data Button */}
        <button
          type="button"
          onClick={onRefresh}
          disabled={loadingData}
          title="Refresh Dashboard Data"
          className="p-2 sm:px-3 sm:py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-2 transition-all min-h-[44px] disabled:opacity-50"
          aria-label="Refresh Data"
        >
          <RefreshCw
            className={`w-4 h-4 text-[#37baf2] ${loadingData ? "animate-spin" : ""}`}
          />
          <span className="hidden sm:inline">Refresh</span>
        </button>

        {/* Optional Quick Action Button */}
        {onQuickAction && quickActionLabel && (
          <button
            type="button"
            onClick={onQuickAction}
            className="min-h-[44px] px-3 sm:px-4 py-1.5 rounded-xl bg-[#37baf2] hover:bg-[#52c6f5] text-[#0A0B0E] text-xs font-bold inline-flex items-center gap-1.5 shadow-md shadow-[#37baf2]/20 transition-all active:scale-95"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span className="whitespace-nowrap">{quickActionLabel}</span>
          </button>
        )}
      </div>
    </header>
  );
}
export default AdminHeader;
