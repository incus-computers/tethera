"use client";

import React from "react";
import { IncusLogo } from "@/components/navigation/IncusLogo";
import Link from "next/link";
import Image from "next/image";
import { canManagePurchases } from "@/lib/purchasing/types";
import {
  LayoutDashboard,
  ShoppingBag,
  ClipboardList,
  Package,
  Sparkles,
  Users,
  TrendingUp,
  Store,
  Cpu,
  LogOut,
  ChevronRight,
  ShieldCheck,
  X,
  ExternalLink,
  AlertTriangle,
  Activity,
} from "lucide-react";

export type AdminTab = "overview" | "orders" | "products" | "purchasing" | "promotions" | "issues" | "crm" | "analytics" | "operations";

interface AdminSidebarProps {
  activeTab: AdminTab;
  setActiveTab: (tab: AdminTab) => void;
  pendingOrdersCount: number;
  lowStockCount: number;
  issuesCount?: number;
  user: any;
  isSuperAdmin: boolean;
  onLogout: () => void;
  isMobileOpen: boolean;
  setIsMobileOpen: (open: boolean) => void;
}

interface NavItem {
  id: AdminTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  badgeColor?: string;
  superAdminOnly?: boolean;
}

interface NavGroup {
  group: string;
  items: NavItem[];
}

export function AdminSidebar({
  activeTab,
  setActiveTab,
  pendingOrdersCount,
  lowStockCount,
  issuesCount = 0,
  user,
  isSuperAdmin,
  onLogout,
  isMobileOpen,
  setIsMobileOpen,
}: AdminSidebarProps) {
  const navItems: NavGroup[] = [
    {
      group: "Main",
      items: [
        {
          id: "overview" as AdminTab,
          label: "Overview",
          icon: LayoutDashboard,
        },
      ],
    },
    {
      group: "Store Management",
      items: [
        {
          id: "orders" as AdminTab,
          label: "Orders",
          icon: ShoppingBag,
          badge: pendingOrdersCount > 0 ? String(pendingOrdersCount) : undefined,
          badgeColor: "bg-[#37baf2]/20 text-[#37baf2] border-[#37baf2]/40",
        },
        {
          id: "products" as AdminTab,
          label: "Products & Stock",
          icon: Package,
          badge: lowStockCount > 0 ? `${lowStockCount} low` : undefined,
          badgeColor: "bg-amber-500/20 text-amber-400 border-amber-500/30",
        },
        {
          id: "purchasing",
          label: "Purchasing",
          icon: ClipboardList,
        },
        {
          id: "promotions" as AdminTab,
          label: "Promotions & Layout",
          icon: Sparkles,
          superAdminOnly: true,
        },
      ],
    },
    {
      group: "Issues & Refunds",
      items: [
        {
          id: "issues" as AdminTab,
          label: "Issues & Refunds",
          icon: AlertTriangle,
          badge: issuesCount > 0 ? String(issuesCount) : undefined,
          badgeColor: "bg-rose-500/20 text-rose-300 border-rose-500/30",
        },
      ],
    },
    {
      group: "Customer & Growth",
      items: [
        {
          id: "crm" as AdminTab,
          label: "Customer Directory",
          icon: Users,
        },
        {
          id: "analytics" as AdminTab,
          label: "Sales Analytics",
          icon: TrendingUp,
        },
      ],
    },
    {
      group: "System",
      items: [
        {
          id: "operations" as AdminTab,
          label: "System & Operations",
          icon: Activity,
          superAdminOnly: true,
        },
      ],
    },
  ];

  const sidebarContent = (
    <div className="flex flex-col h-full w-full bg-[#12141A] text-slate-100 select-none">
      {/* Brand Header */}
      <div className="border-b border-white/10 p-4">
        <div className="flex items-center justify-between gap-2">
          <Link href="/admin" aria-label="Incus Computers Admin Panel" className="flex min-h-[44px] min-w-0 items-center gap-3">
            <IncusLogo className="admin-brand-logo h-8 w-auto shrink-0" />
            <span className="whitespace-nowrap text-sm font-semibold text-slate-300">Admin Panel</span>
          </Link>
          <button type="button" onClick={() => setIsMobileOpen(false)}
            className="lg:hidden flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            aria-label="Close sidebar menu"><X className="h-5 w-5" /></button>
        </div>
      {/* Signed-in user */}
      <div className="mt-3">
        <div className="p-2 rounded-xl bg-white/5 border border-white/5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg admin-avatar border border-[#37baf2]/40 flex items-center justify-center font-bold text-xs shrink-0">
              {user?.name ? user.name.charAt(0).toUpperCase() : "A"}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate leading-tight">
                {user?.name || "Administrator"}
              </div>
              <div className="text-[10px] text-slate-400 truncate flex items-center gap-1">
                {isSuperAdmin && <ShieldCheck className="w-3 h-3 text-[#37baf2] shrink-0" />}
                <span>{isSuperAdmin ? "Super Admin" : "Staff"}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            title="Log Out"
            className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
            aria-label="Log Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
      </div>

      {/* Navigation Groups */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {navItems.map((group) => {
          const visibleItems = group.items.filter(
            (item) => (!item.superAdminOnly || isSuperAdmin) && (item.id !== "purchasing" || canManagePurchases(user?.role))
          );
          if (visibleItems.length === 0) return null;

          return (
            <div key={group.group} className="space-y-1.5">
              <div className="px-3 text-[10px] font-black uppercase tracking-wider text-slate-400">
                {group.group}
              </div>
              <div className="space-y-1">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setIsMobileOpen(false);
                      }}
                      className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-all duration-200 group text-left ${
                        isActive
                          ? "bg-[#37baf2] text-[#0A0B0E] shadow-md shadow-[#37baf2]/25 font-bold"
                          : "text-slate-300 hover:text-white hover:bg-white/5"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                            isActive ? "text-[#0A0B0E]" : "text-slate-400 group-hover:text-[#37baf2]"
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </div>

                      {item.badge && (
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            isActive
                              ? "bg-[#0A0B0E]/20 text-[#0A0B0E] border-transparent"
                              : item.badgeColor || "bg-white/10 text-slate-300 border-white/10"
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {/* Shortcuts Section */}
        <div className="space-y-1.5 pt-2 border-t border-white/5">
          <div className="px-3 text-[10px] font-black uppercase tracking-wider text-slate-400">
            Storefront Shortcuts
          </div>
          <div className="space-y-1">
            <Link
              href="/"
              target="_blank"
              className="w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white hover:bg-white/5 flex items-center justify-between transition-colors group"
            >
              <div className="flex items-center gap-3">
                <Store className="w-4 h-4 text-slate-400 group-hover:text-emerald-400 transition-colors" />
                <span>Customer Storefront</span>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-slate-500 group-hover:text-white transition-colors" />
            </Link>

            <Link
              href="/builder"
              target="_blank"
              className="w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white hover:bg-white/5 flex items-center justify-between transition-colors group"
            >
              <div className="flex items-center gap-3">
                <Cpu className="w-4 h-4 text-slate-400 group-hover:text-[#37baf2] transition-colors" />
                <span>Custom PC Builder</span>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-slate-500 group-hover:text-white transition-colors" />
            </Link>
          </div>
        </div>
      </div>

    </div>
  );

  return (
    <>
      {/* Desktop Fixed Left Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 h-screen sticky top-0 bg-[#12141A] border-r border-white/10 z-40">
        {sidebarContent}
      </aside>

      {/* Mobile Backdrop & Drawer */}
      {isMobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm transition-opacity"
            onClick={() => setIsMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10 shadow-2xl border-r border-white/10">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
export default AdminSidebar;
