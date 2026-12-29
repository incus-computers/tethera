"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useTranslation } from "@/components/storefront/StorefrontProvider";
import { useCartStore } from "@/lib/store/useCartStore";
import { useAuthStore } from "@/lib/store/useAuthStore";
import { readPendingCheckout, removePendingCheckout } from "@/lib/checkout/pendingCheckout";

const statusMessages = {
  checking: "Checking payment…",
  pending: "Payment is pending. You can check its status again here.",
  unknown: "Payment could not be confirmed. Check its status again before making another payment.",
  settled: "Payment verified. Your order is confirmed.",
  review: "Payment needs review. Please contact support before trying another payment.",
  cancelled: "This payment expired or was cancelled. Start a new checkout to get a fresh quote for your basket.",
};

function PaymentStatus() {
  const { t } = useTranslation();
  const orderId = useSearchParams().get("orderId");
  const [state, setState] = useState<keyof typeof statusMessages>("checking");
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  const [error, setError] = useState("");
  const activeRequest = useRef<AbortController | null>(null);

  const check = useCallback(async () => {
    if (!orderId) {
      setState("unknown");
      setError("Missing order reference.");
      return;
    }

    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    setError("");
    setState("checking");
    try {
      const response = await fetch("/api/checkout/midtrans/status", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }), signal: request.signal,
      });
      const result = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok || result.success !== true) {
        throw new Error(result.error || result.detail || "Payment verification is unavailable.");
      }

      if (result.state === "settled" || result.state === "cancelled") {
        if (result.state === "settled" && typeof result.orderNumber === "string" && result.orderNumber) {
          setOrderNumber(result.orderNumber);
        }
        const attempt = readPendingCheckout();
        if (attempt?.orderId === orderId) {
          const cart = useCartStore.getState();
          if (result.state === "settled" && JSON.stringify(cart.items) === JSON.stringify(attempt.payload.items) &&
              JSON.stringify(cart.customPCs) === JSON.stringify(attempt.payload.customPCs)) cart.clearCart();
          try { removePendingCheckout(attempt.key); } catch { /* Storage does not change the verified payment status. */ }
        }
        setState(result.state);
      } else if (result.state === "review") {
        setState("review");
      } else {
        setState(result.state === "pending" || result.state === "creating" ? "pending" : "unknown");
      }
    } catch (failure) {
      if (request.signal.aborted) return;
      setState("unknown");
      setError(failure instanceof Error ? failure.message : "Payment verification is unavailable.");
    }
  }, [orderId]);

  useEffect(() => {
    void check();
    return () => activeRequest.current?.abort();
  }, [check]);

  return (
    <main className="mx-auto max-w-xl space-y-5 p-8">
      <h1 className="text-2xl font-bold">{t("Payment status")}</h1>
      <p role="status">{t(statusMessages[state])}</p>
      {state === "settled" && orderNumber && (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm">
          {t("Order number:")} <strong className="font-mono">{orderNumber}</strong>
        </p>
      )}
      {error && <p role="alert">{t(error)}</p>}
      {state !== "cancelled" && state !== "settled" && (
        <button type="button" className="rounded border px-4 py-2" disabled={state === "checking"} onClick={() => void check()}>
          {t("Check payment")}
        </button>
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {state === "cancelled" ? (
          <Link href="/checkout" className="rounded-md bg-[#52E394] px-4 py-2.5 font-semibold text-[#0A0B0E]">
            {t("Start a new checkout")}
          </Link>
        ) : <Link href="/checkout" className="underline">{t("Return to checkout")}</Link>}
        {state === "settled" && orderNumber && (
          <Link href={`/orders/track?order=${encodeURIComponent(orderNumber)}`} className="rounded-md bg-[#52E394] px-4 py-2.5 font-semibold text-[#0A0B0E]">
            {t("Track order")}
          </Link>
        )}
        <Link href="/transactions" className="underline">{t("View orders")}</Link>
      </div>
    </main>
  );
}

export default function PaymentPage() {
  const signOutVersion = useAuthStore(state => state.signOutVersion);
  return <Suspense fallback={<p>Loading payment status…</p>}><PaymentStatus key={signOutVersion} /></Suspense>;
}
