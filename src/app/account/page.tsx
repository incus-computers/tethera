"use client";
import { validCustomerLocation } from "@/lib/shipping/locationValidation";
import { useTranslation } from "@/components/storefront/StorefrontProvider";
import { pickupStatusMessage } from "@/lib/storefront/pickup";
import { usePagedCollection, CollectionControls } from "@/components/ui/CollectionPager";

import { FinancialSummary } from "@/components/orders/FinancialSummary";
import { CustomerWarranty } from "@/components/orders/CustomerWarranty";
import { ReturnRequestFlow, type ClaimOrderItem } from "@/components/orders/ReturnRequestFlow";
import { formatClaimReasonLabel, isClaimFailedRma } from "@/lib/refunds/reasonLabels";
import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  User,
  Package,
  Truck,
  CheckCircle2,
  Clock,
  MapPin,
  Mail,
  Phone,
  LogOut,
  AlertCircle,
  ExternalLink,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Store,
  ShieldCheck,
  X,
  FileText,
  Sliders,
  Check,
  Building,
  Home,
  Briefcase,
  Wrench,
  Heart,
  ShoppingCart,
  Trash2,
  MessageSquare,
  RotateCcw,
} from "lucide-react";
import { useAuthStore } from "@/lib/store/useAuthStore";
import { isSyntheticPhoneEmail } from "@/lib/auth/contact";
import { useCartStore } from "@/lib/store/useCartStore";
import { useLocationStore } from "@/lib/store/useLocationStore";
import { formatRupiah } from "@/lib/utils/currency";
import { CustomerSegment } from "@/lib/types/customer";

interface OrderItemEnriched {
  id: string;
  order_id: string;
  product_id?: string | null;
  custom_build_id?: string | null;
  quantity: number;
  unit_price: number;
  is_custom_build: boolean;
  product?: {
    id: string;
    name: string;
    sku: string;
    brand: string;
    images?: string[];
    retail_price: number;
    pc_builder_slot?: string | null;
  } | null;
  customBuild?: {
    id: string;
    build_name?: string;
    platform?: string;
    total_price?: number;
    share_slug?: string;
    configuration?: Record<string, string>;
  } | null;
}

interface EnrichedOrder {
  id: string;
  order_number: string;
  customer_id?: string | null;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  fulfillment_type: "delivery" | "click_and_collect";
  pickup_store_id?: string | null;
  pickup_code?: string | null;
  shipping_address?: {
    street?: string;
    unit?: string;
    subdistrict?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    deliveryNotes?: string;
  } | null;
  courier_info?: {
    provider?: string;
    service_name?: string;
    service_code?: string;
    tracking_id?: string;
    status?: string;
    estimated_arrival?: string;
    driver_name?: string;
    driver_phone?: string;
    vehicle_plate?: string;
  } | null;
  subtotal: number;
  shipping_fee: number;
  assembly_fee: number;
  total: number;
  status: string;
  payment_method?: string | null;
  payment_reference?: string | null;
  notes?: string | null;
  created_at: string;
  paid_at?: string | null;
  items: OrderItemEnriched[];
}

interface AccountReturnCase {
  id: string;
  rma_number: string;
  order_id: string;
  order_number: string;
  order_status?: string | null;
  order_total: number;
  status: string;
  reason: string;
  customer_notes?: string | null;
  staff_response?: string | null;
  requested_at: string;
  resolved_at?: string | null;
  resolution_type?: string | null;
  resolution_outcome?: string | null;
  return_handoff_method?: string | null;
  return_courier?: string | null;
  return_tracking_number?: string | null;
  message_count: number;
  latest_message?: {
    sender_role: "customer" | "staff";
    sender_name: string;
    message: string;
    created_at: string;
  } | null;
}

const isReturnActive = (status: string) => status !== "completed" && status !== "rejected";

function formatReturnStatusShort(
  status: string,
  meta?: { resolution_type?: string | null; staff_response?: string | null }
): string {
  if (status === "rejected" && isClaimFailedRma({ status, ...meta })) {
    return "Claim Failed";
  }
  switch (status) {
    case "requested":
      return "Under Review";
    case "approved":
      return "Approved";
    case "item_received":
      return "Item Received";
    case "inspected":
      return "Inspected";
    case "completed":
      return "Resolved";
    case "rejected":
      return "Rejected";
    default:
      return status.replaceAll("_", " ");
  }
}

function formatReturnOutcomeBadge(resolutionType?: string | null, resolutionOutcome?: string | null): string | null {
  if (resolutionOutcome === "exchange") return "Unit Exchange";
  if (resolutionOutcome === "repair") return "Warranty Repair";
  if (resolutionType === "return_required") return "Return & Refund";
  if (resolutionType === "refund_only") return "Direct Refund";
  return null;
}

const accountInputClass = "w-full rounded-lg border border-slate-300 bg-slate-50 text-sm text-slate-950 placeholder-slate-500 transition-colors focus-visible:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-white dark:placeholder-zinc-500";

export default function AccountPage() {
  const {t,formatDate}=useTranslation();
  const router = useRouter();
  const { user, isAuthenticated, logout, isSigningOut, signOutError, updateProfile, initSession } = useAuthStore();
  const { setLocation } = useLocationStore();

  const [activeTab, setActiveTab] = useState<"current_orders" | "order_history" | "returns" | "warranty" | "wishlist" | "personal_data" | "address" | "preferences">("current_orders");
  const [verifyEmailInput, setVerifyEmailInput] = useState("");
  const [verifyEmailCode, setVerifyEmailCode] = useState("");
  const [verifyEmailSent, setVerifyEmailSent] = useState(false);
  const [verifyEmailDemoCode, setVerifyEmailDemoCode] = useState<string | null>(null);
  const [verifyEmailBusy, setVerifyEmailBusy] = useState(false);
  const [verifyEmailFeedback, setVerifyEmailFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const handleSendNotificationEmailCode = async () => {
    setVerifyEmailFeedback(null);
    setVerifyEmailBusy(true);
    try {
      const res = await fetch("/api/account/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", email: verifyEmailInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setVerifyEmailFeedback({ type: "error", text: data.error || "Could not send verification code." });
      } else {
        setVerifyEmailSent(true);
        setVerifyEmailDemoCode(data.demoCode || null);
        setVerifyEmailFeedback({ type: "success", text: `Verification code sent to ${data.destination}.` });
      }
    } catch {
      setVerifyEmailFeedback({ type: "error", text: "Could not send verification code. Please try again." });
    } finally {
      setVerifyEmailBusy(false);
    }
  };

  const handleVerifyNotificationEmailCode = async () => {
    setVerifyEmailFeedback(null);
    setVerifyEmailBusy(true);
    try {
      const res = await fetch("/api/account/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", email: verifyEmailInput.trim(), code: verifyEmailCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setVerifyEmailFeedback({ type: "error", text: data.error || "Invalid verification code." });
      } else {
        setVerifyEmailSent(false);
        setVerifyEmailCode("");
        setVerifyEmailDemoCode(null);
        await initSession();
        setVerifyEmailFeedback({ type: "success", text: "Notification email verified and saved." });
      }
    } catch {
      setVerifyEmailFeedback({ type: "error", text: "Could not verify email. Please try again." });
    } finally {
      setVerifyEmailBusy(false);
    }
  };

  // Wishlist State & Cart Store
  const [wishlistItems, setWishlistItems] = useState<any[]>([]);
  const [isLoadingWishlist, setIsLoadingWishlist] = useState(false);
  const [wishlistError, setWishlistError] = useState<string | null>(null);
  const { addItem: addCartItem, openCart } = useCartStore();

  const loadWishlist = useCallback(async () => {
    try {
      setIsLoadingWishlist(true);
      setWishlistError(null);
      const query = user?.id ? `?userId=${encodeURIComponent(user.id)}` : "";
      const res = await fetch(`/api/wishlist${query}`);
      if (!res.ok) throw new Error("Failed to load wishlist items.");
      const data = await res.json();
      if (data.success && Array.isArray(data.items)) {
        setWishlistItems(data.items);
      }
    } catch (err: any) {
      setWishlistError(err.message || "Failed to load wishlist.");
    } finally {
      setIsLoadingWishlist(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (activeTab === "wishlist") {
      loadWishlist();
    }
  }, [activeTab, loadWishlist]);

  const handleRemoveWishlist = async (productId: string) => {
    try {
      await fetch("/api/wishlist", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, userId: user?.id || undefined }),
      });
      setWishlistItems((prev) => prev.filter((item) => item.product_id !== productId));
    } catch (err) {
      console.error("Failed to remove item from wishlist", err);
    }
  };

  const handleMoveToCart = async (item: any) => {
    const prod = item.product;
    if (!prod) return;
    const currentPrice =
      prod.sale_price && prod.sale_price < prod.price ? prod.sale_price : prod.price;

    addCartItem({
      id: prod.id,
      sku: prod.sku || `SKU-${prod.id}`,
      name: prod.name,
      brand: prod.brand || "Tethera",
      category: prod.category || "Components",
      slot: prod.slot || "custom",
      price: currentPrice,
      originalPrice: prod.price,
      sale_price: prod.sale_price ?? null,
      image: prod.images?.[0] || prod.image || "/images/placeholder.png",
      images: prod.images || (prod.image ? [prod.image] : []),
      inStock: prod.inStock ?? (prod.stockCount > 0),
      stockCount: prod.stockCount ?? 10,
      specs: prod.specs || {},
    });
    await handleRemoveWishlist(item.product_id);
    openCart();
  };

  // Orders State
  const orderPage=usePagedCollection<EnrichedOrder>(`/api/account/orders?scope=${activeTab === "order_history" ? "past" : "current"}`,"orders",Boolean(user));
  const {rows:orders,loading:isLoadingOrders,error:ordersError}=orderPage;
  const [selectedOrder, setSelectedOrder] = useState<EnrichedOrder | null>(null);
  const [expandedReturnOrderNumber, setExpandedReturnOrderNumber] = useState<string | null>(null);
  const [accountReturns, setAccountReturns] = useState<AccountReturnCase[]>([]);
  const [loadingReturns, setLoadingReturns] = useState(false);
  const [returnsError, setReturnsError] = useState<string | null>(null);
  const [cancelModalOrder, setCancelModalOrder] = useState<EnrichedOrder | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSuccess, setCancelSuccess] = useState<string | null>(null);
  const canRequestReturn = (order: EnrichedOrder) =>
    Boolean(order.paid_at) && !["cancelled", "rejected"].includes(String(order.status || "").toLowerCase());
  const canCustomerCancel = (order: EnrichedOrder) =>
    ["order_received", "pending_payment", "payment_received"].includes(String(order.status || "").toLowerCase());

  const handleConfirmCustomerCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelModalOrder) return;
    setCancellingOrder(true);
    setCancelError(null);
    try {
      const res = await fetch("/api/account/orders/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: cancelModalOrder.id,
          reason: cancelReason.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not cancel order.");
      }
      setCancelSuccess(data.message || `Order ${cancelModalOrder.order_number} cancelled.`);
      setCancelModalOrder(null);
      setCancelReason("");
      await fetchOrders();
    } catch (err: any) {
      setCancelError(err?.message || "Failed to cancel order.");
    } finally {
      setCancellingOrder(false);
    }
  };

  // Personal Info Form State
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [personalSaveNotice, setPersonalSaveNotice] = useState<string | null>(null);
  const [isSavingPersonal, setIsSavingPersonal] = useState(false);

  // Address Form State
  const [street, setStreet] = useState("");
  const [unit, setUnit] = useState("");
  const [subdistrict, setSubdistrict] = useState("");
  const [city, setCity] = useState("");
  const [province, setProvince] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [addressLabel, setAddressLabel] = useState<"Home" | "Office" | "Workshop" | "Other">("Home");
  const [deliveryNotes, setDeliveryNotes] = useState("");
  const [addressSaveNotice, setAddressSaveNotice] = useState<string | null>(null);
  const [isSavingAddress, setIsSavingAddress] = useState(false);

  // Notification Preferences State
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [prefSaveNotice, setPrefSaveNotice] = useState<string | null>(null);

  useEffect(() => {
    initSession();
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      if (tabParam && ["current_orders", "order_history", "returns", "warranty", "wishlist", "personal_data", "address", "preferences"].includes(tabParam)) {
        setActiveTab(tabParam as any);
      }
    }
  }, [initSession]);

  // Sync user profile state
  useEffect(() => {
    if (user) {
      setFullName(user.fullName || "");
      setPhone(user.phone || "");
      setStreet(user.address?.street || "");
      setUnit(user.address?.unit || "");
      setSubdistrict(user.address?.subdistrict || "");
      setCity(user.address?.city || "");
      setProvince(user.address?.province || "");
      setPostalCode(user.address?.postalCode || "");
      setAddressLabel((user.address?.label as any) || "Home");
      setDeliveryNotes(user.address?.deliveryNotes || "");
      setMarketingOptIn(user.marketing?.marketingOptIn ?? false);
    }
  }, [user]);

  const loadAccountReturns = useCallback(async (opts?: { silent?: boolean }) => {
    if (!user) return;
    const silent = opts?.silent === true;
    if (!silent) {
      setLoadingReturns(true);
      setReturnsError(null);
    }
    try {
      const res = await fetch("/api/account/returns", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not load return cases.");
      }
      setAccountReturns(Array.isArray(data.returns) ? data.returns : []);
    } catch (err: any) {
      if (!silent) {
        setReturnsError(err?.message || "Failed to load return cases.");
      }
    } finally {
      if (!silent) {
        setLoadingReturns(false);
      }
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setAccountReturns([]);
      return;
    }
    void loadAccountReturns();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadAccountReturns({ silent: true });
      }
    }, 10000);
    return () => window.clearInterval(timer);
  }, [user, loadAccountReturns]);

  const returnsByOrderId = React.useMemo(() => {
    const map = new Map<string, AccountReturnCase[]>();
    for (const r of accountReturns) {
      const list = map.get(r.order_id) || [];
      list.push(r);
      map.set(r.order_id, list);
    }
    return map;
  }, [accountReturns]);

  const activeReturnCases = React.useMemo(
    () => accountReturns.filter((r) => isReturnActive(r.status)),
    [accountReturns]
  );
  const pastReturnCases = React.useMemo(
    () => accountReturns.filter((r) => !isReturnActive(r.status)),
    [accountReturns]
  );

  const toggleReturnDrawer = (orderNumber: string) => {
    setExpandedReturnOrderNumber((prev) => (prev === orderNumber ? null : orderNumber));
  };

  const toClaimOrderItems = (order: EnrichedOrder): ClaimOrderItem[] =>
    order.items.map((item) => ({
      id: item.id,
      name: item.is_custom_build
        ? item.customBuild?.build_name || "Custom Gaming Rig"
        : item.product?.name || "Hardware Component",
      variant: null,
      quantity: item.quantity,
      unit_price: item.unit_price,
    }));

  const fetchOrders = () => {
    orderPage.reload();
    void loadAccountReturns();
  };

  // Separate active vs past orders
  const isPastStatus = (st: string) =>
    ["completed", "delivered", "delivery_arrived", "collected", "finished", "cancelled", "rejected", "refunded"].includes(st);

  const currentOrders = orders.filter((o) => !isPastStatus(o.status));
  const pastOrders = orders.filter((o) => isPastStatus(o.status));

  // Save Personal Info
  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsSavingPersonal(true);
    setPersonalSaveNotice(null);

    const res = await updateProfile({
      fullName: fullName.trim(),
      phone: phone.trim(),
    });

    setIsSavingPersonal(false);
    if (res.success) {
      setPersonalSaveNotice("Personal information updated successfully.");
      setTimeout(() => setPersonalSaveNotice(null), 3000);
    } else {
      setPersonalSaveNotice(res.error || "Failed to update profile.");
    }
  };

  // Save Address
  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsSavingAddress(true);
    setAddressSaveNotice(null);

    const newAddress = {
      ...user.address,
      street: street.trim(),
      unit: unit.trim(),
      subdistrict: subdistrict.trim(),
      city: city.trim(),
      province: province.trim(),
      postalCode: postalCode.trim(),
      label: addressLabel,
      deliveryNotes: deliveryNotes.trim(),
    };

    const res = await updateProfile({
      phone: phone.trim(),
      address: newAddress,
    });

    setIsSavingAddress(false);
    if (res.success) {
      const location={address:street,city,subdistrict,province,postalCode};
      if(validCustomerLocation(location))setLocation(location);
      else useLocationStore.getState().clearLocation();

      setAddressSaveNotice("Shipping address saved and synced for courier deliveries.");
      setTimeout(() => setAddressSaveNotice(null), 3500);
    } else {
      setAddressSaveNotice(res.error || "Failed to save address.");
    }
  };

  // Save Notification Preferences
  const handleSavePreferences = async (newOptIn: boolean) => {
    if (!user) return;
    setMarketingOptIn(newOptIn);
    setPrefSaveNotice(null);

    const res = await updateProfile({
      marketing: {
        ...user.marketing,
        marketingOptIn: newOptIn,
      },
    });

    if (res.success) {
      setPrefSaveNotice("Notification preferences updated.");
      setTimeout(() => setPrefSaveNotice(null), 2500);
    }
  };

  // Sync to courier selector
  const handlePushAddressToCourier = () => {
    if (!user?.address || !validCustomerLocation({address:user.address.street,city:user.address.city,subdistrict:user.address.subdistrict,province:user.address.province,postalCode:user.address.postalCode})) {
      alert("Please enter and save your street address first.");
      return;
    }
    setLocation({
      address: `${user.address.street}, ${user.address.subdistrict}`,
      city: user.address.city,
      subdistrict: user.address.subdistrict,
      postalCode: user.address.postalCode,
      province:user.address.province,
    });
    alert("Saved address loaded into courier delivery selector.");
  };

  // Status human label
  const getStatusLabel = (status: string) => {
    switch (status) {
      case "order_received":
      case "pending_payment":
        return { label: "Order Placed", color: "text-amber-800 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60" };
      case "payment_received":
      case "order_accepted":
        return { label: "Payment Confirmed", color: "text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/60" };
      case "finding_stock":
        return { label: "Allocating Stock", color: "text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/60" };
      case "assembly_in_progress":
        return { label: "Rig Assembly in Progress", color: "text-purple-700 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-800/60" };
      case "testing_bench":
        return { label: "BIOS & 24h Stress Testing", color: "text-purple-700 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-800/60" };
      case "ready_for_pickup":
        return { label: "Ready for Store Pickup", color: "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60" };
      case "finding_courier":
        return { label: "Dispatching Courier", color: "text-cyan-800 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-950/40 border-cyan-200 dark:border-cyan-800/60" };
      case "on_delivery":
      case "shipped":
        return { label: "Out for Delivery", color: "text-cyan-800 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-950/40 border-cyan-200 dark:border-cyan-800/60" };
      case "delivery_arrived":
      case "collected":
        return { label: t("Completed"), color: "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60" };
      case "cancelled":
        return { label: t("Cancelled"), color: "text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/60" };
      case "refunded":
        return { label: t("Refunded"), color: "text-slate-600 dark:text-zinc-400 bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-800" };
      default:
        return { label: status.replace(/_/g, " "), color: "text-slate-700 dark:text-zinc-300 bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-800" };
    }
  };

  // Step tracker calculation (0 to 4)
  const getOrderStep = (status: string, fulfillmentType: "delivery" | "click_and_collect") => {
    if (["order_received", "pending_payment"].includes(status)) return 0;
    if (["payment_received", "order_accepted", "finding_stock"].includes(status)) return 1;
    if (["assembly_in_progress", "testing_bench"].includes(status)) return 2;
    if (["finding_courier", "on_delivery", "shipped", "ready_for_pickup"].includes(status)) return 3;
    if (["delivery_arrived", "collected"].includes(status)) return 4;
    return 1;
  };

  if (!isAuthenticated || !user) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-md w-full bg-white dark:bg-zinc-900/70 border border-slate-200 dark:border-zinc-800 rounded-xl p-8 text-center shadow-sm">
          <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 flex items-center justify-center mx-auto text-slate-700 dark:text-zinc-300 mb-4">
            <User className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-semibold text-slate-950 dark:text-white">Sign in to Incus Computers</h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400 mt-2 mb-6">
            Sign in to track your current orders, review order history, and update your personal details.
          </p>

          <div className="space-y-3">
            <Link
              href={activeTab === "warranty" ? "/auth?from=warranty" : "/auth"}
              className="block w-full py-2.5 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Sign in or create account
            </Link>
            <Link
              href="/"
              className="block w-full py-2 rounded-lg text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
            >
              Return to store
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 py-10">
      <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-6 lg:px-8 xl:px-12 2xl:px-16 space-y-6">
        {/* Profile Header Summary */}
        <div className="bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700 text-slate-950 dark:text-white font-bold text-lg flex items-center justify-center">
              {user.fullName ? user.fullName.charAt(0).toUpperCase() : "U"}
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-950 dark:text-white">{user.fullName}</h1>
              <div className="text-xs text-slate-600 dark:text-zinc-400 flex flex-wrap items-center gap-2 mt-1">
                <span className="flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5 text-slate-600 dark:text-zinc-500" />
                  {isSyntheticPhoneEmail(user.email) ? "No verified email yet" : user.email}
                </span>
                {user.phone && (
                  <>
                    <span>•</span>
                    <span className="flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5 text-slate-600 dark:text-zinc-500" />
                      {user.phone}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            <button
              type="button"
              disabled={isSigningOut}
              onClick={async () => {
                if (await logout()) router.replace("/auth");
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-300 dark:border-zinc-700/80 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:opacity-60"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t(isSigningOut ? "Signing out…" : "Sign out")}</span>
            </button>
            {signOutError && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{t(signOutError)}</p>}
          </div>
        </div>

        {/* Overview Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => {orderPage.setQuery(q=>({...q,page:1}));setActiveTab("current_orders");}}
            className="p-4 rounded-xl bg-white dark:bg-zinc-900/40 hover:bg-slate-50 dark:hover:bg-zinc-900/70 border border-slate-200 dark:border-zinc-800 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-zinc-400 font-medium">
              <span>Active Orders</span>
              <Package className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            </div>
            <div className="text-2xl font-bold text-slate-950 dark:text-white mt-1">
              {orderPage.stats?.current ?? currentOrders.length}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-zinc-500 mt-0.5">
              {currentOrders.length > 0 ? "Tracking live in progress" : "No orders pending"}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {orderPage.setQuery(q=>({...q,page:1}));setActiveTab("order_history");}}
            className="p-4 rounded-xl bg-white dark:bg-zinc-900/40 hover:bg-slate-50 dark:hover:bg-zinc-900/70 border border-slate-200 dark:border-zinc-800 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-zinc-400 font-medium">
              <span>{t("Past Orders")}</span>
              <FileText className="w-4 h-4 text-slate-600 dark:text-zinc-400" />
            </div>
            <div className="text-2xl font-bold text-slate-950 dark:text-white mt-1">
              {orderPage.stats?.past ?? pastOrders.length}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-zinc-500 mt-0.5">
              Completed and fulfilled
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("address")}
            className="p-4 rounded-xl bg-white dark:bg-zinc-900/40 hover:bg-slate-50 dark:hover:bg-zinc-900/70 border border-slate-200 dark:border-zinc-800 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-zinc-400 font-medium">
              <span>{t("Delivery Address")}</span>
              <MapPin className="w-4 h-4 text-cyan-800 dark:text-cyan-400" />
            </div>
            <div className="text-sm font-semibold text-slate-950 dark:text-white mt-1 truncate">
              {user.address?.street ? `${user.address.street}` : "No address saved"}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-zinc-500 mt-0.5 truncate">
              {user.address?.city ? `${user.address.city}, ${user.address.postalCode}` : "Add an address for fast checkout"}
            </div>
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-1 border-b border-slate-200 dark:border-zinc-800 overflow-x-auto scrollbar-none pb-1">
          <button
            onClick={() => {orderPage.setQuery(q=>({...q,page:1}));setActiveTab("current_orders");}}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
              activeTab === "current_orders"
                ? "bg-slate-100 dark:bg-zinc-800 text-slate-950 dark:text-white font-semibold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <Package className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>{t("Current orders")}</span>
            {currentOrders.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500 text-zinc-950 font-bold">
                {orderPage.stats?.current ?? currentOrders.length}
              </span>
            )}
          </button>

          <button
            onClick={() => {orderPage.setQuery(q=>({...q,page:1}));setActiveTab("order_history");}}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
              activeTab === "order_history"
                ? "bg-slate-100 dark:bg-zinc-800 text-slate-950 dark:text-white font-semibold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-slate-600 dark:text-zinc-400" />
            <span>{t("Order history")}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("returns");
              void loadAccountReturns();
            }}
            aria-pressed={activeTab === "returns"}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 cursor-pointer ${
              activeTab === "returns"
                ? "bg-slate-100 dark:bg-zinc-800 text-slate-950 dark:text-white font-semibold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
            <span>Returns &amp; Refunds</span>
            {activeReturnCases.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-orange-500 text-white font-bold">
                {activeReturnCases.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("warranty")}
            aria-pressed={activeTab === "warranty"}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
              activeTab === "warranty" ? "bg-slate-100 dark:bg-zinc-800 text-slate-950 dark:text-white font-semibold" : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>Warranty</span>
          </button>

          <button
            onClick={() => setActiveTab("wishlist")}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
              activeTab === "wishlist"
                ? "bg-slate-100 dark:bg-zinc-800 text-slate-950 dark:text-white font-semibold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <Heart className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400" />
            <span>Saved Wishlist</span>
            {wishlistItems.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-600 dark:bg-rose-500 text-white font-bold">
                {wishlistItems.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("personal_data")}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
              activeTab === "personal_data"
                ? "bg-slate-100 dark:bg-zinc-800 text-slate-950 dark:text-white font-semibold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <User className="w-3.5 h-3.5 text-slate-600 dark:text-zinc-400" />
            <span>Personal details</span>
          </button>

          <button
            onClick={() => setActiveTab("address")}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
              activeTab === "address"
                ? "bg-slate-100 dark:bg-zinc-800 text-slate-950 dark:text-white font-semibold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <MapPin className="w-3.5 h-3.5 text-slate-600 dark:text-zinc-400" />
            <span>{t("Shipping address")}</span>
          </button>

          <button
            onClick={() => setActiveTab("preferences")}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
              activeTab === "preferences"
                ? "bg-slate-100 dark:bg-zinc-800 text-slate-950 dark:text-white font-semibold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
            }`}
          >
            <Sliders className="w-3.5 h-3.5 text-slate-600 dark:text-zinc-400" />
            <span>{t("Preferences")}</span>
          </button>

          <button
            type="button"
            onClick={fetchOrders}
            title="Refresh Orders"
            className="ml-auto p-2 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingOrders ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* ========================================================================= */}
        {/* TAB 1: CURRENT ORDERS (LIVE TRACKING) */}
        {/* ========================================================================= */}
        {(activeTab === "current_orders" || activeTab === "order_history") && <CollectionControls meta={orderPage.meta} query={orderPage.query} onQuery={orderPage.setQuery} loading={orderPage.loading} error={orderPage.error} />}
        {activeTab === "warranty" && <CustomerWarranty key={user.id} />}
        {activeTab === "returns" && (
          <div className="space-y-5 animate-panel-reveal">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-950 dark:text-white">Returns &amp; Refunds</h2>
                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                  Track ongoing disputes, return handoff instructions, store messages, and resolved cases.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingReturns}
                onClick={() => void loadAccountReturns()}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-800 dark:text-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingReturns ? "animate-spin" : ""}`} />
                <span>{loadingReturns ? "Refreshing..." : "Refresh"}</span>
              </button>
            </div>

            {loadingReturns && accountReturns.length === 0 && (
              <div className="p-8 text-center bg-white dark:bg-zinc-900/40 border border-slate-200 dark:border-zinc-800 rounded-xl">
                <RefreshCw className="w-5 h-5 text-emerald-700 dark:text-emerald-400 animate-spin mx-auto mb-2" />
                <p className="text-xs text-slate-600 dark:text-zinc-400">Loading your return and refund cases...</p>
              </div>
            )}

            {returnsError && (
              <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200 text-xs flex flex-wrap items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{returnsError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void loadAccountReturns()}
                  className="min-h-[44px] px-3 rounded-lg border border-red-300 dark:border-red-700 font-semibold cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {!loadingReturns && !returnsError && accountReturns.length === 0 && (
              <div className="bg-white dark:bg-zinc-900/40 border border-slate-200 dark:border-zinc-800 rounded-xl p-10 text-center space-y-2">
                <RotateCcw className="w-9 h-9 text-slate-400 dark:text-zinc-600 mx-auto" />
                <h3 className="text-sm font-semibold text-slate-950 dark:text-white">No return or refund cases yet</h3>
                <p className="text-xs text-slate-600 dark:text-zinc-400 max-w-sm mx-auto">
                  If an item arrives defective or damaged, open a return case directly from your order card in Current Orders or Order History.
                </p>
              </div>
            )}

            {activeReturnCases.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300">
                  Ongoing Cases ({activeReturnCases.length})
                </h3>
                <div className="space-y-3">
                  {activeReturnCases.map((rc) => {
                    const outcomeLabel = formatReturnOutcomeBadge(rc.resolution_type, rc.resolution_outcome);
                    const needsHandoff =
                      rc.resolution_type === "return_required" &&
                      rc.status === "approved" &&
                      !rc.return_handoff_method;
                    const isExpanded = expandedReturnOrderNumber === rc.order_number;
                    return (
                      <div
                        key={rc.id}
                        className="bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-xl p-4 sm:p-5 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-slate-950 dark:text-white">
                                {rc.rma_number}
                              </span>
                              <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-orange-500/15 text-orange-700 dark:text-orange-300">
                                {formatReturnStatusShort(rc.status, rc)}
                              </span>
                              {outcomeLabel && (
                                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-sky-500/15 text-sky-700 dark:text-sky-300">
                                  {outcomeLabel}
                                </span>
                              )}
                              {needsHandoff && (
                                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-orange-500 text-white">
                                  Action Needed: Choose Return Method
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-zinc-400">
                              Order <strong className="font-mono text-slate-800 dark:text-zinc-200">{rc.order_number}</strong> · {formatClaimReasonLabel(rc.reason)} · Raised {formatDate(rc.requested_at)}
                            </p>
                          </div>

                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleReturnDrawer(rc.order_number)}
                            className="min-h-[44px] px-3.5 py-2 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 text-orange-700 dark:text-orange-300 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>
                              {isExpanded
                                ? "Hide Case"
                                : `Open Case & Chat${rc.message_count > 0 ? ` (${rc.message_count})` : ""}`}
                            </span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </div>

                        {!isExpanded && rc.staff_response && (
                          <div className="rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 px-3.5 py-2.5 text-xs text-slate-700 dark:text-zinc-300">
                            <span className="font-semibold text-slate-900 dark:text-white">Store update: </span>
                            {rc.staff_response}
                          </div>
                        )}

                        {!isExpanded && rc.latest_message && (
                          <p className="text-xs text-slate-600 dark:text-zinc-400 truncate">
                            Latest message from <strong className="text-slate-800 dark:text-zinc-200">{rc.latest_message.sender_name}</strong>: &ldquo;{rc.latest_message.message}&rdquo;
                          </p>
                        )}

                        {isExpanded && (
                          <div className="pt-4 mt-2 border-t border-slate-200 dark:border-zinc-800 animate-panel-reveal">
                            <ReturnRequestFlow
                              embedded
                              lockedOrderNumber={rc.order_number}
                              onUpdated={() => {
                                void fetchOrders();
                              }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {pastReturnCases.length > 0 && (
              <div className="space-y-3 pt-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                  Past &amp; Resolved Cases ({pastReturnCases.length})
                </h3>
                <div className="space-y-2.5">
                  {pastReturnCases.map((rc) => {
                    const outcomeLabel = formatReturnOutcomeBadge(rc.resolution_type, rc.resolution_outcome);
                    const isCompleted = rc.status === "completed";
                    const isExpanded = expandedReturnOrderNumber === rc.order_number;
                    return (
                      <div
                        key={rc.id}
                        className="bg-white dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800 rounded-xl p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-slate-950 dark:text-white">
                                {rc.rma_number}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                                  isCompleted
                                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                    : "bg-red-500/15 text-red-700 dark:text-red-300"
                                }`}
                              >
                                {formatReturnStatusShort(rc.status, rc)}
                              </span>
                              {outcomeLabel && (
                                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                                  {outcomeLabel}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-zinc-400">
                              Order <strong className="font-mono text-slate-800 dark:text-zinc-200">{rc.order_number}</strong> · {formatClaimReasonLabel(rc.reason)} · Raised {formatDate(rc.requested_at)}
                            </p>
                          </div>

                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleReturnDrawer(rc.order_number)}
                            className="min-h-[44px] px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
                          >
                            <span>{isExpanded ? "Hide Case Record" : "View Case Record"}</span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="pt-4 border-t border-slate-200 dark:border-zinc-800 animate-panel-reveal">
                            <ReturnRequestFlow
                              embedded
                              lockedOrderNumber={rc.order_number}
                              onUpdated={() => {
                                void fetchOrders();
                              }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
        {activeTab === "current_orders" && (
          <div className="space-y-4">
            {isLoadingOrders && orders.length === 0 && (
              <div className="p-8 text-center bg-white dark:bg-zinc-900/40 border border-slate-200 dark:border-zinc-800 rounded-xl">
                <RefreshCw className="w-5 h-5 text-emerald-700 dark:text-emerald-400 animate-spin mx-auto mb-2" />
                <p className="text-xs text-slate-600 dark:text-zinc-400">Loading your current orders...</p>
              </div>
            )}

            {ordersError && (
              <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-700 dark:text-red-400 shrink-0" />
                <span>{t(ordersError)}</span>
              </div>
            )}

            {!isLoadingOrders && currentOrders.length === 0 && (
              <div className="bg-white dark:bg-zinc-900/40 border border-slate-200 dark:border-zinc-800 rounded-xl p-10 text-center">
                <Package className="w-10 h-10 text-slate-500 dark:text-zinc-600 mx-auto mb-3" />
                <h3 className="text-sm font-semibold text-slate-950 dark:text-white">No active orders</h3>
                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1 max-w-sm mx-auto">
                  You do not have any orders in transit or awaiting pickup right now.
                </p>
                <div className="mt-5 flex justify-center gap-3">
                  <Link
                    href="/components"
                    className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-950 dark:text-white text-xs font-medium transition-colors"
                  >
                    Browse components
                  </Link>
                  <Link
                    href="/builder"
                    className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold transition-colors"
                  >
                    PC configurator
                  </Link>
                </div>
              </div>
            )}

            {currentOrders.map((order) => {
              const statusInfo = getStatusLabel(order.status);
              const currentStep = getOrderStep(order.status, order.fulfillment_type);
              const isDelivery = order.fulfillment_type === "delivery";
              const orderReturns = returnsByOrderId.get(order.id) || [];
              const activeOrderReturns = orderReturns.filter((r) => isReturnActive(r.status));
              const activeOrderReturn = activeOrderReturns[0] || null;
              const hasAnyOrderReturn = orderReturns.length > 0;

              const steps = isDelivery
                ? ["Placed", "Confirmed", "Assembling / Prep", "On delivery", "Delivered"]
                : ["Placed", "Confirmed", "Assembling / Prep", "Ready for pickup", "Collected"];

              return (
                <div
                  key={order.id}
                  className="bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-xl p-5 space-y-4 hover:border-slate-300 dark:hover:border-zinc-700 transition-colors"
                >
                  {/* Order Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-zinc-800/80 pb-3.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-950 dark:text-white tracking-tight">
                          {order.order_number}
                        </span>
                        <span className={`px-2 py-0.5 rounded text-[11px] font-medium border ${statusInfo.color}`}>
                          {statusInfo.label}
                        </span>
                        {activeOrderReturn && (
                          <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-orange-500/15 text-orange-700 dark:text-orange-300">
                            {activeOrderReturns.length > 1
                              ? `${activeOrderReturns.length} Ongoing Disputes`
                              : `Dispute Ongoing · ${formatReturnStatusShort(activeOrderReturn.status, activeOrderReturn)}`}
                          </span>
                        )}
                        {!activeOrderReturn && hasAnyOrderReturn && (
                          <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                            Return Case Closed
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5">
                        Placed on {formatDate(order.created_at)}
                      </p>
                    </div>

                    <div className="text-right">
                      <div className="text-sm font-bold text-slate-950 dark:text-white">
                        {formatRupiah(order.total)}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-zinc-400">
                        {isDelivery ? "Courier delivery" : "Store Click & Collect"}
                      </div>
                    </div>
                  </div>

                  {/* Visual Stepper Tracker */}
                  <div className="pt-1 pb-2">
                    <div className="grid grid-cols-5 gap-2 text-center">
                      {steps.map((stepName, idx) => {
                        const isDone = idx < currentStep;
                        const isCurrent = idx === currentStep;
                        return (
                          <div key={stepName} className="space-y-1.5">
                            <div className="flex items-center">
                              <div
                                className={`w-full h-1 rounded-full ${
                                  idx === 0
                                    ? "bg-transparent"
                                    : idx <= currentStep
                                    ? "bg-emerald-500"
                                    : "bg-slate-100 dark:bg-zinc-800"
                                }`}
                              />
                              <div
                                className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px] font-bold ${
                                  isDone
                                    ? "bg-emerald-500 text-zinc-950"
                                    : isCurrent
                                    ? "bg-emerald-400 text-zinc-950 ring-4 ring-emerald-500/20"
                                    : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-500"
                                }`}
                              >
                                {isDone ? "✓" : idx + 1}
                              </div>
                              <div
                                className={`w-full h-1 rounded-full ${
                                  idx === steps.length - 1
                                    ? "bg-transparent"
                                    : idx < currentStep
                                    ? "bg-emerald-500"
                                    : "bg-slate-100 dark:bg-zinc-800"
                                }`}
                              />
                            </div>
                            <p
                              className={`text-[11px] leading-tight ${
                                isCurrent
                                  ? "text-slate-950 dark:text-white font-semibold"
                                  : isDone
                                  ? "text-slate-700 dark:text-zinc-300"
                                  : "text-slate-500 dark:text-zinc-600"
                              }`}
                            >
                              {stepName}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Fulfillment Specific Card: Courier or Pickup PIN */}
                  {isDelivery ? (
                    <div className="bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex items-start gap-2.5">
                        <Truck className="w-4 h-4 text-cyan-800 dark:text-cyan-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-medium text-slate-800 dark:text-zinc-200">
                            {order.courier_info?.service_name || "Express Courier"}
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5">
                            {order.courier_info?.tracking_id ? (
                              <span>Tracking ID: <span className="font-mono text-slate-700 dark:text-zinc-300">{order.courier_info.tracking_id}</span></span>
                            ) : (
                              <span>Driver dispatching from fulfillment hub</span>
                            )}
                          </div>
                          {order.shipping_address?.street && (
                            <div className="text-[11px] text-slate-600 dark:text-zinc-500 mt-0.5">
                              Destination: {order.shipping_address.street}, {order.shipping_address.subdistrict}
                            </div>
                          )}
                        </div>
                      </div>

                      {order.courier_info?.estimated_arrival && (
                        <div className="text-right">
                          <span className="text-[10px] text-slate-600 dark:text-zinc-500 uppercase tracking-wider block">Estimated</span>
                          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{order.courier_info.estimated_arrival}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex items-start gap-2.5">
                        <Store className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-medium text-slate-800 dark:text-zinc-200">
                            Incus Store
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5">
                            Mangga Dua Mall Lt. 3 No. 36, Jakarta Pusat
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-zinc-500 mt-0.5">
                            {t(pickupStatusMessage(order.status))}
                          </div>
                        </div>
                      </div>

                      {order.pickup_code && (
                        <div className="text-right bg-white dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700/80 px-3 py-1.5 rounded-lg">
                          <span className="text-[10px] text-slate-600 dark:text-zinc-400 uppercase tracking-wider block">Pickup PIN</span>
                          <span className="text-sm font-mono font-bold text-emerald-700 dark:text-emerald-400 tracking-wider">
                            {order.pickup_code}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Items Preview */}
                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                      Items in this order ({order.items.length}):
                    </div>
                    <div className="space-y-1.5">
                      {order.items.slice(0, 3).map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between text-xs py-1 border-b border-slate-200 dark:border-zinc-800/40 last:border-none"
                        >
                          <div className="flex items-center gap-2 truncate pr-2">
                            <span className="text-slate-600 dark:text-zinc-500 font-mono text-[11px]">
                              {item.quantity}x
                            </span>
                            <span className="text-slate-800 dark:text-zinc-200 truncate">
                              {item.is_custom_build
                                ? (item.customBuild?.build_name || "Custom Rig Configuration")
                                : (item.product?.name || "Hardware Component")}
                            </span>
                          </div>
                          <span className="text-slate-600 dark:text-zinc-400 whitespace-nowrap">
                            {formatRupiah(item.unit_price * item.quantity)}
                          </span>
                        </div>
                      ))}
                      {order.items.length > 3 && (
                        <p className="text-[11px] text-slate-600 dark:text-zinc-500 pt-0.5">
                          + {order.items.length - 3} more item(s)
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="pt-2 flex flex-wrap justify-end gap-2">
                    {canCustomerCancel(order) && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelError(null);
                          setCancelReason("");
                          setCancelModalOrder(order);
                        }}
                        className="min-h-[44px] px-3.5 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-700 dark:text-red-300 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel Order</span>
                      </button>
                    )}
                    {(hasAnyOrderReturn || canRequestReturn(order)) && (() => {
                      const isExpanded = expandedReturnOrderNumber === order.order_number;
                      return (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => toggleReturnDrawer(order.order_number)}
                          className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
                            activeOrderReturn
                              ? "bg-orange-500/15 hover:bg-orange-500/25 text-orange-700 dark:text-orange-300 focus-visible:ring-orange-400"
                              : "bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 focus-visible:ring-zinc-400"
                          }`}
                        >
                          {activeOrderReturn ? (
                            <>
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>
                                {isExpanded
                                  ? activeOrderReturns.length > 1
                                    ? "Hide Return Cases"
                                    : "Hide Return Case"
                                  : activeOrderReturns.length > 1
                                  ? `View Return Cases (${activeOrderReturns.length})`
                                  : `View Return Case (${activeOrderReturn.rma_number})`}
                              </span>
                            </>
                          ) : hasAnyOrderReturn ? (
                            <>
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>{isExpanded ? "Hide Return Case" : "View Return Case"}</span>
                            </>
                          ) : (
                            <>
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>{isExpanded ? "Hide Return Form" : "Return / Refund"}</span>
                            </>
                          )}
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => setSelectedOrder(order)}
                      className="min-h-[44px] px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>View order details</span>
                    </button>
                  </div>

                  {expandedReturnOrderNumber === order.order_number && (
                    <div className="pt-4 mt-2 border-t border-slate-200 dark:border-zinc-800 animate-panel-reveal">
                      <ReturnRequestFlow
                        embedded
                        lockedOrderNumber={order.order_number}
                        initialItems={toClaimOrderItems(order)}
                        onUpdated={() => {
                          void fetchOrders();
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 2: ORDER HISTORY (COMPLETED & PREVIOUS) */}
        {/* ========================================================================= */}
        {activeTab === "order_history" && (
          <div className="space-y-4">
            {pastOrders.length === 0 ? (
              <div className="bg-white dark:bg-zinc-900/40 border border-slate-200 dark:border-zinc-800 rounded-xl p-10 text-center">
                <Clock className="w-10 h-10 text-slate-500 dark:text-zinc-600 mx-auto mb-3" />
                <h3 className="text-sm font-semibold text-slate-950 dark:text-white">No previous orders</h3>
                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">
                  Once your current orders are fulfilled or completed, they will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {pastOrders.map((order) => {
                  const statusInfo = getStatusLabel(order.status);
                  const orderReturns = returnsByOrderId.get(order.id) || [];
                  const activeOrderReturn = orderReturns.find((r) => isReturnActive(r.status)) || null;
                  const hasAnyOrderReturn = orderReturns.length > 0;
                  const isExpanded = expandedReturnOrderNumber === order.order_number;
                  return (
                    <div
                      key={order.id}
                      className="bg-white dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800 rounded-xl p-4 space-y-3 hover:border-slate-300 dark:hover:border-zinc-700 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-950 dark:text-white">
                              {order.order_number}
                            </span>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${statusInfo.color}`}>
                              {statusInfo.label}
                            </span>
                            {activeOrderReturn && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-orange-500/15 text-orange-700 dark:text-orange-300">
                                Dispute Ongoing · {formatReturnStatusShort(activeOrderReturn.status)}
                              </span>
                            )}
                            {!activeOrderReturn && hasAnyOrderReturn && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                                Return Case Closed
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5">
                            {formatDate(order.created_at)} • {order.items.length} item(s) • {order.fulfillment_type === "delivery" ? t("Courier") : "Store Pickup"}
                          </p>
                        </div>

                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <div className="text-sm font-bold text-slate-950 dark:text-white">
                              {formatRupiah(order.total)}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-zinc-500">
                              {order.payment_method || "Paid"}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {(hasAnyOrderReturn || canRequestReturn(order)) && (
                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                onClick={() => toggleReturnDrawer(order.order_number)}
                                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
                                  activeOrderReturn
                                    ? "bg-orange-500/15 hover:bg-orange-500/25 text-orange-700 dark:text-orange-300 focus-visible:ring-orange-400"
                                    : "bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 focus-visible:ring-zinc-400"
                                }`}
                              >
                                <span>
                                  {isExpanded
                                    ? "Hide Return Case"
                                    : activeOrderReturn
                                    ? `View Return Case (${activeOrderReturn.rma_number})`
                                    : hasAnyOrderReturn
                                    ? "View Return Case"
                                    : "Return / Refund"}
                                </span>
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedOrder(order)}
                              className="min-h-[44px] px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
                            >
                              {t("Details")}</button>
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="pt-4 border-t border-slate-200 dark:border-zinc-800 animate-panel-reveal">
                          <ReturnRequestFlow
                            embedded
                            lockedOrderNumber={order.order_number}
                            initialItems={toClaimOrderItems(order)}
                            onUpdated={() => {
                              void fetchOrders();
                            }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB: SAVED WISHLIST */}
        {/* ========================================================================= */}
        {activeTab === "wishlist" && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-zinc-800 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-950 dark:text-white">Saved Hardware Wishlist</h2>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                    Hardware items and components saved for future upgrades or custom PC builds.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadWishlist}
                  disabled={isLoadingWishlist}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-xs text-slate-700 dark:text-zinc-300 font-medium flex items-center gap-1.5 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-zinc-400 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingWishlist ? "animate-spin" : ""}`} />
                  <span>{t("Refresh")}</span>
                </button>
              </div>

              {isLoadingWishlist && wishlistItems.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-600 dark:text-zinc-400">
                  Loading your saved hardware wishlist...
                </div>
              )}

              {wishlistError && (
                <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-800 dark:text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{wishlistError}</span>
                </div>
              )}

              {!isLoadingWishlist && wishlistItems.length === 0 && (
                <div className="text-center py-12 space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 dark:bg-zinc-800/80 flex items-center justify-center text-slate-600 dark:text-zinc-500">
                    <Heart className="w-6 h-6" />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-950 dark:text-white">{t("Your wishlist is empty")}</h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 max-w-sm mx-auto">
                    Browse components, GPUs, and prebuilt PCs, and click the heart icon to save items here.
                  </p>
                  <div className="pt-2">
                    <Link
                      href="/components"
                      className="inline-flex items-center min-h-[44px] px-4 py-2 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-zinc-400"
                    >
                      Explore Components
                    </Link>
                  </div>
                </div>
              )}

              {!isLoadingWishlist && wishlistItems.length > 0 && (
                <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                  {wishlistItems.map((item) => {
                    const prod = item.product;
                    if (!prod) return null;
                    const inStock = prod.inStock ?? (prod.stockCount > 0);
                    const currentPrice = prod.sale_price && prod.sale_price < prod.price ? prod.sale_price : prod.price;

                    return (
                      <div
                        key={item.id}
                        className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="flex items-center gap-4 min-w-0">
                          <div className="w-16 h-16 rounded-lg bg-slate-100 dark:bg-zinc-800 border border-slate-300 dark:border-zinc-700/80 overflow-hidden shrink-0 flex items-center justify-center">
                            <img
                              src={prod.images?.[0] || prod.image || "/images/placeholder.png"}
                              alt={prod.name}
                              className="w-full h-full object-contain p-1"
                            />
                          </div>

                          <div className="min-w-0 space-y-1">
                            <Link
                              href={`/products/${prod.id}`}
                              className="text-sm font-semibold text-slate-950 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors line-clamp-1 block"
                            >
                              {prod.name}
                            </Link>

                            <div className="flex items-center gap-3 text-xs">
                              <span className="font-bold text-slate-900 dark:text-zinc-100">
                                {formatRupiah(currentPrice)}
                              </span>
                              {prod.sale_price && prod.sale_price < prod.price && (
                                <span className="line-through text-slate-600 dark:text-zinc-500 font-mono">
                                  {formatRupiah(prod.price)}
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                  inStock
                                    ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/60"
                                    : "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60"
                                }`}
                              >
                                {inStock ? t("In Stock") : t("Out of Stock")}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveToCart(item)}
                            disabled={!inStock}
                            className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#52E394] hover:brightness-105 active:brightness-95 text-[#0A0B0E] font-semibold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[#52E394]"
                          >
                            <ShoppingCart className="w-4 h-4 text-[#0A0B0E]" />
                            <span>Move to Cart</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRemoveWishlist(item.product_id)}
                            className="min-h-[44px] min-w-[44px] p-2.5 rounded-lg border border-slate-300 dark:border-zinc-700/80 hover:border-rose-200 dark:hover:border-rose-900/60 text-slate-600 dark:text-zinc-400 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-rose-500"
                            aria-label={`Remove ${prod.name} from wishlist`}
                            title={t("Remove from wishlist")}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 3: PERSONAL DETAILS */}
        {/* ========================================================================= */}
        {activeTab === "personal_data" && (
          <div className="bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-xl p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="text-base font-semibold text-slate-950 dark:text-white">{t("Personal Information")}</h2>
              <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                Update your contact details for order notifications and receipts.
              </p>
            </div>

            {personalSaveNotice && (
              <div
                role="status"
                className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span>{personalSaveNotice}</span>
              </div>
            )}

            <form onSubmit={handleSavePersonal} className="space-y-4 max-w-lg">
              <div>
                <label htmlFor="account-name" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                  {t("Full name")}</label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-600 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="account-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className={`${accountInputClass} pl-10 pr-3.5 py-2.5`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="account-email" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                  {t("Email address")}</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-600 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="account-email"
                    type="email"
                    disabled
                    value={isSyntheticPhoneEmail(user.email) ? "" : user.email}
                    placeholder="No verified email attached yet"
                    className="w-full bg-white dark:bg-zinc-900/50 border border-slate-200 dark:border-zinc-800 rounded-lg pl-10 pr-3.5 py-2.5 text-sm text-slate-600 dark:text-zinc-400 cursor-not-allowed"
                  />
                </div>
                <p className="mt-1 text-[11px] text-slate-600 dark:text-zinc-500">
                  {isSyntheticPhoneEmail(user.email)
                    ? "Your account uses phone sign-in. Verify an email below to receive order invoices and stock alerts."
                    : "Email address serves as your verified account contact and cannot be edited directly."}
                </p>
                {isSyntheticPhoneEmail(user.email) && (
                  <div className="mt-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/60 p-3.5 space-y-2.5">
                    <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                      Verify notification email
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="email"
                        value={verifyEmailInput}
                        onChange={(e) => setVerifyEmailInput(e.target.value)}
                        placeholder="you@example.com"
                        className={`${accountInputClass} px-3 py-2 min-h-[44px]`}
                      />
                      <button
                        type="button"
                        disabled={verifyEmailBusy || !verifyEmailInput.trim()}
                        onClick={handleSendNotificationEmailCode}
                        className="px-4 py-2 min-h-[44px] rounded-lg bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold hover:opacity-90 disabled:opacity-50 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        {verifyEmailSent ? "Resend code" : "Send code"}
                      </button>
                    </div>
                    {verifyEmailSent && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={verifyEmailCode}
                          onChange={(e) => setVerifyEmailCode(e.target.value)}
                          placeholder="Enter 6-digit code"
                          className={`${accountInputClass} px-3 py-2 min-h-[44px]`}
                        />
                        <button
                          type="button"
                          disabled={verifyEmailBusy || !verifyEmailCode.trim()}
                          onClick={handleVerifyNotificationEmailCode}
                          className="px-4 py-2 min-h-[44px] rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold disabled:opacity-50 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                        >
                          Verify email
                        </button>
                      </div>
                    )}
                    {verifyEmailDemoCode && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-400">
                        Demo verification code: <span className="font-mono font-semibold">{verifyEmailDemoCode}</span>
                      </p>
                    )}
                    {verifyEmailFeedback && (
                      <p className={`text-xs ${verifyEmailFeedback.type === "error" ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                        {verifyEmailFeedback.text}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="account-phone" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                  {t("Phone number")}</label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-600 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="account-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+62 812-3456-7890"
                    className={`${accountInputClass} pl-10 pr-3.5 py-2.5`}
                  />
                </div>
                <p className="mt-1 text-[11px] text-slate-600 dark:text-zinc-500">
                  Used by couriers for live delivery coordination.
                </p>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSavingPersonal}
                  className="px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 active:bg-emerald-600 text-zinc-950 font-semibold text-xs transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  {isSavingPersonal ? "Saving..." : "Save personal details"}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 4: SHIPPING ADDRESS BOOK */}
        {/* ========================================================================= */}
        {activeTab === "address" && (
          <div className="bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-xl p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-950 dark:text-white">Default Shipping Address</h2>
                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                  Saved address for instant courier checkout (JNE, SiCepat, Gojek, Grab).
                </p>
              </div>

              <button
                type="button"
                onClick={handlePushAddressToCourier}
                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-medium transition-colors flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
              >
                <Truck className="w-3.5 h-3.5 text-cyan-800 dark:text-cyan-400" />
                <span>Load into delivery selector</span>
              </button>
            </div>

            {addressSaveNotice && (
              <div
                role="status"
                className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span>{addressSaveNotice}</span>
              </div>
            )}

            <form onSubmit={handleSaveAddress} className="space-y-4 max-w-xl">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                  {t("Address label")}</label>
                <div className="flex gap-2">
                  {(["Home", "Office", "Workshop", "Other"] as const).map((lbl) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => setAddressLabel(lbl)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
                        addressLabel === lbl
                          ? "bg-slate-100 dark:bg-zinc-800 border-slate-400 dark:border-zinc-600 text-slate-950 dark:text-white font-semibold"
                          : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="address-street" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                  {t("Street address")}</label>
                <input
                  id="address-street"
                  type="text"
                  required
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  placeholder="Jl. Mangga Dua Raya No. 42"
                  className={`${accountInputClass} px-3.5 py-2.5`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="address-unit" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                    Unit / Suite / Floor (Optional)
                  </label>
                  <input
                    id="address-unit"
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="Floor 2, Apt 12B"
                    className={`${accountInputClass} px-3.5 py-2.5`}
                  />
                </div>

                <div>
                  <label htmlFor="address-subdistrict" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                    Subdistrict (Kecamatan / Kelurahan)
                  </label>
                  <input
                    id="address-subdistrict"
                    type="text"
                    required
                    value={subdistrict}
                    onChange={(e) => setSubdistrict(e.target.value)}
                    placeholder="Sawah Besar"
                    className={`${accountInputClass} px-3.5 py-2.5`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="address-city" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                    {t("City")}</label>
                  <input
                    id="address-city"
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Jakarta Pusat"
                    className={`${accountInputClass} px-3.5 py-2.5`}
                  />
                </div>

                <div>
                  <label htmlFor="address-province" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                    {t("Province")}</label>
                  <input
                    id="address-province"
                    type="text"
                    required
                    value={province}
                    onChange={(e) => setProvince(e.target.value)}
                    placeholder="DKI Jakarta"
                    className={`${accountInputClass} px-3.5 py-2.5`}
                  />
                </div>

                <div>
                  <label htmlFor="address-postal" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                    {t("Postal code")}</label>
                  <input
                    id="address-postal"
                    type="text"
                    required
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    placeholder="10730"
                    className={`${accountInputClass} px-3.5 py-2.5`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="address-notes" className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
                  Courier delivery notes (Optional)
                </label>
                <textarea
                  id="address-notes"
                  rows={2}
                  value={deliveryNotes}
                  onChange={(e) => setDeliveryNotes(e.target.value)}
                  placeholder="Ring lobby intercom, leave with reception if away"
                  className="w-full bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-lg px-3.5 py-2 text-sm text-slate-950 dark:text-white placeholder-slate-500 dark:placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 focus-visible:border-emerald-500 transition-colors"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSavingAddress}
                  className="px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 active:bg-emerald-600 text-zinc-950 font-semibold text-xs transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  {isSavingAddress ? "Saving address..." : "Save address"}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 5: PREFERENCES */}
        {/* ========================================================================= */}
        {activeTab === "preferences" && (
          <div className="bg-white dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-xl p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="text-base font-semibold text-slate-950 dark:text-white">Email & Notification Preferences</h2>
              <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                Choose the hardware announcements, restock alerts, and rig guides you wish to receive.
              </p>
            </div>

            {prefSaveNotice && (
              <div
                role="status"
                className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span>{prefSaveNotice}</span>
              </div>
            )}

            <div className="p-4 rounded-lg bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-medium text-slate-950 dark:text-white">Hardware Release & Drop Alerts</h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                    Receive email notifications about factory-sealed GPU drops and limited component batches.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSavePreferences(!marketingOptIn)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    marketingOptIn ? "bg-emerald-500" : "bg-slate-400 dark:bg-zinc-700"
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ease-in-out ${
                      marketingOptIn ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* ORDER DETAILS MODAL */}
        {/* ========================================================================= */}
        {selectedOrder && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-slate-950/40 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl text-slate-900 dark:text-zinc-100">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-zinc-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-950 dark:text-white">
                    {selectedOrder.order_number}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-400">
                    Placed on {formatDate(selectedOrder.created_at)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="p-1 rounded-lg text-slate-600 dark:text-zinc-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Status and Fulfillment Banner */}
              <div className="bg-slate-50 dark:bg-zinc-950 p-3.5 rounded-lg border border-slate-200 dark:border-zinc-800 flex items-center justify-between text-xs">
                <div>
                  <span className="text-slate-600 dark:text-zinc-500 block text-[10px] uppercase tracking-wider">{t("Status")}</span>
                  <span className="font-semibold text-slate-950 dark:text-white">
                    {getStatusLabel(selectedOrder.status).label}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-600 dark:text-zinc-500 block text-[10px] uppercase tracking-wider">Fulfillment</span>
                  <span className="font-semibold text-slate-950 dark:text-white">
                    {selectedOrder.fulfillment_type === "delivery" ? "Courier Delivery" : "Store Click & Collect"}
                  </span>
                </div>
              </div>

              {/* Pickup Code or Courier Waybill */}
              {selectedOrder.pickup_code && (
                <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between">
                  <div>
                    <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold block">Store Pickup PIN</span>
                    <span className="text-[11px] text-slate-600 dark:text-zinc-400">Present at Mangga Dua Flagship Counter 1</span>
                  </div>
                  <span className="text-base font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {selectedOrder.pickup_code}
                  </span>
                </div>
              )}

              {selectedOrder.courier_info && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs space-y-1">
                  <div className="font-medium text-slate-800 dark:text-zinc-200">
                    {selectedOrder.courier_info.service_name || "Courier Service"}
                  </div>
                  {selectedOrder.courier_info.tracking_id && (
                    <div className="text-slate-600 dark:text-zinc-400 text-[11px]">
                      Tracking ID: <span className="font-mono text-slate-800 dark:text-zinc-200">{selectedOrder.courier_info.tracking_id}</span>
                    </div>
                  )}
                  {selectedOrder.shipping_address?.street && (
                    <div className="text-slate-600 dark:text-zinc-400 text-[11px]">
                      Destination: {selectedOrder.shipping_address.street}, {selectedOrder.shipping_address.subdistrict}, {selectedOrder.shipping_address.city}
                    </div>
                  )}
                </div>
              )}

              {/* Itemized List */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-zinc-300 block">Items Purchased</span>
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {selectedOrder.items.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800/80 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center shrink-0 text-slate-600 dark:text-zinc-500">
                          <Package className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="font-medium text-slate-950 dark:text-white line-clamp-1">
                            {item.is_custom_build
                              ? (item.customBuild?.build_name || "Custom Gaming Rig")
                              : (item.product?.name || "Hardware Component")}
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-zinc-400">
                            Quantity: {item.quantity} × {formatRupiah(item.unit_price)}
                          </div>
                        </div>
                      </div>
                      <span className="font-semibold text-slate-800 dark:text-zinc-200 whitespace-nowrap">
                        {formatRupiah(item.unit_price * item.quantity)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <FinancialSummary order={selectedOrder}/>

              {/* Footer */}
              <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {canCustomerCancel(selectedOrder) && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedOrder;
                        setSelectedOrder(null);
                        setCancelError(null);
                        setCancelReason("");
                        setCancelModalOrder(target);
                      }}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-700 dark:text-red-300 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Cancel Order</span>
                    </button>
                  )}
                  {((returnsByOrderId.get(selectedOrder.id) || []).length > 0 || canRequestReturn(selectedOrder)) && (() => {
                    const selectedOrderReturns = returnsByOrderId.get(selectedOrder.id) || [];
                    const activeSelectedReturn = selectedOrderReturns.find((r) => isReturnActive(r.status)) || null;
                    const hasAnySelectedReturn = selectedOrderReturns.length > 0;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          const target = selectedOrder;
                          setSelectedOrder(null);
                          setExpandedReturnOrderNumber(target.order_number);
                        }}
                        className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
                          activeSelectedReturn
                            ? "bg-orange-500/15 hover:bg-orange-500/25 text-orange-700 dark:text-orange-300 focus-visible:ring-orange-400"
                            : "bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 focus-visible:ring-zinc-400"
                        }`}
                      >
                        {activeSelectedReturn ? (
                          <>
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>View Return Case ({activeSelectedReturn.rma_number})</span>
                          </>
                        ) : hasAnySelectedReturn ? (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>View Return Case</span>
                          </>
                        ) : (
                          <>
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Request Return / Refund</span>
                          </>
                        )}
                      </button>
                    );
                  })()}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
                >
                  {t("Close")}</button>
              </div>
            </div>
          </div>
        )}

        {/* Cancel Order Confirmation Banner & Modal */}
        {cancelSuccess && (
          <div
            role="status"
            className="fixed bottom-5 right-5 z-50 max-w-md rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 shadow-lg flex items-center justify-between gap-3"
          >
            <span>{cancelSuccess}</span>
            <button
              type="button"
              onClick={() => setCancelSuccess(null)}
              aria-label="Dismiss notification"
              className="p-1 rounded hover:bg-emerald-200/50 dark:hover:bg-emerald-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {cancelModalOrder && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Cancel order ${cancelModalOrder.order_number}`}
            className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 animate-modal-backdrop"
          >
            <form
              onSubmit={handleConfirmCustomerCancel}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl max-w-2xl w-full shadow-2xl text-slate-900 dark:text-zinc-100 overflow-hidden animate-modal-panel"
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-4 px-6 sm:px-8 py-5 border-b border-slate-200 dark:border-zinc-800">
                <div>
                  <h3 className="text-lg font-bold text-slate-950 dark:text-white tracking-tight">
                    Cancel Order {cancelModalOrder.order_number}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">
                    Placed {formatDate(cancelModalOrder.created_at)} · Total {formatRupiah(cancelModalOrder.total)}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close cancel modal"
                  onClick={() => setCancelModalOrder(null)}
                  className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl text-slate-500 dark:text-zinc-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Body */}
              <div className="px-6 sm:px-8 py-6 space-y-6">
                <p className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                  {cancelModalOrder.paid_at
                    ? "Payment has already been received for this order. Submitting will open a priority cancellation and refund request so our team can reverse your payment before dispatch."
                    : "This order has not been confirmed yet. Cancelling now will immediately release your reserved items and close the order."}
                </p>

                {/* Order Items Summary (flat list, no nested boxes) */}
                {cancelModalOrder.items.length > 0 && (
                  <div className="space-y-2 border-t border-b border-slate-200 dark:border-zinc-800 py-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                      Items in this order ({cancelModalOrder.items.length})
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-zinc-800/70">
                      {cancelModalOrder.items.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-4 py-2 text-sm">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="font-mono text-xs text-slate-500 dark:text-zinc-400 shrink-0">
                              {item.quantity}x
                            </span>
                            <span className="text-slate-900 dark:text-zinc-100 truncate">
                              {item.is_custom_build
                                ? item.customBuild?.build_name || "Custom Rig Configuration"
                                : item.product?.name || "Hardware Component"}
                            </span>
                          </div>
                          <span className="text-xs font-medium text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                            {formatRupiah(item.unit_price * item.quantity)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Optional Reason */}
                <div className="space-y-3">
                  <label htmlFor="cancel-order-reason" className="block text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    Reason for cancellation <span className="font-normal text-slate-500 dark:text-zinc-400">(optional)</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      "Changed component choice",
                      "Ordered by mistake",
                      "Need to change shipping address",
                      "Found a better configuration",
                    ].map((preset) => {
                      const active = cancelReason === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setCancelReason(active ? "" : preset)}
                          className={`min-h-[44px] px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
                            active
                              ? "bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                              : "bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300"
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                  <textarea
                    id="cancel-order-reason"
                    rows={3}
                    maxLength={500}
                    placeholder="Add any extra details or notes for our team..."
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    className={`${accountInputClass} p-3.5 resize-none`}
                  />
                </div>

                {cancelError && (
                  <p role="alert" className="text-xs text-red-700 dark:text-red-300 font-medium">
                    {cancelError}
                  </p>
                )}
              </div>

              {/* Footer */}
              <div className="flex flex-wrap items-center justify-end gap-3 px-6 sm:px-8 py-4 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40">
                <button
                  type="button"
                  disabled={cancellingOrder}
                  onClick={() => setCancelModalOrder(null)}
                  className="min-h-[44px] px-5 rounded-xl bg-slate-200/80 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-900 dark:text-zinc-100 text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
                >
                  Keep Order
                </button>
                <button
                  type="submit"
                  disabled={cancellingOrder}
                  className="min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                >
                  {cancellingOrder
                    ? "Cancelling..."
                    : cancelModalOrder.paid_at
                    ? "Request Cancellation & Refund"
                    : "Yes, Cancel Order"}
                </button>
              </div>
            </form>
          </div>
        )}

      </div>
    </div>
  );
}
