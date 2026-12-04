"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { MAX_CATALOG_IDR, MAX_QUANTITY } from "@/lib/admin/input";
import styles from "./CreateDiscountCodeDialog.module.css";

export function CreateDiscountCodeDialog({ onCreate, onDismiss }: {
  onCreate: (event: FormEvent<HTMLFormElement>) => void;
  onDismiss: () => void;
}) {
  const [discountType, setDiscountType] = useState("percentage");
  const dialog = useRef<HTMLDialogElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const bundle = discountType === "buy_x_get_y";
  const percentage = discountType === "percentage";
  const shipping = discountType === "free_shipping";

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) {
      element.showModal();
      codeInput.current?.focus({ preventScroll: true });
    }
  }, []);

  function close() {
    dialog.current?.close();
    onDismiss();
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }}>
      <header className={styles.header}>
        <h2 id={titleId}>Create discount code</h2>
        <button type="button" className={styles.close} aria-label="Close dialog" onClick={close}><X size={21} /></button>
      </header>
      <form className={styles.form} onSubmit={onCreate}>
        <div className={styles.body}>
          <fieldset className={styles.group}>
            <legend>Offer details</legend>
            <div className={styles.twoColumns}>
              <label>
                Promo code
                <input ref={codeInput} name="code" required placeholder="e.g. RTXSUPER10" className={styles.code} />
              </label>
              <label>
                Campaign title
                <input name="title" required placeholder="e.g. 10% off RTX graphics cards" />
              </label>
            </div>
            <label>
              Description (optional)
              <input name="description" placeholder="e.g. Applies to carts over Rp 5.000.000" />
            </label>
            <div className={styles.threeColumns}>
              <label>
                Discount type
                <select name="discount_type" value={discountType} onChange={event => setDiscountType(event.target.value)}>
                  <option value="percentage">Percentage off</option>
                  <option value="fixed_amount">Fixed amount</option>
                  <option value="free_shipping">Free shipping</option>
                  <option value="buy_x_get_y">Buy X Get Y</option>
                </select>
              </label>
              {!bundle && (
                <label>
                  {percentage ? "Discount (%)" : shipping ? "Shipping cap (IDR)" : "Discount amount (IDR)"}
                  <input key={discountType} name="discount_value" type="number" min={0}
                    max={percentage ? 100 : MAX_CATALOG_IDR} step={percentage ? "0.01" : "1"} required
                    placeholder={percentage ? "e.g. 10" : shipping ? "0 for full coverage" : "e.g. 150000"} />
                </label>
              )}
              <label>
                Max discount (IDR)
                <input name="max_discount" type="number" min={0} placeholder="No cap" />
              </label>
            </div>
          </fieldset>

          {bundle && (
            <fieldset className={styles.group}>
              <legend>Buy X Get Y rule</legend>
              <div className={styles.twoColumns}>
                <label>Buy SKU<input name="buy_sku" required maxLength={160} /></label>
                <label>Buy quantity<input name="buy_quantity" required type="number" min={1} max={MAX_QUANTITY} step={1} defaultValue={1} /></label>
                <label>Get SKU<input name="get_sku" required maxLength={160} /></label>
                <label>Get discount (%)<input name="get_discount_percent" required type="number" min={0} max={100} step="0.01" defaultValue={100} /></label>
              </div>
            </fieldset>
          )}

          <fieldset className={styles.group}>
            <legend>Redemption limits</legend>
            <div className={styles.threeColumns}>
              <label>Minimum cart spend (IDR)<input name="min_spend" type="number" min={0} placeholder="No minimum" /></label>
              <label>Global usage limit<input name="max_global_uses" type="number" min={0} max={MAX_QUANTITY} step={1} placeholder="Unlimited" /></label>
              <label>Uses per customer<input name="max_uses_per_user" type="number" min={0} max={MAX_QUANTITY} step={1} placeholder="Unlimited" /></label>
            </div>
          </fieldset>

          <fieldset className={styles.group}>
            <legend>Schedule (WIB)</legend>
            <div className={styles.twoColumns}>
              <label>Starts on<input name="starts_at" type="date" /></label>
              <label>Ends on<input name="ends_at" type="date" /></label>
            </div>
          </fieldset>
        </div>
        <footer className={styles.footer}>
          <button type="button" onClick={close}>Cancel</button>
          <button type="submit" className={styles.primary}>Create discount code</button>
        </footer>
      </form>
    </dialog>
  );
}
