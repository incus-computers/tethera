"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, LoaderCircle, Truck, X } from "lucide-react";
import type { Order } from "@/lib/db/types";
import { FLAGSHIP_ORIGIN } from "@/lib/shipping/distance";
import { getCheckoutCourier, getOrderShippingMethod } from "@/lib/shipping/orderCourier";
import { OrderSerialsPanel, type SerialSummary } from "./OrderSerialsPanel";
import styles from "./OrderDispatchDialog.module.css";

export type DispatchOrder = Pick<Order, "id" | "order_number" | "customer_name" | "shipping_address" | "status"> & {
  courier_info?: (NonNullable<Order["courier_info"]> & { quote_origin?: { address?: string } }) | null;
};

type DispatchRequest = {
  action: "dispatch";
  packingConfirmed: boolean;
  deliveryType: "now" | "scheduled";
  deliveryDate?: string;
  deliveryTime?: string;
} | { action: "reconcile"; biteshipOrderId: string };

type BookingResult = { message: string; order?: Partial<Order>; insuranceReview?: boolean };

export function OrderDispatchDialog({ order, demo, authToken, onClose, onBooked }: {
  order: DispatchOrder;
  demo: boolean;
  authToken?: string | null;
  onClose: () => void;
  onBooked: (result: BookingResult) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const title = useId();
  const bookingForm = useId();
  const [pickup, setPickup] = useState<"now" | "scheduled">("now");
  const [date, setDate] = useState(() => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const [time, setTime] = useState("14:00");
  const [packed, setPacked] = useState(false);
  const [bookingId, setBookingId] = useState("");
  const [busy, setBusy] = useState<DispatchRequest["action"] | null>(null);
  const [error, setError] = useState("");
  const [insuranceReview, setInsuranceReview] = useState(false);
  const [serialSummary, setSerialSummary] = useState<SerialSummary>({
    loaded: false,
    hasTracked: true,
    total: 0,
    recorded: 0,
    complete: false,
  });

  const info = order.courier_info;
  const savedCourier = getCheckoutCourier(info);
  const scheduled = demo && pickup === "scheduled";
  const address = order.shipping_address;
  const destination = address && [address.street, address.unit, address.subdistrict, address.city, address.province, address.postalCode]
    .filter(Boolean).join(", ");
  const origin = info?.quote_origin?.address || (demo ? `${FLAGSHIP_ORIGIN.address}, ${FLAGSHIP_ORIGIN.postalCode}` : "");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function close() {
    if (submitting.current) return;
    dialog.current?.close();
    onClose();
  }

  async function submit(request: DispatchRequest) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(request.action);
    setError("");
    try {
      const response = await fetch("/api/admin/courier/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
        body: JSON.stringify({ orderId: order.id, ...request }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success) throw new Error(result?.detail || result?.error || "Courier booking could not be completed.");
      onBooked(result);
      if (result.insuranceReview) {
        setInsuranceReview(true);
        setError(result.message);
      } else {
        onClose();
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Courier booking could not be completed.");
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  }

  const canBook = Boolean(savedCourier) && !insuranceReview && (demo || packed);

  const showTwoColumns = serialSummary.hasTracked;

  return (
    <dialog ref={dialog} className={`${styles.dialog} ${showTwoColumns ? styles.wide : ""}`} aria-labelledby={title} onCancel={event => { event.preventDefault(); close(); }}>
      <header className={styles.header}>
        <div>
          <h2 id={title}>Find courier &amp; dispatch</h2>
          <p><strong>#{order.order_number || order.id}</strong>{order.customer_name && ` · ${order.customer_name}`}</p>
        </div>
        <button type="button" className={styles.iconButton} disabled={busy !== null} aria-label="Close dispatch" onClick={close}><X size={21} /></button>
      </header>

      <div className={styles.body}>
        <div className={showTwoColumns ? styles.columns : styles.singleColumn}>
          <div className={styles.leftColumn}>
            <section aria-label="Delivery details" className={styles.addresses}>
              <div><h3>Pickup from</h3><p>{origin || "Pickup address unavailable"}</p></div>
              <div><h3>Deliver to</h3><p>{destination || "Delivery address unavailable"}</p></div>
            </section>

            <form id={bookingForm} className={styles.booking} onSubmit={event => {
              event.preventDefault();
              if (!canBook) return;
              void submit({ action: "dispatch", packingConfirmed: packed, deliveryType: scheduled ? "scheduled" : "now",
                ...(scheduled && { deliveryDate: date, deliveryTime: time }) });
            }}>
              <section className={styles.section} aria-labelledby={`${title}-courier`}>
                <h3 id={`${title}-courier`}>Courier service</h3>
                {savedCourier ? <div className={styles.saved}>
                  <strong>{getOrderShippingMethod(order)}</strong>
                  <small>Selected at checkout</small>
                </div> : <p className={styles.noQuote}>This order has no saved checkout courier and service. Review the order before dispatch.</p>}
              </section>

              <fieldset className={styles.section} disabled={busy !== null}>
                <legend>Pickup timing</legend>
                {demo ? <div className={styles.timing}>
                  <label><input type="radio" name="pickup" checked={!scheduled} onChange={() => setPickup("now")} /> As soon as possible</label>
                  <label><input type="radio" name="pickup" checked={scheduled} onChange={() => setPickup("scheduled")} /> Schedule pickup</label>
                </div> : <p className={styles.muted}>Request pickup as soon as the courier is available.</p>}
                {scheduled && <div className={styles.dates}>
                  <label className={styles.field}>Pickup date<input type="date" required value={date} onChange={event => setDate(event.target.value)} /></label>
                  <label className={styles.field}>Pickup time (WIB)<input type="time" required value={time} onChange={event => setTime(event.target.value)} /></label>
                </div>}
              </fieldset>

              <label className={styles.packing}>
                <input type="checkbox" checked={packed} required={!demo} disabled={busy !== null} onChange={event => setPacked(event.target.checked)} />
                <span>
                  <strong>Confirm packing</strong>
                  <span>{demo
                    ? "The parcel is packed and ready for pickup."
                    : "The packed dimensions and weight match the saved quote, and fragile items are secured."}</span>
                </span>
              </label>
              <p className={styles.muted}>Every courier booking requests insurance for the full value of the goods. Wait for Biteship to confirm coverage before handing over the parcel.</p>
            </form>

            <details className={styles.recovery}>
              <summary>Recover an existing booking <ChevronDown size={16} aria-hidden="true" /></summary>
              <form onSubmit={event => {
                event.preventDefault();
                if (bookingId.trim()) void submit({ action: "reconcile", biteshipOrderId: bookingId.trim() });
              }}>
                <p>Use this if a booking request came back without a clear result.</p>
                <label className={styles.field}>Biteship order ID<input type="text" autoComplete="off" spellCheck={false} value={bookingId}
                  disabled={busy !== null} onChange={event => setBookingId(event.target.value)} required /></label>
                <button type="submit" disabled={busy !== null || !bookingId.trim()}>
                  {busy === "reconcile" ? "Checking booking…" : "Check existing booking"}
                </button>
              </form>
            </details>
          </div>

          {showTwoColumns && (
            <div className={styles.rightColumn}>
              <OrderSerialsPanel
                orderId={order.id}
                orderStatus={order.status}
                canEdit={busy === null}
                prominent
                onStatusChange={setSerialSummary}
              />
            </div>
          )}
        </div>
      </div>

      <footer className={styles.footer}>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div>
          <button type="button" disabled={busy !== null} onClick={close}>Cancel</button>
          <button type="submit" className={styles.primary} form={bookingForm} disabled={busy !== null || !canBook}>
            {busy === "dispatch" ? <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden="true" /> : <Truck size={16} aria-hidden="true" />}
            {busy === "dispatch" ? "Booking pickup…" : "Book courier pickup"}
          </button>
        </div>
      </footer>
    </dialog>
  );
}
