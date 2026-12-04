"use client";
import { IncusLogo } from "@/components/navigation/IncusLogo";
import { usePagedCollection, CollectionControls } from "@/components/ui/CollectionPager";
import { MEDIA_ACCEPT } from "@/lib/media/policy";

import { BackgroundJobsPanel } from "@/components/admin/BackgroundJobsPanel";
import { OperationsPanel } from "@/components/admin/OperationsPanel";
import React, { useState, useEffect, useMemo } from "react";
import { readPromotionCreation } from "@/lib/admin/promotionInput";
import Image from "next/image";
import Link from "next/link";
import {
  ShieldCheck,
  Crown,
  Lock,
  LogOut,
  Package,
  Truck,
  Layers,
  Tag,
  Users,
  Search,
  Plus,
  Trash2,
  Edit3,
  CheckCircle2,
  AlertCircle,
  Clock,
  ExternalLink,
  ChevronRight,
  RefreshCw,
  Eye,
  X,
  Sparkles,
  MapPin,
  Phone,
  Mail,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Ban,
  FileText,
  Image as ImageIcon,
  ShoppingBag,
  Calendar,
  Compass,
  Share2,
  TrendingUp,
  BarChart3,
  DollarSign,
  Percent,
  ArrowUpDown,
  RotateCcw,
  SlidersHorizontal,
  ChevronUp,
  ChevronDown,
  Bell,
  AlertTriangle,
  ArrowLeftRight,
  GripVertical,
  ChevronLeft,
  Cpu,
  Store,
  MessageSquare,
} from "lucide-react";
import { useAdminStore } from "@/lib/store/useAdminStore";
import { formatRupiah } from "@/lib/utils/currency";
import { Product, Order, Promotion, DynamicBannerSlide, CustomerProfileRow } from "@/lib/db/types";
import { AdminProductCreator } from "@/components/admin/AdminProductEditor";
import { OrderDispatchDialog, type DispatchOrder } from "@/components/admin/OrderDispatchDialog";
import { PurchasingPanel } from "@/components/admin/PurchasingPanel";
import { canManagePurchases } from "@/lib/purchasing/types";
import {
  HomepageModuleItem,
  CustomPcHeroConfig,
  DEFAULT_HOMEPAGE_MODULES,
  DEFAULT_CUSTOM_PC_HERO,
  DEFAULT_FEATURED_PREBUILT_IDS,
} from "@/lib/data/homepageConfig";
import { PREBUILT_SYSTEMS } from "@/lib/data/mockHardware";
import { AdminSidebar, AdminTab } from "@/components/admin/AdminSidebar";
import { AdminThemeToggle } from "@/components/admin/AdminTheme";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { FluxOverviewTab } from "@/components/admin/FluxOverviewTab";
import { FluxOrdersTab } from "@/components/admin/FluxOrdersTab";
import { FluxProductsTab } from "@/components/admin/FluxProductsTab";
import { FluxPromotionsTab } from "@/components/admin/FluxPromotionsTab";
import { CreateDiscountCodeDialog } from "@/components/admin/CreateDiscountCodeDialog";
import { FluxCrmTab } from "@/components/admin/FluxCrmTab";
import { FluxAnalyticsTab } from "@/components/admin/FluxAnalyticsTab";
import { FluxOrderDrawer } from "@/components/admin/FluxOrderDrawer";
import { FluxCustomerDrawer } from "@/components/admin/FluxCustomerDrawer";

import { HARDWARE_CATEGORIES } from "@/lib/data/adminHardwareCategories";

export default function AdminPortalPage() {
  const { user, token, isAuthenticated, isSuperAdmin, isLoading, error, login, logout, initSession } =
    useAdminStore();

  // Navigation State
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  const [openHomepageBanners, setOpenHomepageBanners] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const tab = query.get("tab");
    if (tab === "products" || tab === "orders") setActiveTab(tab);
    if (tab === "promotions" && isSuperAdmin) {
      setOpenHomepageBanners(query.get("view") === "banners");
      setActiveTab(tab);
    }
  }, [isSuperAdmin]);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [selectedOrderForDrawer, setSelectedOrderForDrawer] = useState<any | null>(null);
  const [selectedCustomerForDrawer, setSelectedCustomerForDrawer] = useState<CustomerProfileRow | null>(null);

  // Login Form State
  const [loginIdentifier, setLoginIdentifier] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [demoAccess, setDemoAccess] = useState<{demo:boolean;password:string;admins:{role:string;email:string}[]}|null>(null);
  useEffect(() => { fetch("/api/auth/environment").then(r=>r.json()).then(d=>setDemoAccess(d.demo?d:null)).catch(()=>{}); }, []);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Data Collections State
  const orderPage = usePagedCollection("/api/admin/orders", "orders", isAuthenticated);
  const {rows:orders,setRows:setOrders}=orderPage;
  const [showCompletedOrders, setShowCompletedOrders] = useState(false);
  // The API's delivered group includes both completed deliveries and collected pickups.
  const completedOrderPage = usePagedCollection(
    "/api/admin/orders?status=delivered",
    "orders",
    isAuthenticated && activeTab === "orders" && showCompletedOrders,
  );
  const productPage = usePagedCollection("/api/admin/products", "products", isAuthenticated);
  const { rows: products } = productPage;
  const stockPage = usePagedCollection("/api/admin/products?view=stock", "products", isAuthenticated && activeTab === "products");
  const refreshProductPages = async () => { await Promise.all([productPage.reload(), stockPage.reload()]); };
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [banners, setBanners] = useState<DynamicBannerSlide[]>([]);
  const customerPage = usePagedCollection<CustomerProfileRow>("/api/admin/customers", "customers", isAuthenticated);
  const {rows:customers,setRows:setCustomers,stats:crmStats}=customerPage;

  const [loadingData, setLoadingData] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Modals State
  const [newProductModalOpen, setNewProductModalOpen] = useState(false);

  const [dispatchModalOrder, setDispatchModalOrder] = useState<DispatchOrder | null>(null);
  const [demoShipping,setDemoShipping]=useState(false);
  useEffect(()=>{fetch("/api/auth/environment").then(r=>r.json()).then(d=>setDemoShipping(d.demo===true)).catch(()=>{});},[]);
  const [simulatingWebhookOrderId, setSimulatingWebhookOrderId] = useState<string | null>(null);
  const [activeWebhookMenuOrderId, setActiveWebhookMenuOrderId] = useState<string | null>(null);

  // Reject Order Modal State
  const [rejectModalOrder, setRejectModalOrder] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState("Out of stock in warehouse");
  const [customRejectReason, setCustomRejectReason] = useState("");
  const [rejectingSubmitting, setRejectingSubmitting] = useState(false);

  // Promotions & Banners Modal State
  const [newPromoModalOpen, setNewPromoModalOpen] = useState(false);
  // Filters
  const [productSearch, setProductSearch] = useState("");
  const [productCategoryFilter, setProductCategoryFilter] = useState("all");
  const [newImageUrlInput, setNewImageUrlInput] = useState("");

  // Customer Management & Inspection State
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerProfileRow | null>(null);
  const [customerSearchTerm, setCustomerSearchTerm] = useState("");
  const [customerSegmentFilter, setCustomerSegmentFilter] = useState<string>("all");
  const [customerOptInOnly, setCustomerOptInOnly] = useState(false);


  // Homepage Modules, Custom PC Hero & Featured Prebuilts State
  const [homepageModules, setHomepageModules] = useState<HomepageModuleItem[]>(DEFAULT_HOMEPAGE_MODULES);
  const [customPcHeroConfig, setCustomPcHeroConfig] = useState<CustomPcHeroConfig>(DEFAULT_CUSTOM_PC_HERO);
  const [featuredPrebuiltIds, setFeaturedPrebuiltIds] = useState<string[]>(DEFAULT_FEATURED_PREBUILT_IDS);
  const [savingModules, setSavingModules] = useState(false);
  const [savingCustomPcHero, setSavingCustomPcHero] = useState(false);
  const [savingFeaturedPrebuilts, setSavingFeaturedPrebuilts] = useState(false);

  // Draggable Table & Sales Analytics State
  const DEFAULT_ANALYTICS_COL_WIDTHS: Record<string, number> = {
    product: 260,
    sku: 120,
    category: 130,
    price: 130,
    cost: 120,
    unitsWeek: 105,
    unitsLifetime: 105,
    revWeek: 140,
    profitWeek: 140,
    margin: 95,
    stock: 110,
    actions: 125,
  };

  const [colWidths, setColWidths] = useState<Record<string, number>>(DEFAULT_ANALYTICS_COL_WIDTHS);
  const [isResizing, setIsResizing] = useState(false);
  const [analyticsSearch, setAnalyticsSearch] = useState("");
  const [analyticsCategoryFilter, setAnalyticsCategoryFilter] = useState("all");
  const [analyticsSortBy, setAnalyticsSortBy] = useState<string>("weeklyGrossProfit");
  const [analyticsSortOrder, setAnalyticsSortOrder] = useState<"desc" | "asc">("desc");
  const [analyticsTimeframe, setAnalyticsTimeframe] = useState<"7d" | "30d" | "all">("7d");
  const [selectedItemAnalytics, setSelectedItemAnalytics] = useState<any | null>(null);

  // Column Resizing Handler
  const handleColResizeStart = (colKey: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startWidth = colWidths[colKey] || 120;
    setIsResizing(true);

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const nextWidth = Math.max(65, Math.min(650, startWidth + delta));
      setColWidths((prev) => ({
        ...prev,
        [colKey]: nextWidth,
      }));
    };

    const onMouseUp = () => {
      setIsResizing(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const resetColWidths = () => {
    setColWidths(DEFAULT_ANALYTICS_COL_WIDTHS);
    showToast("Table column widths reset to default.");
  };

  // Product Catalog: Resizable & Arrangeable Table State
  const DEFAULT_PRODUCT_COL_WIDTHS: Record<string, number> = {
    product: 280,
    category: 140,
    sku: 140,
    price: 150,
    stock_on_hand: 120,
    stock_available: 120,
    pictures: 100,
    actions: 160,
  };

  const DEFAULT_PRODUCT_COL_ORDER = [
    "product",
    "category",
    "sku",
    "price",
    "stock_on_hand",
    "stock_available",
    "pictures",
    "actions",
  ];

  const PRODUCT_COL_LABELS: Record<string, string> = {
    product: "Hardware Product",
    category: "Category",
    sku: "SKU / Brand",
    price: "Retail Price",
    stock_on_hand: "Stock on Hand",
    stock_available: "Available",
    pictures: "Pictures",
    actions: "Actions",
  };

  const [productColWidths, setProductColWidths] = useState<Record<string, number>>(DEFAULT_PRODUCT_COL_WIDTHS);
  const [productColOrder, setProductColOrder] = useState<string[]>(DEFAULT_PRODUCT_COL_ORDER);
  const [isProductResizing, setIsProductResizing] = useState(false);
  const [draggedProductCol, setDraggedProductCol] = useState<string | null>(null);
  const [dragOverProductCol, setDragOverProductCol] = useState<string | null>(null);
  const [productLowStockFilter, setProductLowStockFilter] = useState(false);

  // Column Resizing Handler for Product Catalog
  const handleProductColResizeStart = (colKey: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startWidth = productColWidths[colKey] || 120;
    setIsProductResizing(true);

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const nextWidth = Math.max(65, Math.min(650, startWidth + delta));
      setProductColWidths((prev) => ({
        ...prev,
        [colKey]: nextWidth,
      }));
    };

    const onMouseUp = () => {
      setIsProductResizing(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  // Column Reordering Handlers for Product Catalog
  const moveProductCol = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= productColOrder.length) return;
    const next = [...productColOrder];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    setProductColOrder(next);
  };

  const handleProductColDragStart = (colKey: string, e: React.DragEvent) => {
    setDraggedProductCol(colKey);
    e.dataTransfer.setData("text/plain", colKey);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleProductColDragOver = (colKey: string, e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverProductCol !== colKey) {
      setDragOverProductCol(colKey);
    }
  };

  const handleProductColDrop = (targetColKey: string, e: React.DragEvent) => {
    e.preventDefault();
    const sourceColKey = draggedProductCol || e.dataTransfer.getData("text/plain");
    if (sourceColKey && sourceColKey !== targetColKey) {
      const fromIndex = productColOrder.indexOf(sourceColKey);
      const toIndex = productColOrder.indexOf(targetColKey);
      if (fromIndex !== -1 && toIndex !== -1) {
        moveProductCol(fromIndex, toIndex);
        showToast(`Column reordered: '${PRODUCT_COL_LABELS[sourceColKey] || sourceColKey}' moved.`);
      }
    }
    setDraggedProductCol(null);
    setDragOverProductCol(null);
  };

  const resetProductTableLayout = () => {
    setProductColWidths(DEFAULT_PRODUCT_COL_WIDTHS);
    setProductColOrder(DEFAULT_PRODUCT_COL_ORDER);
    showToast("Product Catalog table columns and widths reset to default.");
  };

  // Actionable Notifications Bar State
  const [notificationsExpanded, setNotificationsExpanded] = useState(false);
  const [notificationsDismissed, setNotificationsDismissed] = useState(false);

  const notificationsData = useMemo(() => {
    const unfulfilledOrders = orders.filter((o) =>
      ["order_received", "order_accepted", "finding_stock", "finding_courier", "ready_for_pickup"].includes(o.status)
    );

    const newOrders = orders.filter((o) => o.status === "order_received");
    const findingCourierOrders = orders.filter((o) => o.status === "finding_courier");
    const readyForPickupOrders = orders.filter((o) => o.status === "ready_for_pickup");

    const lowStockProducts = products.filter((p) => {
      const avail = p.stock_available !== undefined ? p.stock_available : p.stock_on_hand;
      return avail > 0 && avail <= 3;
    });

    const outOfStockProducts = products.filter((p) => {
      const avail = p.stock_available !== undefined ? p.stock_available : p.stock_on_hand;
      return avail <= 0;
    });

    const totalActionCount = unfulfilledOrders.length + lowStockProducts.length + outOfStockProducts.length;

    return {
      unfulfilledOrders,
      newOrders,
      findingCourierOrders,
      readyForPickupOrders,
      lowStockProducts,
      outOfStockProducts,
      totalActionCount,
    };
  }, [orders, products]);

  // Analytics & Profit Intelligence Calculation Engine
  const analyticsData = useMemo(() => {
    const now = new Date();
    const ms7d = 7 * 24 * 60 * 60 * 1000;
    const ms14d = 14 * 24 * 60 * 60 * 1000;

    const t7d = now.getTime() - ms7d;
    const t14d = now.getTime() - ms14d;

    // Filter out cancelled orders for sales computations
    const validOrders = orders.filter((o) => o.status !== "cancelled");

    // Orders in last 7 days vs previous 7 days
    const orders7d = validOrders.filter((o) => new Date(o.created_at).getTime() >= t7d);
    const ordersPrev7d = validOrders.filter((o) => {
      const t = new Date(o.created_at).getTime();
      return t >= t14d && t < t7d;
    });

    const calcOrderEconomics = (ord: any) => {
      let rev = 0;
      let profit = 0;
      let units = 0;
      if (ord.items && Array.isArray(ord.items) && ord.items.length > 0) {
        for (const it of ord.items) {
          const qty = it.quantity || 1;
          const uPrice = it.unit_price || it.product?.retail_price || 0;
          const uCost =
            it.product?.cost_price ??
            (it.product?.retail_price ? Math.round(it.product.retail_price * 0.82) : Math.round(uPrice * 0.82));
          rev += uPrice * qty;
          profit += (uPrice - uCost) * qty;
          units += qty;
        }
      } else {
        rev = ord.total || ord.subtotal || 0;
        profit = Math.round(rev * 0.18);
        units = 1;
      }
      return { rev, profit, units };
    };

    // Weekly aggregate (last 7 days)
    let weeklySales = 0;
    let weeklyGrossProfit = 0;
    let weeklyUnits = 0;
    for (const o of orders7d) {
      const { rev, profit, units } = calcOrderEconomics(o);
      weeklySales += rev;
      weeklyGrossProfit += profit;
      weeklyUnits += units;
    }

    // Previous 7 days aggregate for comparison
    let prevWeeklySales = 0;
    let prevWeeklyGrossProfit = 0;
    for (const o of ordersPrev7d) {
      const { rev, profit } = calcOrderEconomics(o);
      prevWeeklySales += rev;
      prevWeeklyGrossProfit += profit;
    }

    const weeklyOrdersCount = orders7d.length;
    const weeklyAov = weeklyOrdersCount > 0 ? Math.round(weeklySales / weeklyOrdersCount) : 0;
    const weeklyMarginPct = weeklySales > 0 ? Math.round((weeklyGrossProfit / weeklySales) * 100) : 18;

    const salesGrowthPct =
      prevWeeklySales > 0 ? Math.round(((weeklySales - prevWeeklySales) / prevWeeklySales) * 100) : 0;
    const profitGrowthPct =
      prevWeeklyGrossProfit > 0
        ? Math.round(((weeklyGrossProfit - prevWeeklyGrossProfit) / prevWeeklyGrossProfit) * 100)
        : 0;

    // Lifetime totals
    let lifetimeSales = 0;
    let lifetimeGrossProfit = 0;
    let lifetimeUnits = 0;
    for (const o of validOrders) {
      const { rev, profit, units } = calcOrderEconomics(o);
      lifetimeSales += rev;
      lifetimeGrossProfit += profit;
      lifetimeUnits += units;
    }

    // 7-Day Day-by-Day Series
    const daysMap: Record<
      string,
      { dateStr: string; label: string; revenue: number; profit: number; orders: number; units: number }
    > = {};
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().split("T")[0];
      const dayName =
        i === 0
          ? "Today"
          : i === 1
          ? "Yesterday"
          : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
      daysMap[key] = {
        dateStr: key,
        label: dayName,
        revenue: 0,
        profit: 0,
        orders: 0,
        units: 0,
      };
    }

    for (const o of orders7d) {
      const key = new Date(o.created_at).toISOString().split("T")[0];
      if (daysMap[key]) {
        const { rev, profit, units } = calcOrderEconomics(o);
        daysMap[key].revenue += rev;
        daysMap[key].profit += profit;
        daysMap[key].orders += 1;
        daysMap[key].units += units;
      }
    }

    const dailyBreakdown = Object.values(daysMap);

    // Per-Product Aggregations
    const productSalesMap: Record<
      string,
      {
        weeklyUnits: number;
        weeklyRevenue: number;
        weeklyProfit: number;
        lifetimeUnits: number;
        lifetimeRevenue: number;
        lifetimeProfit: number;
        orders: Array<{ order: any; item: any; unitCost: number; unitProfit: number }>;
        dailySales7D: Record<string, { units: number; revenue: number; profit: number }>;
      }
    > = {};

    for (const p of products) {
      const dailyInit: Record<string, { units: number; revenue: number; profit: number }> = {};
      for (const d of dailyBreakdown) {
        dailyInit[d.dateStr] = { units: 0, revenue: 0, profit: 0 };
      }
      productSalesMap[p.id] = {
        weeklyUnits: 0,
        weeklyRevenue: 0,
        weeklyProfit: 0,
        lifetimeUnits: 0,
        lifetimeRevenue: 0,
        lifetimeProfit: 0,
        orders: [],
        dailySales7D: dailyInit,
      };
    }

    for (const o of validOrders) {
      const is7d = new Date(o.created_at).getTime() >= t7d;
      const dateKey = new Date(o.created_at).toISOString().split("T")[0];

      if (o.items && Array.isArray(o.items)) {
        for (const it of o.items) {
          const prodId = it.product_id;
          if (!prodId) continue;

          if (!productSalesMap[prodId]) {
            const dailyInit: Record<string, { units: number; revenue: number; profit: number }> = {};
            for (const d of dailyBreakdown) {
              dailyInit[d.dateStr] = { units: 0, revenue: 0, profit: 0 };
            }
            productSalesMap[prodId] = {
              weeklyUnits: 0,
              weeklyRevenue: 0,
              weeklyProfit: 0,
              lifetimeUnits: 0,
              lifetimeRevenue: 0,
              lifetimeProfit: 0,
              orders: [],
              dailySales7D: dailyInit,
            };
          }

          const qty = it.quantity || 1;
          const uPrice = it.unit_price || it.product?.retail_price || 0;
          const uCost =
            it.product?.cost_price ??
            (it.product?.retail_price ? Math.round(it.product.retail_price * 0.82) : Math.round(uPrice * 0.82));
          const uProfit = uPrice - uCost;
          const lineRev = uPrice * qty;
          const lineProfit = uProfit * qty;

          const stat = productSalesMap[prodId];
          stat.lifetimeUnits += qty;
          stat.lifetimeRevenue += lineRev;
          stat.lifetimeProfit += lineProfit;
          stat.orders.push({ order: o, item: it, unitCost: uCost, unitProfit: uProfit });

          if (is7d) {
            stat.weeklyUnits += qty;
            stat.weeklyRevenue += lineRev;
            stat.weeklyProfit += lineProfit;
            if (stat.dailySales7D[dateKey]) {
              stat.dailySales7D[dateKey].units += qty;
              stat.dailySales7D[dateKey].revenue += lineRev;
              stat.dailySales7D[dateKey].profit += lineProfit;
            }
          }
        }
      }
    }

    const enrichedProducts = products.map((p) => {
      const stats = productSalesMap[p.id] || {
        weeklyUnits: 0,
        weeklyRevenue: 0,
        weeklyProfit: 0,
        lifetimeUnits: 0,
        lifetimeRevenue: 0,
        lifetimeProfit: 0,
        orders: [],
        dailySales7D: {},
      };

      const costPrice = p.cost_price ?? Math.round(p.retail_price * 0.82);
      const unitGrossProfit = p.retail_price - costPrice;
      const marginPct = p.retail_price > 0 ? Math.round((unitGrossProfit / p.retail_price) * 100) : 0;

      const dailyRunRate = stats.weeklyUnits / 7;
      const daysOfSupply =
        dailyRunRate > 0 ? Math.round(p.stock_on_hand / dailyRunRate) : p.stock_on_hand > 0 ? 999 : 0;

      return {
        ...p,
        cost_price: costPrice,
        unitGrossProfit,
        marginPct,
        weeklyUnits: stats.weeklyUnits,
        weeklyRevenue: stats.weeklyRevenue,
        weeklyGrossProfit: stats.weeklyProfit,
        lifetimeUnits: stats.lifetimeUnits,
        lifetimeRevenue: stats.lifetimeRevenue,
        lifetimeGrossProfit: stats.lifetimeProfit,
        ordersCount: stats.orders.length,
        orders: stats.orders,
        dailySales7D: stats.dailySales7D,
        daysOfSupply,
      };
    });

    return {
      weeklySales,
      weeklyGrossProfit,
      weeklyUnits,
      weeklyOrdersCount,
      weeklyAov,
      weeklyMarginPct,
      salesGrowthPct,
      profitGrowthPct,
      lifetimeSales,
      lifetimeGrossProfit,
      lifetimeUnits,
      lifetimeOrdersCount: validOrders.length,
      dailyBreakdown,
      enrichedProducts,
    };
  }, [orders, products]);

  // Filtered & Sorted Products for Draggable Analytics Table
  const sortedAndFilteredProducts = useMemo(() => {
    let list = [...analyticsData.enrichedProducts];

    if (analyticsSearch.trim()) {
      const q = analyticsSearch.toLowerCase();
      list = list.filter(
        (p) =>
          p.name?.toLowerCase().includes(q) ||
          p.sku?.toLowerCase().includes(q) ||
          p.brand?.toLowerCase().includes(q)
      );
    }

    if (analyticsCategoryFilter !== "all") {
      list = list.filter((p) => p.category_slug === analyticsCategoryFilter);
    }

    list.sort((a, b) => {
      let valA: any = a[analyticsSortBy];
      let valB: any = b[analyticsSortBy];

      if (analyticsSortBy === "name") {
        valA = (a.name || "").toLowerCase();
        valB = (b.name || "").toLowerCase();
        return analyticsSortOrder === "asc" ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }

      const numA = typeof valA === "number" ? valA : 0;
      const numB = typeof valB === "number" ? valB : 0;
      return analyticsSortOrder === "asc" ? numA - numB : numB - numA;
    });

    return list;
  }, [
    analyticsData.enrichedProducts,
    analyticsSearch,
    analyticsCategoryFilter,
    analyticsSortBy,
    analyticsSortOrder,
  ]);

  // Initialize Session
  useEffect(() => {
    initSession();
  }, [initSession]);

  // Fetch Data when authenticated
  useEffect(() => {
    if (isAuthenticated) {
      loadAllDashboardData(false);
    }
  }, [isAuthenticated, isSuperAdmin]);

  const loadAllDashboardData = async (refreshCollections = true) => {
    setLoadingData(true);
    try {
      const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};

      if(refreshCollections)await Promise.all([orderPage.reload(),completedOrderPage.reload(),refreshProductPages(),customerPage.reload()]);

      // 3. Load Promotions & Banners
      const resPromos = await fetch("/api/admin/promotions", { headers });
      if (resPromos.ok) {
        const d = await resPromos.json();
        if (d.success) setPromotions(d.promotions || []);
      }

      const resBanners = await fetch("/api/admin/banners", { headers });
      if (resBanners.ok) {
        const d = await resBanners.json();
        if (d.success) setBanners(d.banners || []);
      }

      // 5. Load Homepage Modules & Custom PC Hero
      try {
        const resHp = await fetch("/api/admin/homepage-modules");
        if (resHp.ok) {
          const dHp = await resHp.json();
          if (dHp.success) {
            if (Array.isArray(dHp.modules) && dHp.modules.length > 0) {
              setHomepageModules(dHp.modules);
              if (typeof window !== "undefined") {
                localStorage.setItem("tethera_homepage_modules", JSON.stringify(dHp.modules));
              }
            }
            if (dHp.customPcHero) {
              setCustomPcHeroConfig(dHp.customPcHero);
              if (typeof window !== "undefined") {
                localStorage.setItem("tethera_custom_pc_hero", JSON.stringify(dHp.customPcHero));
              }
            }
            if (Array.isArray(dHp.featuredPrebuiltIds) && dHp.featuredPrebuiltIds.length > 0) {
              setFeaturedPrebuiltIds(dHp.featuredPrebuiltIds);
              if (typeof window !== "undefined") {
                localStorage.setItem("tethera_featured_prebuilt_ids", JSON.stringify(dHp.featuredPrebuiltIds));
              }
            } else if (typeof window !== "undefined") {
              const cachedPrebuilts = localStorage.getItem("tethera_featured_prebuilt_ids");
              if (cachedPrebuilts) {
                try {
                  const parsed = JSON.parse(cachedPrebuilts);
                  if (Array.isArray(parsed) && parsed.length > 0) {
                    setFeaturedPrebuiltIds(parsed);
                  }
                } catch {
                  // Ignore parse error
                }
              }
            }
          }
        }
      } catch (err) {
        console.error("Failed to load homepage modules:", err);
      }
    } catch (err) {
      console.error("Failed to load admin data:", err);
    } finally {
      setLoadingData(false);
    }
  };

  const showToast = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 4500);
  };

  // --------------------------------------------------------------------------
  // AUTHENTICATION HANDLERS
  // --------------------------------------------------------------------------
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginSubmitting(true);
    setLoginError(null);
    const result = await login(loginIdentifier, loginPassword);
    if (!result.success) {
      setLoginError(result.error || "Authentication failed.");
    }
    setLoginSubmitting(false);
  };

  const quickDemoLogin = async (role: string) => {
    const account=demoAccess?.admins.find(a=>a.role===role);
    if(!account || !demoAccess)return;
    setLoginSubmitting(true);setLoginError(null);
    const result=await login(account.email,demoAccess.password);
    if(!result.success)setLoginError(result.error || "Demo sign-in failed.");
    setLoginSubmitting(false);
  };

  // --------------------------------------------------------------------------
  // HOMEPAGE MODULES REORDERING & CUSTOM PC HERO BANNER HANDLERS
  // --------------------------------------------------------------------------
  const handleSaveHomepageModules = async () => {
    setSavingModules(true);
    try {
      const res = await fetch("/api/admin/homepage-modules", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ modules: homepageModules }),
      });
      const data = await res.json();
      if (data.success) {
        if (typeof window !== "undefined") {
          localStorage.setItem("tethera_homepage_modules", JSON.stringify(homepageModules));
          window.dispatchEvent(new Event("tethera_homepage_updated"));
        }
        showToast("Homepage layout saved.");
      } else {
        alert(data.detail || data.error || "Could not save homepage layout.");
      }
    } catch (err: any) {
      alert("Error saving layout: " + err.message);
    } finally {
      setSavingModules(false);
    }
  };

  const handleResetHomepageModules = () => {
    setHomepageModules(previous => {
      const brandLogos = previous.find(module => module.id === "brand_marquee")?.brandLogos;
      return DEFAULT_HOMEPAGE_MODULES.map(module =>
        module.id === "brand_marquee" && brandLogos !== undefined ? { ...module, brandLogos } : module);
    });
  };

  const handleSaveCustomPcHero = async () => {
    setSavingCustomPcHero(true);
    try {
      const res = await fetch("/api/admin/homepage-modules", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ customPcHero: customPcHeroConfig }),
      });
      const data = await res.json();
      if (data.success) {
        if (typeof window !== "undefined") {
          localStorage.setItem("tethera_custom_pc_hero", JSON.stringify(customPcHeroConfig));
          window.dispatchEvent(new Event("tethera_homepage_updated"));
        }
        showToast("Custom Desktop PCs showcase banner updated successfully.");
      } else {
        alert(data.error || "Failed to save Custom PC banner");
      }
    } catch (err: any) {
      alert("Error saving banner: " + err.message);
    } finally {
      setSavingCustomPcHero(false);
    }
  };

  // --------------------------------------------------------------------------
  // FEATURED PREBUILT SYSTEMS HANDLERS
  // --------------------------------------------------------------------------
  const handleMoveFeaturedPrebuilt = (index: number, direction: "up" | "down") => {
    if (direction === "up" && index === 0) return;
    if (direction === "down" && index === featuredPrebuiltIds.length - 1) return;
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    const nextIds = [...featuredPrebuiltIds];
    const temp = nextIds[index];
    nextIds[index] = nextIds[targetIndex];
    nextIds[targetIndex] = temp;
    setFeaturedPrebuiltIds(nextIds);
  };

  const handleReplaceFeaturedPrebuilt = (index: number, id: string) => {
    setFeaturedPrebuiltIds(previous => {
      if (index > previous.length || index >= 4 || previous.includes(id)) return previous;
      const next = [...previous];
      next[index] = id;
      return next;
    });
  };

  const handleSaveFeaturedPrebuilts = async (sectionName?: string) => {
    const ids = featuredPrebuiltIds.length === 4 ? featuredPrebuiltIds : undefined;
    const modules = sectionName === undefined ? undefined : homepageModules.map(module =>
      module.id === "prebuilt_systems" ? { ...module, name: sectionName } : module);
    if (!ids && !modules) {
      showToast("Please select exactly 4 featured prebuilt systems.");
      return;
    }
    setSavingFeaturedPrebuilts(true);
    try {
      const res = await fetch("/api/admin/homepage-modules", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ featuredPrebuiltIds: ids, modules }),
      });
      const data = await res.json();
      if (data.success) {
        if (sectionName !== undefined) {
          setHomepageModules(previous => previous.map(module =>
            module.id === "prebuilt_systems" ? { ...module, name: sectionName } : module));
        }
        if (typeof window !== "undefined") {
          if (ids) localStorage.setItem("tethera_featured_prebuilt_ids", JSON.stringify(data.featuredPrebuiltIds));
          if (modules) localStorage.setItem("tethera_homepage_modules", JSON.stringify(data.modules));
          window.dispatchEvent(new Event("tethera_homepage_updated"));
        }
        showToast(modules ? "Featured PC section saved." : "Featured prebuilt systems saved successfully.");
      } else {
        alert(data.detail || data.error || "Could not save the featured PC section.");
      }
    } catch (err: any) {
      alert("Error saving featured prebuilt systems: " + err.message);
    } finally {
      setSavingFeaturedPrebuilts(false);
    }
  };

  const handleResetFeaturedPrebuilts = () => {
    setFeaturedPrebuiltIds(DEFAULT_FEATURED_PREBUILT_IDS);
  };

  // --------------------------------------------------------------------------
  // ORDER STAGES MANAGEMENT & REJECTION
  // --------------------------------------------------------------------------
  const advanceOrderStage = async (orderId: string, nextStatus: string, expectedStatus: string) => {
    if (nextStatus === "collected") {
      window.open(`/admin/orders/${encodeURIComponent(orderId)}#pickup-handoff`, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      const res = await fetch("/api/admin/orders", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ orderId, nextStatus, expectedStatus }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        void orderPage.reload();
        setOrders((prev) =>
          prev.map((o) => (o.id === orderId ? { ...o, ...data.order } : o))
        );
        setSelectedOrderForDrawer((prev: any) =>
          prev && prev.id === orderId ? { ...prev, ...data.order } : prev
        );
      } else {
        if (res.status === 409) void orderPage.reload();
        alert(data.error || "Failed to update order stage");
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleConfirmRejectOrder = async () => {
    if (!rejectModalOrder) return;
    setRejectingSubmitting(true);

    const finalReason =
      rejectReason === "Other" && customRejectReason.trim()
        ? customRejectReason.trim()
        : rejectReason;

    try {
      const res = await fetch("/api/admin/orders", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          orderId: rejectModalOrder.id,
          nextStatus: "cancelled",
          expectedStatus: rejectModalOrder.status,
          notes: `[ORDER REJECTED]: ${finalReason}`,
        }),
      });

      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        void orderPage.reload();
        setOrders((prev) =>
          prev.map((o) =>
            o.id === rejectModalOrder.id
              ? { ...o, ...data.order }
              : o
          )
        );
        setRejectModalOrder(null);
        setCustomRejectReason("");
      } else {
        alert(data.error || "Failed to reject order.");
      }
    } catch (err: any) {
      alert(err.message);
    } finally {
      setRejectingSubmitting(false);
    }
  };

  const handleSimulateCourierFailure = async (orderId: string) => {
    try {
      const res = await fetch("/api/admin/courier/dispatch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          orderId,
          action: "simulate_failure",
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        void orderPage.reload();
        setOrders((prev) =>
          prev.map((o) => (o.id === orderId ? {...o,...data.order} : o))
        );
        setSelectedOrderForDrawer((prev: any) =>
          prev && prev.id === orderId ? {...prev,...data.order} : prev
        );
      } else {
        alert(data.error || "Failed to simulate courier rejection");
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleSimulateBiteshipWebhook = async (orderId: string, simulatedStatus: string) => {
    setSimulatingWebhookOrderId(orderId);
    try {
      const res = await fetch("/api/admin/courier/dispatch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          orderId,
          action: "simulate_webhook",
          simulatedStatus,
        }),
      });

      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        void orderPage.reload();
        setOrders((prev) =>
          prev.map((o) => (o.id === orderId ? {...o,...data.order} : o))
        );
        setSelectedOrderForDrawer((prev:any)=>prev?.id===orderId?{...prev,...data.order}:prev);
        setActiveWebhookMenuOrderId(null);
      } else {
        alert(data.error || "Failed to simulate Biteship tracking webhook");
      }
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSimulatingWebhookOrderId(null);
    }
  };

  const simulateDeliveryArrival = async (orderId: string) => {
    await handleSimulateBiteshipWebhook(orderId, "delivered");
  };

  // --------------------------------------------------------------------------
  // PRODUCT MANIPULATION (EDIT / CATEGORY / IMAGES / DELETE / CREATE)
  // --------------------------------------------------------------------------
  const handleDeleteProduct = async (productId: string, productName: string) => {
    if (!confirm(`Are you sure you want to permanently delete '${productName}'? (Superadmin action)`)) {
      return;
    }
    try {
      const res = await fetch(`/api/admin/products?id=${productId}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });

      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        await refreshProductPages();
      } else {
        alert(data.error || "Failed to delete product");
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  // --------------------------------------------------------------------------
  // PROMOTIONS & BANNERS HANDLERS (SUPERADMIN)
  // --------------------------------------------------------------------------
  const handleTogglePromo = async (promo: Promotion) => {
    try {
      const res = await fetch("/api/admin/promotions", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ id: promo.id, is_active: !promo.is_active }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Promo '${promo.code}' status toggled.`);
        setPromotions((prev) =>
          prev.map((p) => (p.id === promo.id ? { ...p, is_active: !p.is_active } : p))
        );
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleDeletePromo = async (id: string) => {
    if (!confirm("Are you sure you want to delete this promotion?")) return;
    try {
      const res = await fetch(`/api/admin/promotions?id=${id}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        setPromotions((prev) => prev.filter((p) => p.id !== id));
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);

    const code = (formData.get("code") as string).toUpperCase().trim();
    const title = formData.get("title") as string;
    const description = (formData.get("description") as string) || "";
    const discount_type = (formData.get("discount_type") as string) || "percentage";
    const discount_value = Number(formData.get("discount_value") || 0);
    const optionalAmount = (name: string) => {
      const value = formData.get(name);
      return value !== null && value !== "" ? Number(value) : undefined;
    };
    const min_spend = optionalAmount("min_spend");
    const max_discount = optionalAmount("max_discount");
    const max_global_uses = optionalAmount("max_global_uses");
    const max_uses_per_user = optionalAmount("max_uses_per_user");
    const starts_at = (formData.get("starts_at") as string) || undefined;
    const ends_at = (formData.get("ends_at") as string) || undefined;

    const payload = {
      code,
      title,
      description,
      discount_type,
      discount_value,
      min_spend,
      max_discount,
      max_global_uses,
      max_uses_per_user,
      ...(discount_type === "buy_x_get_y" && { buy_x_get_y: {
        buy_sku: formData.get("buy_sku"),
        buy_quantity: Number(formData.get("buy_quantity")),
        get_sku: formData.get("get_sku"),
        get_discount_percent: Number(formData.get("get_discount_percent")),
      } }),
      starts_at,
      ends_at,
    };

    try {
      readPromotionCreation(Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined)));
      const res = await fetch("/api/admin/promotions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        setPromotions((prev) => [data.promotion, ...prev]);
        setNewPromoModalOpen(false);
      } else {
        alert(data.error || "Failed to create promotion");
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  // BANNER CREATION & REORDERING
  const handleDeleteBanner = async (bannerId: string) => {
    if (!confirm("Are you sure you want to delete this banner?")) return;
    try {
      const res = await fetch(`/api/admin/banners?id=${bannerId}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (data.success) {
        setBanners((prev) => prev.filter((b) => b.id !== bannerId));
        showToast("Banner deleted successfully.");
      } else {
        alert(data.error || "Failed to delete banner");
      }
    } catch (err: any) {
      alert("Error deleting banner: " + err.message);
    }
  };

  const toggleBannerActive = async (bannerId: string, currentActive: boolean) => {
    try {
      const res = await fetch("/api/admin/banners", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ id: bannerId, is_active: !currentActive }),
      });
      const data = await res.json();
      if (data.success) {
        setBanners((prev) =>
          prev.map((b) => (b.id === bannerId ? { ...b, is_active: !currentActive } : b))
        );
        showToast(`Banner ${!currentActive ? "activated" : "deactivated"} successfully.`);
      } else {
        alert(data.error || "Failed to toggle banner status");
      }
    } catch (err: any) {
      alert("Error updating banner: " + err.message);
    }
  };

  const handleReorderBanners = async (previousIds: string[], orderedIds: string[]) => {
    const response = await fetch("/api/admin/banners", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ previousIds, orderedIds }),
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      if (response.status === 409) {
        const fresh = await fetch("/api/admin/banners").then(res => res.json()).catch(() => null);
        if (fresh?.success) setBanners(fresh.banners);
      }
      throw new Error(result.detail || "Could not save banner order.");
    }
    const positions = new Map(orderedIds.map((id, index) => [id, index + 1]));
    setBanners(previous => previous.map(banner => ({
      ...banner,
      display_order: positions.get(banner.id) ?? banner.display_order,
    })));
    showToast("Banner order saved.");
  };

  // ==========================================================================
  // RENDER: LOGIN GATEWAY (IF UNAUTHENTICATED)
  // ==========================================================================
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#0A0B0E] text-slate-100 flex flex-col justify-center items-center px-4 py-12 relative overflow-hidden selection:bg-[#37baf2]/30 selection:text-white">
        <div className="absolute right-4 top-4 z-20"><AdminThemeToggle /></div>

        {/* Ambient Gradient Glows */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[500px] h-[500px] bg-[#37baf2]/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-1/4 left-1/3 w-[400px] h-[400px] bg-[#52E394]/10 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-md w-full relative z-10 space-y-6">
          <div className="space-y-5 text-center">
            <IncusLogo className="admin-brand-logo mx-auto h-24 w-auto max-w-full" />
            <h1 className="text-2xl font-bold tracking-tight text-white">Admin Panel</h1>
          </div>

          <div className="bg-[#12141A] border border-white/10 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
            {loginError && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
                <span>{loginError}</span>
              </div>
            )}

            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label htmlFor="staff-identifier" className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Email or phone number
                </label>
                <input
                  id="staff-identifier"
                  type="text"
                  autoComplete="username"
                  required
                  placeholder="you@example.com"
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#37baf2] transition"
                />
              </div>

              <div>
                <label htmlFor="staff-password" className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Password
                </label>
                <input
                  id="staff-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  placeholder="••••••••••••"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full min-h-[44px] bg-[#0A0B0E] border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#37baf2] transition"
                />
              </div>

              <button
                type="submit"
                disabled={loginSubmitting}
                className="w-full min-h-[44px] mt-2 bg-[#37baf2] hover:bg-[#52c6f5] text-[#0A0B0E] font-bold py-2.5 rounded-xl shadow-lg shadow-[#37baf2]/25 transition flex items-center justify-center gap-2 text-xs disabled:opacity-50"
              >
                {loginSubmitting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
                <span>Sign in</span>
              </button>
            </form>

            {demoAccess && <div className="space-y-2 border-t border-white/10 pt-4">
              <p className="text-xs text-amber-200">Demo accounts: choose a role</p>
              {demoAccess.admins.map(account=><button key={account.role} type="button" onClick={()=>quickDemoLogin(account.role)} className="m-1 rounded border border-white/20 px-3 py-2 text-xs text-white">{account.role.replaceAll("_"," ")}</button>)}
            </div>}

          </div>

          <div className="text-center">
            <Link
              href="/"
              className="min-h-[44px] inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition"
            >
              <span>Return to Public Incus Storefront</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // RENDER: AUTHENTICATED COMMAND CENTER (FLUX LAYOUT)
  // ==========================================================================
  return (
    <div className="min-h-screen bg-[#0A0B0E] text-slate-100 flex flex-col lg:flex-row antialiased selection:bg-[#37baf2]/30 selection:text-white">
      {/* Toast Alert */}
      {actionNotice && (
        <div className="fixed bottom-6 right-6 z-50 bg-[#12141A] text-white border border-[#37baf2]/40 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-3">
          <Sparkles className="w-5 h-5 text-[#37baf2] flex-shrink-0" />
          <span className="text-sm font-medium">{actionNotice}</span>
        </div>
      )}

      {/* Collapsible Left Sidebar */}
      <AdminSidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        pendingOrdersCount={orders.filter((o) => o.status === "pending" || o.status === "order_received").length}
        lowStockCount={products.filter((p) => (p.stock_available ?? p.stock_on_hand ?? 0) <= 5).length}
        user={user}
        isSuperAdmin={isSuperAdmin}
        onLogout={logout}
        isMobileOpen={isMobileSidebarOpen}
        setIsMobileOpen={setIsMobileSidebarOpen}
      />

      {/* Main Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <AdminHeader
          activeTab={activeTab}
          onRefresh={loadAllDashboardData}
          loadingData={loadingData}
          onOpenMobileMenu={() => setIsMobileSidebarOpen(true)}
          user={user}
          isSuperAdmin={isSuperAdmin}
        />

        {/* Content Area */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 space-y-6 max-w-[1920px] w-full mx-auto">
          {/* Action Required Notification Banner */}
          {activeTab !== "products" && notificationsData.totalActionCount > 0 && !notificationsDismissed && (
            <div className="bg-[#12141A] border border-amber-500/30 rounded-2xl p-4 transition-all duration-300">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-amber-400" />
                    <div>
                      <div className="text-xs font-bold text-white uppercase tracking-wider">
                        Action Required
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Live store operations need administrative action
                      </div>
                    </div>
                  </div>

                  <div className="h-4 w-[1px] bg-white/10 hidden sm:block" />

                  {notificationsData.unfulfilledOrders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("orders");
                      }}
                      className="min-h-[44px] inline-flex items-center gap-1.5 text-amber-300 hover:text-amber-200 text-xs font-medium transition group"
                    >
                      <Truck className="w-3.5 h-3.5 text-amber-400" />
                      <span>
                        <strong className="text-white font-bold">{notificationsData.unfulfilledOrders.length}</strong> Order(s) Awaiting Fulfillment
                      </span>
                      <ArrowRight className="w-3 h-3 text-amber-400 group-hover:translate-x-0.5 transition-transform" />
                    </button>
                  )}

                  {notificationsData.outOfStockProducts.length + notificationsData.lowStockProducts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("products");
                      }}
                      className="min-h-[44px] inline-flex items-center gap-1.5 text-rose-300 hover:text-rose-200 text-xs font-medium transition group"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                      <span>
                        <strong className="text-white font-bold">
                          {notificationsData.outOfStockProducts.length + notificationsData.lowStockProducts.length}
                        </strong> Hardware Item(s) Low / Out of Stock
                      </span>
                      <ArrowRight className="w-3 h-3 text-rose-400 group-hover:translate-x-0.5 transition-transform" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setNotificationsDismissed(true)}
                  className="min-h-[44px] min-w-[44px] p-2 rounded-lg hover:bg-white/5 text-slate-400 hover:text-slate-200 transition flex items-center justify-center ml-auto"
                  title="Dismiss notification bar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {activeTab === "orders" && !showCompletedOrders && <CollectionControls refine orders meta={orderPage.meta} query={orderPage.query} onQuery={orderPage.setQuery} loading={orderPage.loading} error={orderPage.error} />}
          {activeTab === "crm" && <CollectionControls refine meta={customerPage.meta} query={customerPage.query} onQuery={customerPage.setQuery} loading={customerPage.loading} error={customerPage.error} />}
          {(activeTab === "overview" || activeTab === "analytics") && (orderPage.meta.total>orders.length || productPage.meta.total>products.length) && <p role="status" className="mb-4 text-sm text-amber-300">This overview covers the loaded pages of orders and products. Use their lists to search or review other pages.</p>}
          {/* Active Tab View with Flux Smooth Transition */}
          <div key={activeTab} className="flux-animate-fade flux-animate-slide-up">
            {/* Tab 0: Overview */}
            {activeTab === "overview" && (
              <FluxOverviewTab
                orders={orders}
                products={products}
                customers={customers}
                user={user}
                analyticsData={analyticsData}
                onNavigateTab={(tab) => setActiveTab(tab)}
                onInspectOrder={(ord) => setSelectedOrderForDrawer(ord)}
                onUpdateStatus={advanceOrderStage}
                onOpenNewProductModal={() => {
                  setNewProductModalOpen(true);
                }}
              />
            )}

            {activeTab==="orders" && user?.role==="SUPER_ADMIN" && <OperationsPanel/>}
            {activeTab==="orders" && ["SUPER_ADMIN","FULFILLMENT_OPERATOR","SUPPORT_AGENT"].includes(user?.role||"") && <BackgroundJobsPanel canManage={user?.role==="SUPER_ADMIN"}/>}
            {/* Tab 1: Orders */}
            {activeTab === "orders" && (
              <FluxOrdersTab
                orders={orders}
                completedHistory={completedOrderPage}
                showCompleted={showCompletedOrders}
                onShowCompleted={setShowCompletedOrders}
                canRevert={user?.role === "SUPER_ADMIN"}
                onReverted={() => { void orderPage.reload(); }}
                onInspectOrder={(ord) => setSelectedOrderForDrawer(ord)}
                onOpenDispatchModal={setDispatchModalOrder}
                onUpdateStatus={advanceOrderStage}
                onSimulateCourierFailure={demoShipping?handleSimulateCourierFailure:undefined}
                onOpenRejectModal={(ord) => {
                  setRejectModalOrder(ord);
                  setRejectReason("Out of stock in warehouse");
                  setCustomRejectReason("");
                }}
              />
            )}

            {/* Tab 2: Products */}
            {activeTab === "products" && (
              <FluxProductsTab
                products={stockPage.rows}
                collection={{ ...stockPage, reload: refreshProductPages }}
                canEdit={user?.role === "SUPER_ADMIN" || user?.role === "CATALOG_MANAGER"}
                onOpenNewProductModal={() => {
                  setNewProductModalOpen(true);
                }}
                onDeleteProduct={(id) => {
                  const prod = stockPage.rows.find((x) => x.id === id);
                  handleDeleteProduct(id, prod?.name || "Product");
                }}
              />
            )}

            {/* Tab 3: Promotions & Featured Prebuilt Systems (Homepage Showcase) */}
            {activeTab === "purchasing" && canManagePurchases(user?.role) && <PurchasingPanel />}

            {activeTab === "promotions" && (
              <FluxPromotionsTab
                banners={banners}
                onReorderBanners={handleReorderBanners}
                openHomepageBanners={openHomepageBanners}
                homepageModules={homepageModules}
                setHomepageModules={setHomepageModules}
                customPcHeroConfig={customPcHeroConfig}
                setCustomPcHeroConfig={setCustomPcHeroConfig}
                featuredPrebuiltIds={featuredPrebuiltIds}
                promotions={promotions}
                handleResetHomepageModules={handleResetHomepageModules}
                handleSaveHomepageModules={handleSaveHomepageModules}
                savingModules={savingModules}
                handleSaveCustomPcHero={handleSaveCustomPcHero}
                savingCustomPcHero={savingCustomPcHero}
                handleResetFeaturedPrebuilts={handleResetFeaturedPrebuilts}
                handleSaveFeaturedPrebuilts={handleSaveFeaturedPrebuilts}
                savingFeaturedPrebuilts={savingFeaturedPrebuilts}
                handleMoveFeaturedPrebuilt={handleMoveFeaturedPrebuilt}
                handleReplaceFeaturedPrebuilt={handleReplaceFeaturedPrebuilt}
                onDeleteBanner={(id) => handleDeleteBanner(id)}
                onToggleBannerActive={(id, curr) => toggleBannerActive(id, curr)}
                onOpenNewPromoModal={() => setNewPromoModalOpen(true)}
                onTogglePromoActive={handleTogglePromo}
                onDeletePromo={handleDeletePromo}
              />
            )}

            {/* Tab 4: CRM & Customer Intelligence */}
            {activeTab === "crm" && (
              <FluxCrmTab
                customers={customers}
                orders={orders}
                onInspectCustomer={(c) => setSelectedCustomerForDrawer(c)}
              />
            )}

            {/* Tab 5: Sales & Profit Intelligence */}
            {activeTab === "analytics" && (
              <FluxAnalyticsTab
                products={products}
                analyticsData={analyticsData}
                sortedAndFilteredProducts={sortedAndFilteredProducts}
                colWidths={colWidths}
                handleColResizeStart={handleColResizeStart}
                resetColWidths={resetColWidths}
                analyticsSearch={analyticsSearch}
                setAnalyticsSearch={setAnalyticsSearch}
                analyticsCategoryFilter={analyticsCategoryFilter}
                setAnalyticsCategoryFilter={setAnalyticsCategoryFilter}
                analyticsSortBy={analyticsSortBy}
                setAnalyticsSortBy={setAnalyticsSortBy}
                analyticsSortOrder={analyticsSortOrder}
                setAnalyticsSortOrder={setAnalyticsSortOrder}
                setSelectedItemAnalytics={setSelectedItemAnalytics}
                formatRupiah={formatRupiah}
                categories={[...HARDWARE_CATEGORIES]}
              />
            )}
          </div>
        </main>
      </div>

      {/* Slide-over Right Drawers */}
      <FluxOrderDrawer
        canRevert={user?.role === "SUPER_ADMIN"}
        onReverted={() => { setSelectedOrderForDrawer(null); void orderPage.reload(); }}
        onRefundStatus={(id,status)=>{void orderPage.reload();setOrders(prev=>prev.map(order=>order.id===id?{...order,status:status as any}:order));setSelectedOrderForDrawer((prev:any)=>prev?.id===id?{...prev,status}:prev);}}
        canDispatch={user?.role==="SUPER_ADMIN"||user?.role==="FULFILLMENT_OPERATOR"}
        canManageReturns={user?.role==="SUPER_ADMIN"}
        canInspectReturns={user?.role==="SUPER_ADMIN"||user?.role==="FULFILLMENT_OPERATOR"}
        canReadReturns={user?.role!=="CATALOG_MANAGER"}
        order={selectedOrderForDrawer}
        onSimulateWebhook={demoShipping?handleSimulateBiteshipWebhook:undefined}
        onClose={() => setSelectedOrderForDrawer(null)}
        onOpenDispatchModal={setDispatchModalOrder}
        onUpdateStatus={advanceOrderStage}
      />

      <FluxCustomerDrawer
        customer={selectedCustomerForDrawer}
        orders={orders}
        onClose={() => setSelectedCustomerForDrawer(null)}
        onInspectOrder={(ord) => {
          setSelectedCustomerForDrawer(null);
          setSelectedOrderForDrawer(ord);
        }}
      />

      {/* ====================================================================== */}
      {/* MODAL 2: REJECT ORDER (STOCK OUT OR OTHER REASON)                      */}
      {/* ====================================================================== */}
      {rejectModalOrder && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-red-800/80 rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-red-400">
                <Ban className="w-5 h-5" />
                <h3 className="font-bold text-white text-base">Reject / Cancel Order</h3>
              </div>
              <button
                onClick={() => setRejectModalOrder(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs text-slate-300">
              You are rejecting Order <strong className="text-white">#{rejectModalOrder.order_number}</strong> placed by <strong className="text-white">{rejectModalOrder.customer_name}</strong> ({formatRupiah(rejectModalOrder.total)}).
            </div>

            {/* Predefined Rejection Reasons */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-300">Select Rejection Reason:</label>
              {[
                "Out of stock in warehouse",
                "Defective / damaged unit discovered during inspection",
                "Item discontinued by distributor",
                "Customer requested cancellation",
                "Delivery address unreachable by Gojek / Grab couriers",
                "Other",
              ].map((reason) => (
                <label
                  key={reason}
                  className={`min-h-[44px] flex items-center gap-2.5 p-2.5 rounded-xl border text-xs cursor-pointer transition ${
                    rejectReason === reason
                      ? "bg-red-950/40 border-red-700 text-white font-medium"
                      : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
                  }`}
                >
                  <input
                    type="radio"
                    name="reject_reason"
                    checked={rejectReason === reason}
                    onChange={() => setRejectReason(reason)}
                    className="accent-red-500"
                  />
                  <span>{reason}</span>
                </label>
              ))}

              {rejectReason === "Other" && (
                <textarea
                  rows={2}
                  required
                  placeholder="Specify custom reason for rejection..."
                  value={customRejectReason}
                  onChange={(e) => setCustomRejectReason(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white mt-2"
                />
              )}
            </div>

            <div className="p-3 bg-red-950/30 border border-red-900/50 rounded-xl text-[11px] text-red-300">
              ⚠️ Note: Rejecting will automatically release any reserved stock back into available store inventory and notify operations.
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRejectModalOrder(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-medium"
              >
                Back
              </button>
              <button
                type="button"
                disabled={rejectingSubmitting}
                onClick={handleConfirmRejectOrder}
                className="min-h-[44px] px-5 py-2 admin-filled-action rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center gap-1.5"
              >
                {rejectingSubmitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Ban className="w-3.5 h-3.5" />}
                <span>Confirm Rejection</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {dispatchModalOrder && (
        <OrderDispatchDialog
          key={dispatchModalOrder.id}
          order={dispatchModalOrder}
          demo={demoShipping}
          authToken={token}
          onClose={() => setDispatchModalOrder(null)}
          onBooked={result => {
            if (!result.insuranceReview) showToast(result.message);
            void orderPage.reload();
            const orderId = dispatchModalOrder.id;
            setOrders(previous => previous.map(order => order.id === orderId ? { ...order, ...result.order } : order));
            setSelectedOrderForDrawer((previous: Order | null) => previous?.id === orderId ? { ...previous, ...result.order } : previous);
          }}
        />
      )}

      {/* ====================================================================== */}
      {/* MODAL 4: ADD NEW HARDWARE ITEM (SUPERADMIN ONLY - WITH PC UPLOAD)      */}
      {/* ====================================================================== */}
      {newProductModalOpen && isSuperAdmin && (
        <AdminProductCreator onCancel={() => setNewProductModalOpen(false)} />
      )}

      {/* ====================================================================== */}
      {/* MODAL 6: CREATE PROMOTION CODE (SUPERADMIN ONLY)                       */}
      {/* ====================================================================== */}
      {newPromoModalOpen && isSuperAdmin && (
        <CreateDiscountCodeDialog onCreate={handleCreatePromo} onDismiss={() => setNewPromoModalOpen(false)} />
      )}

      {/* ====================================================================== */}
      {/* MODAL 7: CUSTOMER FULL PROFILE & ORDER HISTORY                         */}
      {/* ====================================================================== */}
      {selectedCustomer && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-3xl w-full p-6 space-y-6 my-8 shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-lg bg-slate-800 flex items-center justify-center text-cyan-400 font-bold text-base flex-shrink-0">
                  {selectedCustomer.full_name
                    ? selectedCustomer.full_name
                        .split(" ")
                        .map((n) => n[0])
                        .slice(0, 2)
                        .join("")
                        .toUpperCase()
                    : "CU"}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-white text-lg">{selectedCustomer.full_name}</h3>
                    <span className="text-xs text-slate-400 uppercase ">
                      ({selectedCustomer.customer_segment || "general"})
                    </span>
                  </div>
                  <div className="text-xs text-slate-400  mt-0.5">
                    Customer ID: {selectedCustomer.id}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
                aria-label="Close customer profile"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="space-y-6 max-h-[70vh] overflow-y-auto pr-1 text-xs">
              {/* Section 1 & 2 Grid: Contact Info & Delivery Address */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pb-6 border-b border-slate-800/80">
                {/* Contact Information */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-slate-200 font-semibold text-xs pb-1">
                    <Mail className="w-4 h-4 text-cyan-400" />
                    <span>Contact &amp; Account Details</span>
                  </div>

                  <div className="space-y-2">
                    <div>
                      <span className="text-slate-400 block text-[11px]">Primary Email</span>
                      <a
                        href={`mailto:${selectedCustomer.email}`}
                        className="text-cyan-400 hover:underline "
                      >
                        {selectedCustomer.email}
                      </a>
                    </div>

                    <div>
                      <span className="text-slate-400 block text-[11px]">Mobile Phone</span>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-white ">{selectedCustomer.phone || "Not provided"}</span>
                        {selectedCustomer.phone && (
                          <a
                            href={`https://wa.me/${selectedCustomer.phone.replace(/[^0-9]/g, "")}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[44px] px-2.5 inline-flex items-center text-xs text-emerald-400 hover:text-emerald-300 font-medium transition-colors"
                          >
                            WhatsApp Chat
                          </a>
                        )}
                      </div>
                    </div>

                    <div>
                      <span className="text-slate-400 block text-[11px]">Registered Date</span>
                      <span className="text-slate-300 ">
                        {selectedCustomer.created_at
                          ? new Date(selectedCustomer.created_at).toLocaleString("en-US", {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })
                          : "Legacy Customer"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Delivery Address */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between pb-1">
                    <div className="flex items-center gap-2 text-slate-200 font-semibold text-xs">
                      <MapPin className="w-4 h-4 text-emerald-400" />
                      <span>Primary Delivery Address</span>
                    </div>
                    {selectedCustomer.address_label && (
                      <span className="text-xs text-slate-400 ">
                        ({selectedCustomer.address_label})
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5 text-slate-300">
                    <div className="text-white font-medium">
                      {selectedCustomer.address_line1 || "No street address recorded"}
                    </div>
                    {selectedCustomer.address_line2 && (
                      <div className="text-slate-400">{selectedCustomer.address_line2}</div>
                    )}
                    <div>
                      {[
                        selectedCustomer.subdistrict,
                        selectedCustomer.city,
                        selectedCustomer.province,
                        selectedCustomer.postal_code,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </div>
                    <div className="text-slate-400  text-[11px]">
                      {selectedCustomer.country || "Indonesia"}
                    </div>

                    {selectedCustomer.delivery_notes && (
                      <div className="mt-2 text-xs text-slate-400">
                        <span className="font-semibold text-slate-300">Delivery Notes:</span>{" "}
                        {selectedCustomer.delivery_notes}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 3 & 4 Grid: Attribution & Preferences */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pb-6 border-b border-slate-800/80">
                {/* Discovery & Acquisition Attribution */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-slate-200 font-semibold text-xs pb-1">
                    <Compass className="w-4 h-4 text-purple-400" />
                    <span>Discovery &amp; Attribution</span>
                  </div>

                  <div className="space-y-2">
                    <div>
                      <span className="text-slate-400 block text-[11px]">How they got to know us</span>
                      <span className="text-xs text-purple-300 capitalize font-medium block mt-0.5">
                        {selectedCustomer.lead_source
                          ? selectedCustomer.lead_source.replace(/_/g, " ")
                          : "Direct / Unknown"}
                      </span>
                    </div>

                    <div>
                      <span className="text-slate-400 block text-[11px]">Hardware Architecture Preference</span>
                      <span className="text-slate-200 uppercase  mt-0.5 block">
                        {selectedCustomer.hardware_preference || "All Vendors"}
                      </span>
                    </div>

                    {selectedCustomer.tags && selectedCustomer.tags.length > 0 && (
                      <div>
                        <span className="text-slate-400 block text-[11px] mb-1">Customer Tags</span>
                        <div className="flex flex-wrap gap-2 text-xs text-slate-400 ">
                          {selectedCustomer.tags.map((tag) => (
                            <span key={tag}>
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Marketing & Newsletter Preferences */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-slate-200 font-semibold text-xs pb-1">
                    <Share2 className="w-4 h-4 text-emerald-400" />
                    <span>Marketing &amp; Subscriptions</span>
                  </div>

                  <div className="space-y-2">
                    <div>
                      <span className="text-slate-400 block text-[11px]">Promotional Opt-In</span>
                      <div className="mt-0.5">
                        {selectedCustomer.marketing_opt_in ? (
                          <span className="text-xs text-emerald-400 font-semibold">
                            Opted In (Email &amp; WhatsApp Announcements)
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">
                            Opted Out
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <span className="text-slate-400 block text-[11px]">Dispatch Frequency</span>
                      <span className="text-slate-200 capitalize  mt-0.5 block">
                        {selectedCustomer.newsletter_frequency || "Weekly"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 5: Order History & Lifetime Financials */}
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-1">
                  <div className="flex items-center gap-2 text-slate-200 font-semibold text-xs">
                    <ShoppingBag className="w-4 h-4 text-cyan-400" />
                    <span>Purchase History &amp; Orders</span>
                  </div>
                  <div className="flex items-center gap-3  text-xs">
                    <span className="text-slate-400">Total: {selectedCustomer.total_orders || 0} orders</span>
                    <span className="text-cyan-400 font-bold">
                      {formatRupiah(selectedCustomer.total_spent || 0)}
                    </span>
                  </div>
                </div>

                {(() => {
                  const customerCleanPhone = (selectedCustomer.phone || "").replace(/[^0-9]/g, "");
                  const customerEmail = (selectedCustomer.email || "").toLowerCase();

                  const customerOrders = orders.filter((o) => {
                    const oEmail = (o.customer_email || "").toLowerCase();
                    const oPhone = (o.customer_phone || "").replace(/[^0-9]/g, "");
                    const emailMatch = Boolean(customerEmail && oEmail && oEmail === customerEmail);
                    const phoneMatch = Boolean(
                      customerCleanPhone.length > 5 &&
                        oPhone.length > 5 &&
                        (oPhone === customerCleanPhone ||
                          oPhone.endsWith(customerCleanPhone) ||
                          customerCleanPhone.endsWith(oPhone))
                    );
                    return emailMatch || phoneMatch;
                  });

                  if (customerOrders.length === 0) {
                    return (
                      <div className="py-4 text-center text-slate-500 text-xs">
                        No active orders found in current store database for this customer profile.
                      </div>
                    );
                  }

                  return (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="text-slate-400 uppercase  tracking-wider border-b border-slate-800">
                          <tr>
                            <th className="py-2.5 px-3">Order ID</th>
                            <th className="py-2.5 px-3">Date</th>
                            <th className="py-2.5 px-3">Status</th>
                            <th className="py-2.5 px-3">Total</th>
                            <th className="py-2.5 px-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800 text-slate-300">
                          {customerOrders.map((ord) => (
                            <tr key={ord.id} className="hover:bg-slate-800/30">
                              <td className="py-2.5 px-3  text-white font-semibold">{ord.id}</td>
                              <td className="py-2.5 px-3 text-slate-400">
                                {ord.created_at
                                  ? new Date(ord.created_at).toLocaleDateString("en-US", {
                                      month: "short",
                                      day: "numeric",
                                      year: "numeric",
                                    })
                                  : "N/A"}
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="text-xs uppercase  text-slate-300">
                                  {ord.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-3  text-cyan-400 font-bold">
                                {formatRupiah(ord.total || 0)}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedCustomer(null);
                                    setActiveTab("orders");
                                  }}
                                  className="min-h-[44px] px-2 text-cyan-400 hover:text-cyan-300 text-xs font-medium inline-flex items-center gap-1"
                                >
                                  <span>View in Orders</span>
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors"
              >
                Close Profile
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================== */}
      {/* MODAL 8: ITEM DETAILED SALES DASHBOARD MODAL                           */}
      {/* ====================================================================== */}
      {selectedItemAnalytics && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-4xl w-full p-6 space-y-6 my-8 shadow-2xl max-h-[90vh] flex flex-col">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-slate-800 pb-4 flex-shrink-0">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-lg bg-slate-800 flex-shrink-0 relative overflow-hidden flex items-center justify-center">
                  {selectedItemAnalytics.images && selectedItemAnalytics.images.length > 0 ? (
                    <Image
                      src={selectedItemAnalytics.images[0]}
                      alt={selectedItemAnalytics.name}
                      fill
                      className="object-cover"
                      sizes="48px"
                    />
                  ) : (
                    <Package className="w-6 h-6 text-slate-500" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-cyan-400 uppercase tracking-wider">
                      {selectedItemAnalytics.brand}
                    </span>
                    <span className="text-slate-600">•</span>
                    <span className=" text-xs text-slate-400">
                      SKU: {selectedItemAnalytics.sku}
                    </span>
                    <span className="text-slate-600">•</span>
                    <span className="text-xs text-slate-400 uppercase ">
                      {selectedItemAnalytics.category_slug}
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-white tracking-tight mt-0.5">
                    {selectedItemAnalytics.name}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Item Performance Dossier, Weekly &amp; Lifetime Sales Telemetry
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedItemAnalytics(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition"
                aria-label="Close dashboard"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Modal Content */}
            <div className="overflow-y-auto pr-1 space-y-6 flex-1 text-xs">
              {/* Top Highlights Banner: Stock Health & Run Rate */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pb-6 border-b border-slate-800/80">
                <div className="space-y-1">
                  <div className="text-xs text-slate-400 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Current Warehouse Stock</span>
                  </div>
                  <div className="text-base font-bold text-white ">
                    {selectedItemAnalytics.stock_on_hand} units available
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-xs text-slate-400 flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-purple-400" />
                    <span>Weekly Run Rate</span>
                  </div>
                  <div className="text-base font-bold text-purple-300 ">
                    {selectedItemAnalytics.weeklyUnits} units/wk ({(selectedItemAnalytics.weeklyUnits / 7).toFixed(2)}/day)
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-xs text-slate-400 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Estimated Days of Supply</span>
                  </div>
                  <div className="text-base font-bold text-emerald-400 ">
                    {selectedItemAnalytics.daysOfSupply === 999
                      ? "Ample Supply"
                      : `${selectedItemAnalytics.daysOfSupply} days remaining`}
                  </div>
                </div>
              </div>

              {/* Financials & Unit Economics Grid */}
              <div className="space-y-3 pb-6 border-b border-slate-800/80">
                <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                  <DollarSign className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Unit Economics &amp; Gross Margins</span>
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {/* Retail Price */}
                  <div>
                    <span className="text-xs text-slate-400">Retail Selling Price</span>
                    <div className="text-base font-bold text-white  mt-1">
                      {formatRupiah(selectedItemAnalytics.retail_price)}
                    </div>
                    <span className="text-[11px] text-slate-500 mt-0.5 block">Active SRP</span>
                  </div>

                  {/* Estimated Cost (COGS) */}
                  <div>
                    <span className="text-xs text-slate-400">Wholesale Cost (COGS)</span>
                    <div className="text-base font-bold text-slate-300  mt-1">
                      {formatRupiah(selectedItemAnalytics.cost_price)}
                    </div>
                    <span className="text-[11px] text-slate-500 mt-0.5 block">Distributor base</span>
                  </div>

                  {/* Gross Profit per Unit */}
                  <div>
                    <span className="text-xs text-slate-400">Profit Per Unit</span>
                    <div className="text-base font-bold text-emerald-400  mt-1">
                      {formatRupiah(selectedItemAnalytics.unitGrossProfit)}
                    </div>
                    <span className="text-[11px] text-emerald-500/80 mt-0.5 block">Per-sale margin</span>
                  </div>

                  {/* Gross Margin % */}
                  <div>
                    <span className="text-xs text-slate-400">Gross Margin %</span>
                    <div className="text-base font-bold text-cyan-400  mt-1">
                      {selectedItemAnalytics.marginPct}%
                    </div>
                    <span className="text-[11px] text-cyan-500/80 mt-0.5 block">Return on sales</span>
                  </div>
                </div>
              </div>

              {/* Trailing Performance & Volume Aggregates */}
              <div className="space-y-3 pb-6 border-b border-slate-800/80">
                <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                  <BarChart3 className="w-3.5 h-3.5 text-purple-400" />
                  <span>Sales Volume &amp; Profit Comparison</span>
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {/* 7D Revenue */}
                  <div>
                    <span className="text-xs text-slate-400">7D Gross Revenue</span>
                    <div className="text-base font-bold text-cyan-400  mt-1">
                      {formatRupiah(selectedItemAnalytics.weeklyRevenue)}
                    </div>
                    <span className="text-[11px] text-slate-400 mt-0.5 block">
                      {selectedItemAnalytics.weeklyUnits} unit(s) in last 7 days
                    </span>
                  </div>

                  {/* 7D Gross Profit */}
                  <div>
                    <span className="text-xs text-slate-400">7D Gross Profit</span>
                    <div className="text-base font-bold text-emerald-400  mt-1">
                      {formatRupiah(selectedItemAnalytics.weeklyGrossProfit)}
                    </div>
                    <span className="text-[11px] text-emerald-500/80 mt-0.5 block">Weekly net profit contribution</span>
                  </div>

                  {/* Lifetime Revenue */}
                  <div>
                    <span className="text-xs text-slate-400">Lifetime Revenue</span>
                    <div className="text-base font-bold text-slate-200  mt-1">
                      {formatRupiah(selectedItemAnalytics.lifetimeRevenue)}
                    </div>
                    <span className="text-[11px] text-slate-400 mt-0.5 block">
                      {selectedItemAnalytics.lifetimeUnits} unit(s) all-time
                    </span>
                  </div>

                  {/* Lifetime Gross Profit */}
                  <div>
                    <span className="text-xs text-slate-400">Lifetime Gross Profit</span>
                    <div className="text-base font-bold text-emerald-400  mt-1">
                      {formatRupiah(selectedItemAnalytics.lifetimeGrossProfit)}
                    </div>
                    <span className="text-[11px] text-emerald-500/80 mt-0.5 block">Total historical profit</span>
                  </div>
                </div>
              </div>

              {/* 7-Day Day-by-Day Performance Table for this Item */}
              <div className="space-y-3 pb-6 border-b border-slate-800/80">
                <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Trailing 7-Day Pacing</span>
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs divide-y divide-slate-800">
                    <thead className="text-slate-400 font-medium">
                      <tr>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Units Sold</th>
                        <th className="py-2.5 px-3">Daily Revenue</th>
                        <th className="py-2.5 px-3">Daily Gross Profit</th>
                        <th className="py-2.5 px-3">Pacing Visual</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80  text-[11px]">
                      {analyticsData.dailyBreakdown.map((d) => {
                        const dayData = selectedItemAnalytics.dailySales7D?.[d.dateStr] || {
                          units: 0,
                          revenue: 0,
                          profit: 0,
                        };
                        const hasSales = dayData.units > 0;
                        return (
                          <tr key={d.dateStr} className="hover:bg-slate-800/30">
                            <td className="py-2 px-3 font-sans">
                              <span className="text-slate-300 font-medium">{d.label}</span>{" "}
                              <span className="text-slate-500 text-[10px]">({d.dateStr})</span>
                            </td>
                            <td className="py-2 px-3">
                              <span className={hasSales ? "text-cyan-300 font-semibold" : "text-slate-600"}>
                                {dayData.units}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <span className={hasSales ? "text-white font-medium" : "text-slate-600"}>
                                {formatRupiah(dayData.revenue)}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <span className={hasSales ? "text-emerald-400 font-semibold" : "text-slate-600"}>
                                {formatRupiah(dayData.profit)}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-sans w-36">
                              <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                                <div
                                  className="bg-cyan-500 h-full rounded-full"
                                  style={{
                                    width: `${Math.min(
                                      100,
                                      selectedItemAnalytics.weeklyUnits > 0
                                        ? Math.round((dayData.units / selectedItemAnalytics.weeklyUnits) * 100)
                                        : 0
                                    )}%`,
                                  }}
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Customer Orders Breakdown Table */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                    <ShoppingBag className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Customer Orders Featuring This SKU ({selectedItemAnalytics.orders.length})</span>
                  </h4>
                  {selectedItemAnalytics.orders.length > 0 && (
                    <span className="text-[11px] text-slate-400">
                      Total Units: <strong className="text-white">{selectedItemAnalytics.lifetimeUnits}</strong>
                    </span>
                  )}
                </div>

                {selectedItemAnalytics.orders.length === 0 ? (
                  <div className="py-8 text-center text-slate-400">
                    <Package className="w-6 h-6 mx-auto mb-1.5 text-slate-600" />
                    <p className="font-medium text-slate-300 text-xs">No orders recorded for this item yet</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      New customer checkouts containing this product will automatically appear here.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-56">
                    <table className="w-full text-left text-xs divide-y divide-slate-800">
                      <thead className="bg-slate-950 text-slate-400 font-medium sticky top-0">
                        <tr>
                          <th className="py-2 px-3">Order Number</th>
                          <th className="py-2 px-3">Date</th>
                          <th className="py-2 px-3">Customer</th>
                          <th className="py-2 px-3">Qty</th>
                          <th className="py-2 px-3">Unit Price</th>
                          <th className="py-2 px-3">Line Revenue</th>
                          <th className="py-2 px-3">Gross Profit</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80  text-[11px]">
                        {selectedItemAnalytics.orders.map((record: any, idx: number) => {
                          const ord = record.order;
                          const it = record.item;
                          const lineRev = (it.unit_price || 0) * (it.quantity || 1);
                          const lineProfit = record.unitProfit * (it.quantity || 1);

                          return (
                            <tr key={`${ord.id}-${idx}`} className="hover:bg-slate-800/30">
                              <td className="py-2 px-3 text-cyan-300 font-semibold">
                                #{ord.order_number || ord.id.slice(0, 8)}
                              </td>
                              <td className="py-2 px-3 text-slate-400 font-sans">
                                {ord.created_at
                                  ? new Date(ord.created_at).toLocaleDateString("en-US", {
                                      month: "short",
                                      day: "numeric",
                                    })
                                  : "N/A"}
                              </td>
                              <td className="py-2 px-3 font-sans">
                                <div className="text-white font-medium truncate max-w-[120px]">
                                  {ord.customer_name}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate max-w-[120px]">
                                  {ord.customer_email}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-white font-bold">{it.quantity || 1}</td>
                              <td className="py-2 px-3 text-slate-300">{formatRupiah(it.unit_price || 0)}</td>
                              <td className="py-2 px-3 text-cyan-300 font-medium">{formatRupiah(lineRev)}</td>
                              <td className="py-2 px-3 text-emerald-400 font-bold">{formatRupiah(lineProfit)}</td>
                              <td className="py-2.5 px-3 font-sans">
                                <span className="text-xs uppercase  text-slate-300">
                                  {ord.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right font-sans">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedItemAnalytics(null);
                                    setActiveTab("orders");
                                  }}
                                  className="min-h-[44px] px-2 text-cyan-400 hover:text-cyan-300 text-xs font-medium inline-flex items-center gap-1"
                                >
                                  <span>View</span>
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between pt-4 border-t border-slate-800 flex-shrink-0">
              <Link href={`/admin/products/${encodeURIComponent(selectedItemAnalytics.id)}`}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 hover:text-cyan-200 border border-slate-700 text-xs font-semibold transition flex items-center gap-1.5"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Open product</span>
              </Link>

              <button
                type="button"
                onClick={() => setSelectedItemAnalytics(null)}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors"
              >
                Close Dashboard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
