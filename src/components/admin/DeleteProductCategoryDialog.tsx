"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Category } from "@/lib/db/types";
import styles from "./CreateProductCategoryDialog.module.css";

export function DeleteProductCategoryDialog({ category, onClose, onDeleted }: {
  category: Category;
  onClose: () => void;
  onDeleted: (slug: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const title = useId();
  const description = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function remove() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/products/categories?slug=${encodeURIComponent(category.slug)}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.detail || result.error || "Could not delete this category.");
      dialog.current?.close();
      onDeleted(category.slug);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not delete this category.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={title} aria-describedby={description} className={styles.dialog} onCancel={event => {
      event.preventDefault();
      if (!submitting.current) onClose();
    }}>
      <form onSubmit={event => { event.preventDefault(); void remove(); }}>
        <h2 id={title}>Delete category</h2>
        <p id={description}><strong>{category.name}</strong> will be removed from Products &amp; Stock and the storefront menu.</p>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={styles.danger} disabled={busy}>{busy ? "Deleting…" : "Delete category"}</button>
        </footer>
      </form>
    </dialog>
  );
}
