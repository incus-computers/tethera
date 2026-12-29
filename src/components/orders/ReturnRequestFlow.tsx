"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Barcode,
  CheckCircle2,
  Clock,
  Copy,
  FileImage,
  Lock,
  MessageSquare,
  Package,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  Store,
  Truck,
  Upload,
  Video,
  X,
} from "lucide-react";
import { useTranslation } from "@/components/storefront/StorefrontProvider";
import { isVideoEvidenceUrl, RMA_MEDIA_ACCEPT } from "@/lib/media/policy";
import { formatClaimReasonLabel, isClaimFailedRma } from "@/lib/refunds/reasonLabels";
import { formatRupiah } from "@/lib/utils/currency";
import {
  DetectedBarcodePicker,
  LiveBarcodeCamera,
  ScanActionButtons,
  decodeBarcodesFromFile,
} from "@/components/admin/SerialBarcodeScanner";

export interface ClaimOrderItem {
  id: string;
  name: string;
  variant?: string | null;
  quantity: number;
  unit_price: number;
}

interface StoreReturnInfo {
  storeName: string;
  address: string;
  openingHours: string | null;
  whatsapp: string | null;
  supportEmail: string;
}

interface ReturnRequestFlowProps {
  /** Pre-filled and locked order number when embedded inside /account */
  lockedOrderNumber?: string;
  /** Optional pre-loaded items when opened from /account */
  initialItems?: ClaimOrderItem[];
  /** Compact mode when rendered inside a modal on /account */
  embedded?: boolean;
  /** Callback when a claim is submitted or updated */
  onUpdated?: () => void;
}

const inputBase =
  "min-h-[44px] w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3.5 text-sm text-slate-950 dark:text-zinc-100 placeholder:text-slate-500 dark:placeholder:text-zinc-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:border-emerald-500";

const secondaryBtn =
  "min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-900 dark:text-zinc-100 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500";

function getStatusPillClasses(status: string): string {
  switch (status) {
    case "approved":
    case "inspected":
    case "completed":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "rejected":
      return "bg-red-500/15 text-red-700 dark:text-red-300";
    case "item_received":
      return "bg-sky-500/15 text-sky-700 dark:text-sky-300";
    default:
      return "bg-orange-500/15 text-orange-700 dark:text-orange-300";
  }
}

function getResolutionOutcomeLabel(
  resolutionType?: string | null,
  resolutionOutcome?: string | null,
  isIndonesian?: boolean
): string | null {
  if (resolutionOutcome === "exchange") return isIndonesian ? "Tukar Unit Baru" : "Unit Exchange";
  if (resolutionOutcome === "repair") return isIndonesian ? "Perbaikan Garansi" : "Warranty Repair";
  if (resolutionType === "return_required") return isIndonesian ? "Retur & Refund" : "Return & Refund";
  if (resolutionType === "refund_only") return isIndonesian ? "Refund Langsung" : "Direct Refund";
  return null;
}

function getCustomerRmaWorkflow(
  r: {
    status?: string | null;
    resolution_type?: string | null;
    resolution_outcome?: string | null;
    return_handoff_method?: string | null;
  },
  isIndonesian: boolean
): { steps: string[]; currentStep: number; isRejected: boolean; nextGuidance: string } {
  const status = String(r.status || "requested");
  const isDirectRefund = r.resolution_type === "refund_only";
  const finalLabel =
    r.resolution_outcome === "exchange"
      ? isIndonesian
        ? "Unit Diganti"
        : "Exchanged"
      : r.resolution_outcome === "repair"
      ? isIndonesian
        ? "Selesai Diperbaiki"
        : "Repaired"
      : isIndonesian
      ? "Refund Selesai"
      : "Refunded";

  if (status === "rejected") {
    const failed = isClaimFailedRma(r as any);
    const inspectionFailed =
      failed && String((r as any).staff_response || (r as any).admin_notes || "").toLowerCase().includes("bench inspection failed");
    return {
      steps: inspectionFailed
        ? isIndonesian
          ? ["Klaim Diterima", "Ditinjau Toko", "Kirim Barang", "Cek Teknis", "Klaim Gagal"]
          : ["Claim Submitted", "Store Review", "Return Item", "Bench Check", "Claim Failed"]
        : failed
        ? isIndonesian
          ? ["Klaim Diterima", "Ditinjau Toko", "Kirim Barang", "Klaim Gagal"]
          : ["Claim Submitted", "Store Review", "Return Item", "Claim Failed"]
        : isIndonesian
        ? ["Klaim Diterima", "Ditinjau Toko", "Ditolak"]
        : ["Claim Submitted", "Store Review", "Declined"],
      currentStep: inspectionFailed ? 4 : failed ? 3 : 2,
      isRejected: true,
      nextGuidance: inspectionFailed
        ? isIndonesian
          ? "Hasil pengecekan teknis tidak menemukan kerusakan yang tercakup garansi. Barang akan dikembalikan kepada Anda. Lihat tanggapan toko di atas untuk detail pengiriman balik."
          : "Bench inspection found no covered fault. Your item will be returned to you. Review the store response above for return shipping or pickup details."
        : failed
        ? isIndonesian
          ? "Kasus ini ditutup dengan status Klaim Gagal. Silakan baca tanggapan toko di atas untuk penjelasan lengkap."
          : "This case was closed as Claim Failed. Review the store response above for details."
        : isIndonesian
        ? "Pengajuan ini ditutup. Silakan baca tanggapan toko di atas untuk penjelasan lengkap."
        : "This claim has been closed. Review the store response above for details.",
    };
  }

  if (isDirectRefund) {
    const steps = isIndonesian
      ? ["Klaim Diterima", "Refund Disetujui", "Proses Refund", "Refund Selesai"]
      : ["Claim Submitted", "Direct Refund Approved", "Processing Refund", "Refund Completed"];
    const currentStep =
      status === "completed" ? 3 : status === "inspected" || status === "approved" ? 2 : 1;
    const nextGuidance =
      status === "completed"
        ? isIndonesian
          ? "Refund Anda telah selesai diproses. Terima kasih atas kesabaran Anda."
          : "Your refund is complete. Thank you for your patience."
        : isIndonesian
        ? "Tidak perlu mengembalikan barang. Tim keuangan kami sedang memproses pengembalian dana Anda."
        : "No physical return is required. Our team is processing your refund payout now.";
    return { steps, currentStep, isRejected: false, nextGuidance };
  }

  const steps = isIndonesian
    ? ["Klaim Diterima", "Ditinjau Toko", "Kirim Barang", "Cek Teknis", finalLabel]
    : ["Claim Submitted", "Store Review", "Return Item", "Bench Check", finalLabel];

  let currentStep = 1;
  let nextGuidance = isIndonesian
    ? "Tim kami sedang meninjau pengajuan dan bukti Anda. Kami akan membalas di sini segera."
    : "Our support team is reviewing your claim and proof. We will update you here shortly.";

  if (status === "approved") {
    currentStep = 2;
    if (r.resolution_type === "return_required" && !r.return_handoff_method) {
      nextGuidance = isIndonesian
        ? "Pengembalian disetujui. Pilih cara pengembalian barang di bawah (antar ke toko atau kirim via kurir)."
        : "Your return is approved. Choose how you will return the item below (drop off at store or ship via courier).";
    } else if (r.resolution_type === "return_required") {
      nextGuidance = isIndonesian
        ? "Silakan antar atau kirim barang ke toko kami. Setelah barang diterima, teknisi kami akan melakukan pengecekan."
        : "Drop off or ship the item to our store. Once we receive it, our technicians will run a bench check.";
    } else {
      nextGuidance = isIndonesian
        ? "Klaim disetujui. Tim kami sedang menyiapkan proses penyelesaian pesanan Anda."
        : "Claim approved. Our team is finalizing the resolution for your order.";
    }
  } else if (status === "item_received") {
    currentStep = 3;
    nextGuidance = isIndonesian
      ? "Barang sudah kami terima di toko. Teknisi kami sedang melakukan pengecekan unit."
      : "We have received your item at our store. Our technicians are running a bench check.";
  } else if (status === "inspected") {
    currentStep = 4;
    const outcomeText =
      getResolutionOutcomeLabel(r.resolution_type, r.resolution_outcome, isIndonesian) ||
      (isIndonesian ? "penyelesaian" : "resolution");
    nextGuidance = isIndonesian
      ? `Pengecekan teknis lolos. Kami sedang menyelesaikan proses ${outcomeText.toLowerCase()} Anda.`
      : `Bench check passed. We are completing your ${outcomeText.toLowerCase()} now.`;
  } else if (status === "completed") {
    currentStep = 4;
    nextGuidance = isIndonesian
      ? "Kasus ini telah selesai. Terima kasih telah berbelanja bersama kami."
      : "This case is resolved. Thank you for your patience.";
  }

  return { steps, currentStep, isRejected: false, nextGuidance };
}

function formatCustomerReturnCountdown(
  deadlineIso: string | null | undefined,
  nowMs: number,
  isIndonesian: boolean
): { label: string; urgent: boolean; expired: boolean } | null {
  if (!deadlineIso) return null;
  const targetMs = Date.parse(deadlineIso);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  const dueStr = new Date(targetMs).toLocaleDateString(isIndonesian ? "id-ID" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  if (diffMs <= 0) {
    return {
      label: isIndonesian
        ? `Batas waktu pengembalian berakhir (${dueStr})`
        : `Return window expired (was due ${dueStr})`,
      urgent: true,
      expired: true,
    };
  }
  const totalHours = Math.ceil(diffMs / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const remaining = isIndonesian
    ? days > 0
      ? `${days} hari ${hours} jam tersisa`
      : `${Math.max(1, hours)} jam tersisa`
    : days > 0
    ? `${days}d ${hours}h left to return`
    : `${Math.max(1, hours)}h left to return`;
  return {
    label: isIndonesian ? `${remaining} · Batas ${dueStr}` : `${remaining} · Due ${dueStr}`,
    urgent: days <= 3,
    expired: false,
  };
}

export function ReturnRequestFlow({
  lockedOrderNumber,
  initialItems,
  embedded = false,
  onUpdated,
}: ReturnRequestFlowProps) {
  const { locale, formatDate } = useTranslation();
  const id = locale === "id";

  const [order, setOrder] = useState(lockedOrderNumber || "");
  const [orderItems, setOrderItems] = useState<ClaimOrderItem[]>(initialItems || []);
  const initialItemsRef = useRef<ClaimOrderItem[] | undefined>(initialItems);
  initialItemsRef.current = initialItems;
  const [selectedItems, setSelectedItems] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("defective");
  const [serial, setSerial] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [scanningPhoto, setScanningPhoto] = useState(false);
  const [detectedCodes, setDetectedCodes] = useState<string[]>([]);
  const [scanFeedback, setScanFeedback] = useState("");
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingOrder, setLoadingOrder] = useState(false);
  const [error, setError] = useState("");
  const [requests, setRequests] = useState<any[]>([]);
  const [loadedOrderNumber, setLoadedOrderNumber] = useState<string>("");
  const [showNewRequestForm, setShowNewRequestForm] = useState(false);
  const [storeReturnInfo, setStoreReturnInfo] = useState<StoreReturnInfo | null>(null);
  const [submitted, setSubmitted] = useState(false);

  // Per-claim chat & return handoff state
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
  const [chatAttachments, setChatAttachments] = useState<Record<string, string[]>>({});
  const [uploadingChatRmaId, setUploadingChatRmaId] = useState<string | null>(null);
  const [handoffMethod, setHandoffMethod] = useState<Record<string, "in_person" | "courier">>({});
  const [handoffCourier, setHandoffCourier] = useState<Record<string, string>>({});
  const [handoffTracking, setHandoffTracking] = useState<Record<string, string>>({});
  const [claimBusyId, setClaimBusyId] = useState<string | null>(null);
  const [claimNotice, setClaimNotice] = useState<Record<string, string>>({});
  const [copiedAddrId, setCopiedAddrId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadOrderContext = useCallback(
    async (orderNum: string, opts?: { silent?: boolean }) => {
      const number = orderNum.trim();
      if (!number) return;
      const silent = opts?.silent === true;
      if (!silent) {
        setLoadingOrder(true);
        setError("");
      }
      try {
        const response = await fetch(`/api/orders/rma?orderNumber=${encodeURIComponent(number)}`, {
          cache: "no-store",
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(
            id
              ? response.status === 404 || response.status === 401
                ? "Pesanan tidak ditemukan untuk sesi ini. Masuk dengan akun pemilik pesanan atau gunakan perangkat saat memesan."
                : "Permintaan belum dapat diproses. Pastikan pesanan sudah dibayar dan coba lagi."
              : data.error || "Could not load order details for this session."
          );
        }
        if (data.storeReturnInfo) setStoreReturnInfo(data.storeReturnInfo);
        if (Array.isArray(data.orderItems) && data.orderItems.length > 0) {
          setOrderItems(data.orderItems);
        }
        setRequests(Array.isArray(data.returnRequests) ? data.returnRequests : []);
        setLoadedOrderNumber(number);
      } catch (e) {
        if (!silent) {
          setError((e as Error).message);
        }
      } finally {
        if (!silent) {
          setLoadingOrder(false);
        }
      }
    },
    [id]
  );

  useEffect(() => {
    if (lockedOrderNumber) {
      setOrder(lockedOrderNumber);
      if (initialItemsRef.current) setOrderItems(initialItemsRef.current);
      setSelectedItems({});
      setSubmitted(false);
      setShowNewRequestForm(false);
      setError("");
      void loadOrderContext(lockedOrderNumber);
      return;
    }
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const initialOrder = (params.get("order") || params.get("orderNumber") || "").trim();
    if (initialOrder) {
      setOrder(initialOrder);
      void loadOrderContext(initialOrder);
    }
  }, [lockedOrderNumber, loadOrderContext]);

  // Keep customer view synced with admin stage changes and store replies
  useEffect(() => {
    if (!loadedOrderNumber || typeof window === "undefined") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadOrderContext(loadedOrderNumber, { silent: true });
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadedOrderNumber, loadOrderContext]);

  async function uploadPhoto(file: File) {
    const number = order.trim();
    if (!number) {
      setError(
        id
          ? "Masukkan nomor pesanan terlebih dahulu sebelum mengunggah foto atau video bukti."
          : "Enter your order number first before uploading evidence."
      );
      return;
    }
    if (photos.length >= 4) {
      setError(id ? "Maksimal 4 file bukti per pengajuan." : "You can attach up to 4 evidence files.");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/orders/rma/upload?orderNumber=${encodeURIComponent(number)}`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.url) {
        throw new Error(data.error || (id ? "Gagal mengunggah file bukti." : "Could not upload evidence file."));
      }
      setPhotos((prev) => [...prev, data.url]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function handleSerialStickerPhoto(file: File) {
    setScanningPhoto(true);
    setScanFeedback("");
    setDetectedCodes([]);
    try {
      const codes = await decodeBarcodesFromFile(file);
      if (codes.length === 1) {
        setSerial(codes[0]);
        setScanFeedback(id ? `Barcode terbaca: ${codes[0]}` : `Barcode detected: ${codes[0]}`);
      } else if (codes.length > 1) {
        setDetectedCodes(codes);
        setScanFeedback(
          id
            ? "Beberapa barcode terdeteksi. Pilih nomor seri (S/N) di bawah."
            : "Multiple barcodes found. Pick the serial number below."
        );
      } else {
        setScanFeedback(
          id
            ? "Barcode tidak terbaca dari foto. Foto tetap dilampirkan sebagai bukti dan Anda dapat mengetik S/N secara manual."
            : "No barcode could be read from the photo. The sticker photo is still attached as proof and you can type the S/N manually."
        );
      }
      if (order.trim() && photos.length < 4) {
        await uploadPhoto(file);
      }
    } finally {
      setScanningPhoto(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSubmitted(false);
    try {
      const number = order.trim();
      if (!number) throw new Error(id ? "Masukkan nomor pesanan." : "Enter the order number.");
      const claimedItemParts = orderItems
        .filter((item) => (selectedItems[item.id] || 0) > 0)
        .map((item) => `${selectedItems[item.id]}x ${item.name}${item.variant ? ` (${item.variant})` : ""}`);

      const response = await fetch("/api/orders/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: number,
          reason,
          customerNotes: [
            claimedItemParts.length > 0 ? `Claimed Items: ${claimedItemParts.join(", ")}` : "",
            serial.trim() ? `Serial: ${serial.trim()}` : "",
            notes.trim(),
          ]
            .filter(Boolean)
            .join("\n"),
          photos,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          id
            ? response.status === 404 || response.status === 401
              ? "Pesanan tidak ditemukan untuk sesi ini. Masuk dengan akun pemilik pesanan atau gunakan perangkat saat memesan."
              : "Permintaan belum dapat diproses. Pastikan pesanan sudah dibayar dan coba lagi."
            : data.error || "The request could not be processed."
        );
      }
      setSubmitted(true);
      setNotes("");
      setSerial("");
      setPhotos([]);
      setSelectedItems({});
      setScanFeedback("");
      setDetectedCodes([]);
      await loadOrderContext(number);
      onUpdated?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function uploadChatAttachment(rmaId: string, file: File) {
    const number = order.trim();
    if (!number) return;
    const existing = chatAttachments[rmaId] || [];
    if (existing.length >= 4) {
      setError(id ? "Maksimal 4 lampiran per pesan." : "You can attach up to 4 files per message.");
      return;
    }
    setUploadingChatRmaId(rmaId);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/orders/rma/upload?orderNumber=${encodeURIComponent(number)}`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.url) {
        throw new Error(data.error || (id ? "Gagal mengunggah lampiran." : "Could not upload attachment."));
      }
      setChatAttachments((prev) => ({
        ...prev,
        [rmaId]: [...(prev[rmaId] || []), data.url],
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploadingChatRmaId(null);
    }
  }

  async function sendChatMessage(rmaId: string) {
    const number = order.trim();
    const message = (chatDrafts[rmaId] || "").trim();
    const attachments = chatAttachments[rmaId] || [];
    if (!number || (!message && attachments.length === 0)) return;
    setClaimBusyId(rmaId);
    setError("");
    try {
      const res = await fetch("/api/orders/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "post_message",
          orderNumber: number,
          rmaId,
          message,
          attachments,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Could not send message.");
      setChatDrafts((prev) => ({ ...prev, [rmaId]: "" }));
      setChatAttachments((prev) => ({ ...prev, [rmaId]: [] }));
      await loadOrderContext(number);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setClaimBusyId(null);
    }
  }

  async function saveReturnHandoff(rmaId: string, selectedMethod: "in_person" | "courier") {
    const number = order.trim();
    if (!number) return;
    const courierVal = (handoffCourier[rmaId] || "").trim();
    const trackingVal = (handoffTracking[rmaId] || "").trim();
    if (selectedMethod === "courier") {
      if (courierVal.length < 2) {
        setError(
          id
            ? "Masukkan nama kurir (minimal 2 karakter) sebelum menyimpan."
            : "Enter the courier name (at least 2 characters) before saving."
        );
        return;
      }
      if (trackingVal.length < 3) {
        setError(
          id
            ? "Masukkan nomor resi pengiriman (minimal 3 karakter) sebelum menyimpan."
            : "Enter the tracking / waybill number (at least 3 characters) before saving."
        );
        return;
      }
    }
    setClaimBusyId(rmaId);
    setError("");
    try {
      const res = await fetch("/api/orders/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "select_handoff",
          orderNumber: number,
          rmaId,
          method: selectedMethod,
          courier: selectedMethod === "courier" ? courierVal : undefined,
          trackingNumber: selectedMethod === "courier" ? trackingVal : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Could not save return handoff option.");
      setClaimNotice((prev) => ({
        ...prev,
        [rmaId]:
          selectedMethod === "in_person"
            ? id
              ? "Pengembalian langsung ke toko dikonfirmasi dan dikunci. Bawa barang dan nomor RMA Anda ke konter toko."
              : "In-person store drop-off confirmed and locked. Bring the item and your RMA number to the store counter."
            : id
            ? "Detail pengiriman balik dikonfirmasi dan dikunci. Menunggu konfirmasi penerimaan dari tim toko."
            : "Courier return details confirmed and locked. Waiting for our store team to confirm receipt.",
      }));
      await loadOrderContext(number);
      onUpdated?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setClaimBusyId(null);
    }
  }

  const showSerialPrompt = reason === "defective" || reason === "wrong_item" || reason === "damaged";
  const hasExistingRequests = requests.length > 0;
  const shouldShowForm = !hasExistingRequests || showNewRequestForm;

  const activeRequestsSection = hasExistingRequests ? (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-zinc-800">
        <h2 className="text-base font-bold text-slate-950 dark:text-white tracking-tight">
          {id ? `Riwayat Pengajuan (${requests.length})` : `Active & Past Requests (${requests.length})`}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loadingOrder || !order.trim()}
            onClick={() => void loadOrderContext(order)}
            className="min-h-[44px] px-3 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingOrder ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{loadingOrder ? (id ? "Menyegarkan..." : "Refreshing...") : id ? "Segarkan" : "Refresh"}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNewRequestForm((prev) => !prev)}
            className="min-h-[44px] px-3 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <span>
              {showNewRequestForm
                ? id
                  ? "Tutup Form Pengajuan Baru"
                  : "Hide New Request Form"
                : id
                ? "+ Ajukan Pengembalian Lain"
                : "+ Submit Another Request"}
            </span>
          </button>
        </div>
      </div>

      {error && !shouldShowForm && (
        <div
          role="alert"
          className="rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <ul className={embedded ? "divide-y divide-slate-200 dark:divide-zinc-800" : "space-y-6"}>
        {requests.map((r) => {
          const msgs: any[] = Array.isArray(r.messages) ? r.messages : [];
          const isClosed = r.status === "rejected" || r.status === "completed";
          const returnMenuUnlocked =
            r.resolution_type === "return_required" &&
            (r.status === "approved" || r.status === "item_received");
          const activeHandoff = handoffMethod[r.id] ?? r.return_handoff_method ?? "in_person";
          const outcomeLabel = getResolutionOutcomeLabel(r.resolution_type, r.resolution_outcome, id);
          const workflow = getCustomerRmaWorkflow(r, id);

          return (
            <li
              key={r.id}
              className={
                embedded
                  ? "py-5 first:pt-1 last:pb-0 space-y-5"
                  : "rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-6 space-y-5"
              }
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-950 dark:text-white">{r.rma_number}</span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium capitalize ${getStatusPillClasses(
                        r.status
                      )}`}
                    >
                      {isClaimFailedRma(r)
                        ? id
                          ? "Klaim Gagal"
                          : "Claim Failed"
                        : String(r.status).replaceAll("_", " ")}
                    </span>
                    {outcomeLabel && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-sky-500/15 text-sky-700 dark:text-sky-300">
                        {outcomeLabel}
                      </span>
                    )}
                  </div>
                  {r.reason && (
                    <p className="text-[13px] font-medium text-slate-600 dark:text-zinc-400">
                      {formatClaimReasonLabel(r.reason)}
                    </p>
                  )}
                </div>
                <span className="text-xs text-slate-500 dark:text-zinc-400">{formatDate(r.requested_at)}</span>
              </div>

              {/* Customer Progress Workflow Stepper */}
              <div className="space-y-3 py-1" aria-label={id ? "Progres Pengembalian" : "Return & Refund Progress"}>
                <div
                  className="grid gap-2 text-center"
                  style={{ gridTemplateColumns: `repeat(${workflow.steps.length}, minmax(0, 1fr))` }}
                >
                  {workflow.steps.map((stepName, idx) => {
                    const isCompletedCase = r.status === "completed";
                    const isDone = isCompletedCase
                      ? true
                      : workflow.isRejected
                      ? idx < workflow.currentStep
                      : idx < workflow.currentStep;
                    const isCurrent = !isCompletedCase && idx === workflow.currentStep;
                    const isRejectedStep = workflow.isRejected && idx === workflow.currentStep;

                    const lineBeforeColor =
                      idx === 0
                        ? "bg-transparent"
                        : isRejectedStep
                        ? "bg-red-500"
                        : idx <= workflow.currentStep || isCompletedCase
                        ? "bg-emerald-500"
                        : "bg-slate-200 dark:bg-zinc-800";
                    const lineAfterColor =
                      idx === workflow.steps.length - 1
                        ? "bg-transparent"
                        : idx < workflow.currentStep || isCompletedCase
                        ? workflow.isRejected && idx + 1 === workflow.currentStep
                          ? "bg-red-500"
                          : "bg-emerald-500"
                        : "bg-slate-200 dark:bg-zinc-800";
                    const circleColor = isRejectedStep
                      ? "bg-red-500 text-white ring-4 ring-red-500/20"
                      : isDone
                      ? "bg-emerald-500 text-zinc-950"
                      : isCurrent
                      ? "bg-emerald-400 text-zinc-950 ring-4 ring-emerald-500/20"
                      : "bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-zinc-500";

                    return (
                      <div key={stepName} className="space-y-1.5">
                        <div className="flex items-center">
                          <div className={`w-full h-1 rounded-full transition-colors duration-300 ${lineBeforeColor}`} />
                          <div
                            className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px] font-bold transition-all duration-300 ${circleColor}`}
                          >
                            {isRejectedStep ? "✕" : isDone ? "✓" : idx + 1}
                          </div>
                          <div className={`w-full h-1 rounded-full transition-colors duration-300 ${lineAfterColor}`} />
                        </div>
                        <p
                          className={`text-[11px] leading-tight transition-colors duration-200 ${
                            isRejectedStep
                              ? "text-red-700 dark:text-red-300 font-semibold"
                              : isCurrent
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

              {r.staff_response && (
                <div className="border-l-2 border-orange-500/70 pl-3.5 py-0.5 space-y-1">
                  <h3 className="text-sm font-semibold text-orange-700 dark:text-orange-300">
                    {id ? "Tanggapan Toko" : "Store Response"}
                  </h3>
                  <p className="text-[13px] text-slate-700 dark:text-zinc-200 leading-relaxed">{r.staff_response}</p>
                </div>
              )}

              <p className="text-[13px] text-slate-600 dark:text-zinc-300 leading-relaxed">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {id ? "Langkah selanjutnya: " : "What's next: "}
                </span>
                {workflow.nextGuidance}
              </p>

              {r.customer_notes && (
                <div className="space-y-1.5 pt-1">
                  <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
                    {id ? "Detail Klaim" : "Claim Details"}
                  </h3>
                  <p className="text-[13px] text-slate-600 dark:text-zinc-300 whitespace-pre-wrap leading-relaxed">
                    {r.customer_notes}
                  </p>
                </div>
              )}

              {Array.isArray(r.photos) && r.photos.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {r.photos.map((p: string, i: number) => (
                    <a
                      key={`${r.id}-p-${i}`}
                      href={p}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800 hover:border-emerald-500 transition-colors"
                    >
                      {isVideoEvidenceUrl(p) ? (
                        <div className="flex h-24 w-full flex-col items-center justify-center gap-1 bg-slate-100 dark:bg-zinc-950 px-2 text-center text-xs font-semibold text-slate-800 dark:text-zinc-200">
                          <Video className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                          <span>{id ? `Video ${i + 1}` : `Video ${i + 1}`}</span>
                        </div>
                      ) : (
                        <img src={p} alt={`Evidence ${i + 1}`} className="h-24 w-full object-cover" />
                      )}
                    </a>
                  ))}
                </div>
              )}

              {/* Unlocked Return Handoff Menu (with 14-day countdown + lock after confirmation) */}
              {returnMenuUnlocked && (() => {
                const handoffLocked = Boolean(r.return_handoff_method);
                const countdown =
                  r.status === "approved"
                    ? formatCustomerReturnCountdown(r.return_deadline_at, nowMs, id)
                    : null;
                const courierVal = (handoffCourier[r.id] ?? r.return_courier ?? "").trim();
                const trackingVal = (handoffTracking[r.id] ?? r.return_tracking_number ?? "").trim();
                const courierIncomplete =
                  activeHandoff === "courier" && (courierVal.length < 2 || trackingVal.length < 3);

                return (
                  <div className="border-t border-slate-200 dark:border-zinc-800 pt-5 space-y-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                          <span>
                            {handoffLocked
                              ? id
                                ? "Metode Pengembalian Terkonfirmasi"
                                : "Confirmed Return Method"
                              : id
                              ? "Pilih Cara Pengembalian Barang"
                              : "Choose How to Return the Item"}
                          </span>
                          {handoffLocked && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                              <Lock className="w-3 h-3" aria-hidden="true" />
                              <span>{id ? "Terkunci" : "Locked"}</span>
                            </span>
                          )}
                        </h3>
                        <p className="text-[13px] text-slate-600 dark:text-zinc-400">
                          {handoffLocked
                            ? id
                              ? "Pilihan Anda sudah dikunci. Menunggu tim toko mengonfirmasi penerimaan barang. Hubungi kami lewat chat di bawah jika ada perubahan."
                              : "Your return choice is locked. Wait for our store team to confirm receipt of the item. Message us in chat below if anything changes."
                            : id
                            ? "Anda memiliki waktu 14 hari sejak persetujuan untuk memilih metode pengembalian dan mengirim barang ke toko kami."
                            : "You have 14 days from approval to choose a return method and send the item back to our store."}
                        </p>
                      </div>

                      {countdown && (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium shrink-0 ${
                            countdown.expired
                              ? "bg-red-500/15 text-red-700 dark:text-red-300"
                              : countdown.urgent
                              ? "bg-orange-500/15 text-orange-700 dark:text-orange-300"
                              : "bg-sky-500/15 text-sky-700 dark:text-sky-300"
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{countdown.label}</span>
                        </span>
                      )}
                    </div>

                    {handoffLocked ? (
                      <div className="space-y-3">
                        <div className="border-l-2 border-emerald-500/70 pl-3.5 py-0.5 space-y-1 text-[13px]">
                          <div className="font-semibold text-slate-950 dark:text-white">
                            {r.return_handoff_method === "in_person"
                              ? id
                                ? "Antar Langsung ke Toko"
                                : "Drop Off In Person at Store"
                              : id
                              ? `Kirim via Kurir (${r.return_courier || "-"})`
                              : `Ship Back via Courier (${r.return_courier || "-"})`}
                          </div>
                          {r.return_tracking_number && (
                            <div className="text-xs text-slate-600 dark:text-zinc-300">
                              {id ? "Nomor Resi: " : "Tracking / Waybill: "}
                              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                {r.return_tracking_number}
                              </span>
                            </div>
                          )}
                          {r.return_handoff_selected_at && (
                            <div className="text-xs text-slate-500 dark:text-zinc-400">
                              {id ? "Dikonfirmasi pada " : "Confirmed on "}
                              {formatDate(r.return_handoff_selected_at)}
                            </div>
                          )}
                        </div>

                        {storeReturnInfo && (
                          <div className="border-l-2 border-slate-300 dark:border-zinc-700 pl-3.5 py-0.5 space-y-1 text-xs">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {id ? "Alamat Pengembalian Toko" : "Store Return Address"}
                            </div>
                            <div className="text-slate-700 dark:text-zinc-300">{storeReturnInfo.storeName}</div>
                            <div className="text-slate-700 dark:text-zinc-300">{storeReturnInfo.address}</div>
                            {storeReturnInfo.openingHours && (
                              <div className="text-slate-500 dark:text-zinc-400">
                                {id ? "Jam operasional: " : "Opening hours: "}
                                {storeReturnInfo.openingHours}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setHandoffMethod((prev) => ({ ...prev, [r.id]: "in_person" }))}
                            className={`min-h-[44px] rounded-lg px-4 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              activeHandoff === "in_person"
                                ? "bg-emerald-600 text-white"
                                : "bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200"
                            }`}
                          >
                            <Store className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{id ? "Antar Langsung ke Toko" : "Drop Off In Person"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setHandoffMethod((prev) => ({ ...prev, [r.id]: "courier" }))}
                            className={`min-h-[44px] rounded-lg px-4 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              activeHandoff === "courier"
                                ? "bg-emerald-600 text-white"
                                : "bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200"
                            }`}
                          >
                            <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{id ? "Kirim via Kurir" : "Ship Back via Courier"}</span>
                          </button>
                        </div>

                        {storeReturnInfo && (
                          <div className="border-l-2 border-slate-300 dark:border-zinc-700 pl-3.5 py-0.5 space-y-1 text-xs">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {id ? "Alamat Pengembalian Toko" : "Store Return Address"}
                            </div>
                            <div className="text-slate-700 dark:text-zinc-300">{storeReturnInfo.storeName}</div>
                            <div className="text-slate-700 dark:text-zinc-300">{storeReturnInfo.address}</div>
                            {storeReturnInfo.openingHours && (
                              <div className="text-slate-500 dark:text-zinc-400">
                                {id ? "Jam operasional: " : "Opening hours: "}
                                {storeReturnInfo.openingHours}
                              </div>
                            )}
                            {activeHandoff === "courier" && (
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(
                                    `${storeReturnInfo.storeName}\n${storeReturnInfo.address}\nRef: ${r.rma_number}`
                                  );
                                  setCopiedAddrId(r.id);
                                  setTimeout(() => setCopiedAddrId(null), 2000);
                                }}
                                className="mt-2 min-h-[44px] px-3 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {copiedAddrId === r.id
                                    ? id
                                      ? "Alamat disalin"
                                      : "Address copied"
                                    : id
                                    ? "Salin alamat toko"
                                    : "Copy store address"}
                                </span>
                              </button>
                            )}
                          </div>
                        )}

                        {activeHandoff === "courier" && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                              {id ? "Nama Kurir *" : "Courier Name *"}
                              <input
                                type="text"
                                required
                                maxLength={80}
                                placeholder="e.g., JNE, J&T, GoSend"
                                value={handoffCourier[r.id] ?? r.return_courier ?? ""}
                                onChange={(e) => setHandoffCourier((prev) => ({ ...prev, [r.id]: e.target.value }))}
                                className={`${inputBase} mt-1`}
                              />
                            </label>
                            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                              {id ? "Nomor Resi *" : "Tracking / Waybill Number *"}
                              <input
                                type="text"
                                required
                                maxLength={120}
                                placeholder="e.g., JNE123456789"
                                value={handoffTracking[r.id] ?? r.return_tracking_number ?? ""}
                                onChange={(e) => setHandoffTracking((prev) => ({ ...prev, [r.id]: e.target.value }))}
                                className={`${inputBase} mt-1`}
                              />
                            </label>
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={claimBusyId === r.id || courierIncomplete}
                          onClick={() => void saveReturnHandoff(r.id, activeHandoff)}
                          className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          {claimBusyId === r.id
                            ? id
                              ? "Menyimpan..."
                              : "Saving..."
                            : activeHandoff === "in_person"
                            ? id
                              ? "Konfirmasi Antar Langsung ke Toko"
                              : "Confirm In-Person Store Drop-Off"
                            : id
                            ? "Simpan Detail Pengiriman Balik"
                            : "Save Courier Return Details"}
                        </button>
                      </>
                    )}

                    {claimNotice[r.id] && (
                      <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        {claimNotice[r.id]}
                      </p>
                    )}
                  </div>
                );
              })()}

              {/* Dispute Chat Thread */}
              <div className="border-t border-slate-200 dark:border-zinc-800 pt-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-slate-500 dark:text-zinc-400" aria-hidden="true" />
                  <span>
                    {id ? `Percakapan dengan Toko (${msgs.length})` : `Conversation with Store (${msgs.length})`}
                  </span>
                </h3>
                {msgs.length === 0 ? (
                  <p className="text-[13px] text-slate-500 dark:text-zinc-400">
                    {id
                      ? "Belum ada pesan. Kirim pesan di bawah untuk mendiskusikan penyelesaian dengan tim kami."
                      : "No messages yet. Send a message below to discuss the resolution with our team."}
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                    {msgs.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex flex-col gap-0.5 text-xs ${
                          msg.sender_role === "customer" ? "items-end" : "items-start"
                        }`}
                      >
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                          <strong className="text-slate-700 dark:text-zinc-300">{msg.sender_name}</strong> (
                          {msg.sender_role === "staff" ? (id ? "Toko" : "Store") : id ? "Anda" : "You"}) ·{" "}
                          {formatDate(msg.created_at)}
                        </div>
                        <div
                          className={`max-w-[85%] rounded-xl border px-3.5 py-2 whitespace-pre-wrap space-y-2 ${
                            msg.sender_role === "customer"
                              ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-slate-900 dark:text-zinc-100"
                              : "bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100"
                          }`}
                        >
                          {msg.message && msg.message !== "(Attachment)" && <div>{msg.message}</div>}
                          {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                            <div className="grid grid-cols-2 gap-1.5 pt-1">
                              {msg.attachments.map((url: string, idx: number) => (
                                <a
                                  key={`${msg.id}-att-${idx}`}
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block overflow-hidden rounded-lg border border-slate-300 dark:border-zinc-700"
                                >
                                  {isVideoEvidenceUrl(url) ? (
                                    <div className="h-16 flex flex-col items-center justify-center gap-0.5 bg-slate-100 dark:bg-zinc-900 text-[10px] font-semibold">
                                      <Video className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                                      <span>Video {idx + 1}</span>
                                    </div>
                                  ) : (
                                    <img
                                      src={url}
                                      alt={`Attachment ${idx + 1}`}
                                      className="h-16 w-full object-cover"
                                    />
                                  )}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {!isClosed && (
                  <div className="space-y-2">
                    {(chatAttachments[r.id] || []).length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {(chatAttachments[r.id] || []).map((url, idx) => (
                          <div
                            key={`cust-draft-att-${idx}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-2.5 py-1 text-xs"
                          >
                            <span>{isVideoEvidenceUrl(url) ? `Video ${idx + 1}` : `Photo ${idx + 1}`}</span>
                            <button
                              type="button"
                              aria-label="Remove attachment"
                              onClick={() =>
                                setChatAttachments((prev) => ({
                                  ...prev,
                                  [r.id]: (prev[r.id] || []).filter((_, i) => i !== idx),
                                }))
                              }
                              className="text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        maxLength={2000}
                        placeholder={id ? "Tulis balasan ke tim toko..." : "Write a reply to our support team..."}
                        value={chatDrafts[r.id] || ""}
                        onChange={(e) => setChatDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            void sendChatMessage(r.id);
                          }
                        }}
                        className={`${inputBase} flex-1 min-w-[180px]`}
                      />
                      <label
                        className={`${secondaryBtn} ${
                          uploadingChatRmaId === r.id || (chatAttachments[r.id] || []).length >= 4
                            ? "opacity-50 pointer-events-none"
                            : ""
                        }`}
                      >
                        <Paperclip className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {uploadingChatRmaId === r.id
                            ? "..."
                            : id
                            ? "Lampirkan"
                            : "Attach"}
                        </span>
                        <input
                          type="file"
                          accept={RMA_MEDIA_ACCEPT}
                          className="hidden"
                          disabled={
                            uploadingChatRmaId === r.id || (chatAttachments[r.id] || []).length >= 4
                          }
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void uploadChatAttachment(r.id, f);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={
                          claimBusyId === r.id ||
                          (!(chatDrafts[r.id] || "").trim() && (chatAttachments[r.id] || []).length === 0)
                        }
                        onClick={() => void sendChatMessage(r.id)}
                        className={secondaryBtn}
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{id ? "Kirim" : "Send"}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  ) : null;

  return (
    <div className="space-y-6 text-slate-900 dark:text-zinc-100">
      {!embedded && (
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-900 px-3 py-1 text-xs font-semibold text-slate-700 dark:text-zinc-300">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>{id ? "Layanan Retur & Pengembalian Dana" : "Returns & Refund Resolution Center"}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
            {id ? "Pengajuan Pengembalian & Refund" : "Return & Refund Request"}
          </h1>
          <p className="text-sm text-slate-600 dark:text-zinc-400 leading-relaxed max-w-xl">
            {id
              ? "Gunakan akun pemilik pesanan atau sesi tamu dari perangkat saat memesan. Pengajuan memerlukan pesanan yang telah dibayar dan akan ditinjau oleh tim teknis kami."
              : "Sign in with the order owner's account or use the browser session from checkout. Requests apply to paid orders and are reviewed by our support and bench team."}
          </p>
          <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-700 dark:text-zinc-300">
            <Link
              className="underline underline-offset-4 hover:text-emerald-700 dark:hover:text-emerald-400"
              href="/account"
            >
              {id ? "Buka akun saya" : "Go to my account"}
            </Link>
            <span className="text-slate-300 dark:text-zinc-700">·</span>
            <Link
              className="underline underline-offset-4 hover:text-emerald-700 dark:hover:text-emerald-400"
              href="/account?tab=warranty"
            >
              {id ? "Ajukan klaim garansi" : "Claim hardware warranty"}
            </Link>
          </div>
        </header>
      )}

      {activeRequestsSection}

      {/* Main Submission Card */}
      {shouldShowForm && (
      <form
        onSubmit={handleSubmit}
        className={
          embedded
            ? "space-y-5 animate-panel-reveal"
            : "rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 sm:p-7 shadow-sm space-y-6 animate-panel-reveal"
        }
      >
        {/* Step 1: Order & Item Selection */}
        <section className="space-y-3">
          {!lockedOrderNumber ? (
            <div className="space-y-1.5">
              <label htmlFor="rma-order-input" className="block text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {id ? "Nomor Pesanan *" : "Order Number *"}
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="rma-order-input"
                  required
                  maxLength={100}
                  value={order}
                  onChange={(e) => {
                    setOrder(e.target.value);
                    if (orderItems.length > 0) {
                      setOrderItems([]);
                      setSelectedItems({});
                    }
                  }}
                  placeholder="e.g., INC20260902"
                  className={`${inputBase} flex-1 font-mono`}
                />
                <button
                  type="button"
                  disabled={loadingOrder || busy || !order.trim()}
                  onClick={() => void loadOrderContext(order)}
                  className={secondaryBtn}
                >
                  <RefreshCw className={`w-4 h-4 ${loadingOrder ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>
                    {loadingOrder
                      ? id
                        ? "Memuat..."
                        : "Loading..."
                      : id
                      ? "Muat produk & status"
                      : "Load items & status"}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 px-4 py-3 text-xs">
              <div className="flex items-center gap-2">
                <Package className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="text-slate-600 dark:text-zinc-400">{id ? "Pesanan:" : "Order:"}</span>
                <strong className="font-mono text-sm text-slate-950 dark:text-white">{lockedOrderNumber}</strong>
              </div>
              {loadingOrder && (
                <span className="text-slate-500 dark:text-zinc-400">
                  {id ? "Memuat status klaim..." : "Loading claim status..."}
                </span>
              )}
            </div>
          )}

          {orderItems.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400">
                  {id
                    ? "Pilih produk yang diklaim (opsional)"
                    : "Select item(s) you are claiming (optional)"}
                </span>
                <span className="text-xs text-slate-500 dark:text-zinc-400">
                  {Object.keys(selectedItems).length} / {orderItems.length} {id ? "dipilih" : "selected"}
                </span>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-zinc-800">
                {orderItems.map((item) => {
                  const selectedQty = selectedItems[item.id] || 0;
                  const checked = selectedQty > 0;
                  return (
                    <div
                      key={item.id}
                      className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3 text-sm"
                    >
                      <label className="min-h-[44px] flex items-center gap-3 flex-1 min-w-[200px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedItems((prev) => {
                              if ((prev[item.id] || 0) > 0) {
                                const next = { ...prev };
                                delete next[item.id];
                                return next;
                              }
                              return { ...prev, [item.id]: item.quantity };
                            })
                          }
                          className="w-4 h-4 rounded accent-emerald-600 cursor-pointer shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="font-semibold text-slate-950 dark:text-white block leading-snug">
                            {item.name}
                          </span>
                          <span className="text-xs text-slate-600 dark:text-zinc-400">
                            {[item.variant, `Qty ${item.quantity}`, formatRupiah(item.unit_price)]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                      </label>

                      {checked && item.quantity > 1 && (
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-zinc-300">
                          <span>{id ? "Jumlah:" : "Claim qty:"}</span>
                          <select
                            value={selectedQty}
                            onChange={(e) =>
                              setSelectedItems((prev) => ({
                                ...prev,
                                [item.id]: Math.max(1, Math.min(item.quantity, Number(e.target.value))),
                              }))
                            }
                            className="min-h-[44px] rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-semibold text-slate-950 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            {Array.from({ length: item.quantity }, (_, i) => i + 1).map((q) => (
                              <option key={q} value={q}>
                                {q} of {item.quantity}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Step 2: Claim Reason & Physical S/N */}
        <section className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="rma-reason-select" className="block text-sm font-semibold text-slate-900 dark:text-zinc-100">
              {id ? "Alasan Pengembalian / Refund *" : "Return or Refund Reason *"}
            </label>
            <select
              id="rma-reason-select"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={inputBase}
            >
              <option value="defective">{id ? "Produk bermasalah / cacat" : "Product fault / defective"}</option>
              <option value="wrong_item">{id ? "Produk tidak sesuai pesanan" : "Incorrect item received"}</option>
              <option value="damaged">{id ? "Kerusakan pengiriman / fisik" : "Physical or transit damage"}</option>
              <option value="refund_request">
                {id ? "Permintaan refund / pembatalan" : "Refund / order cancellation request"}
              </option>
              <option value="other">{id ? "Alasan lainnya" : "Other reason"}</option>
            </select>
          </div>

          <div className="space-y-2">
            <label htmlFor="rma-serial-input" className="block text-sm font-semibold text-slate-900 dark:text-zinc-100">
              <span className="inline-flex items-center gap-1.5">
                <Barcode className="w-4 h-4 text-slate-500 dark:text-zinc-400" aria-hidden="true" />
                <span>
                  {id
                    ? "Nomor Seri Fisik / S/N (pindai barcode atau foto stiker)"
                    : "Physical Serial Number / S/N (scan barcode or snap sticker photo)"}
                </span>
              </span>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="rma-serial-input"
                maxLength={120}
                value={serial}
                onChange={(e) => {
                  setSerial(e.target.value);
                  setScanFeedback("");
                }}
                placeholder={
                  id
                    ? "Ketik, pindai kamera, atau unggah foto stiker S/N di unit..."
                    : "Type, scan with camera, or upload S/N sticker photo..."
                }
                className={`${inputBase} flex-1 min-w-[200px] font-mono`}
              />
              <ScanActionButtons
                variant="storefront"
                disabled={busy || uploading}
                scanningPhoto={scanningPhoto}
                cameraOpen={cameraOpen}
                scanLabel={id ? "Pindai" : "Scan"}
                photoLabel={id ? "Foto S/N" : "S/N Photo"}
                onToggleCamera={() => {
                  setDetectedCodes([]);
                  setScanFeedback("");
                  setCameraOpen((prev) => !prev);
                }}
                onPhotoSelected={(file) => void handleSerialStickerPhoto(file)}
              />
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              {showSerialPrompt
                ? id
                  ? "Foto stiker S/N pada fisik produk akan otomatis membaca barcode dan melampirkan foto tersebut sebagai bukti verifikasi."
                  : "Snapping an S/N Photo reads the barcode automatically and attaches the physical sticker photo as verification proof."
                : id
                ? "Opsional untuk pembatalan sebelum barang diterima."
                : "Optional for cancellations or claims where the hardware is not in hand."}
            </p>

            {cameraOpen && (
              <LiveBarcodeCamera
                variant="storefront"
                label={id ? "Stiker Nomor Seri" : "Serial Number Sticker"}
                onDetected={(codes) => {
                  setCameraOpen(false);
                  if (codes.length === 1) {
                    setSerial(codes[0]);
                    setScanFeedback(id ? `Barcode terbaca: ${codes[0]}` : `Barcode detected: ${codes[0]}`);
                  } else if (codes.length > 1) {
                    setDetectedCodes(codes);
                  }
                }}
                onClose={() => setCameraOpen(false)}
              />
            )}

            {detectedCodes.length > 0 && (
              <DetectedBarcodePicker
                variant="storefront"
                codes={detectedCodes}
                onPick={(code) => {
                  setSerial(code);
                  setDetectedCodes([]);
                  setScanFeedback(id ? `Dipilih: ${code}` : `Selected: ${code}`);
                }}
                onDismiss={() => setDetectedCodes([])}
              />
            )}

            {scanFeedback && (
              <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{scanFeedback}</span>
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rma-notes-input" className="block text-sm font-semibold text-slate-900 dark:text-zinc-100">
              {id ? "Detail Masalah atau Alasan Refund *" : "Issue Details or Refund Explanation *"}
            </label>
            <textarea
              id="rma-notes-input"
              required
              minLength={10}
              maxLength={1800}
              rows={4}
              placeholder={
                id
                  ? "Jelaskan kendala produk, gejala kerusakan, atau alasan pengembalian dana secara lengkap..."
                  : "Describe the hardware issue, symptoms, or reason for your return/refund request..."
              }
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 p-3.5 text-sm text-slate-950 dark:text-zinc-100 placeholder:text-slate-500 dark:placeholder:text-zinc-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:border-emerald-500"
            />
          </div>

          {/* Evidence Uploads */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {id ? "Foto / Video Bukti (opsional)" : "Supporting Photos or Videos (optional)"}
              </span>
              <span className="text-xs text-slate-500 dark:text-zinc-400">
                {photos.length}/4 {id ? "file (foto <= 5 MB, video <= 25 MB)" : "files (photos <= 5 MB, videos <= 25 MB)"}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label
                className={`${secondaryBtn} ${
                  uploading || photos.length >= 4 ? "opacity-50 pointer-events-none" : ""
                }`}
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>
                  {uploading
                    ? id
                      ? "Mengunggah..."
                      : "Uploading..."
                    : id
                    ? "Unggah foto / video"
                    : "Upload photo or video"}
                </span>
                <input
                  type="file"
                  accept={RMA_MEDIA_ACCEPT}
                  className="hidden"
                  disabled={uploading || photos.length >= 4}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadPhoto(f);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>

            {photos.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                {photos.map((url, idx) => (
                  <div
                    key={`${url}-${idx}`}
                    className="overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-1.5 space-y-1.5"
                  >
                    {isVideoEvidenceUrl(url) ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex h-24 w-full flex-col items-center justify-center gap-1 rounded-lg bg-slate-200/70 dark:bg-zinc-900 px-2 text-center text-xs font-semibold text-slate-800 dark:text-zinc-200 hover:underline"
                      >
                        <Video className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                        <span>{id ? `Video ${idx + 1}` : `Video ${idx + 1}`}</span>
                      </a>
                    ) : (
                      <img
                        src={url}
                        alt={`Evidence ${idx + 1}`}
                        className="h-24 w-full rounded-lg object-cover"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                      className="min-h-[44px] w-full rounded-lg border border-slate-200 dark:border-zinc-800 hover:bg-slate-200/70 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-300 inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{id ? "Hapus" : "Remove"}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-300 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {submitted && (
          <div
            role="status"
            className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300 flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {id
                ? "Pengajuan diterima untuk ditinjau. Anda dapat memantau status dan membalas pesan tim kami di bawah."
                : "Request submitted for review. You can track status and chat with our support team below."}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            disabled={busy || uploading}
            type="submit"
            className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            <span>
              {busy
                ? id
                  ? "Mengirim..."
                  : "Submitting..."
                : id
                ? "Kirim Pengajuan"
                : "Submit Return / Refund Request"}
            </span>
          </button>
          {!lockedOrderNumber && (
            <button
              disabled={loadingOrder || busy || !order.trim()}
              type="button"
              onClick={() => void loadOrderContext(order)}
              className={secondaryBtn}
            >
              {id ? "Periksa status & chat" : "Check existing status & chat"}
            </button>
          )}
        </div>
      </form>
      )}
    </div>
  );
}
