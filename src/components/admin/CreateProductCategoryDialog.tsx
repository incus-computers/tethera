"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Category } from "@/lib/db/types";
import styles from "./CreateProductCategoryDialog.module.css";

export function CreateProductCategoryDialog({ onClose, onCreated }: {
  onClose: () => void;
  onCreated: (category: Category) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const title = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    return () => element?.close();
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  async function create() {
    if (submitting.current || !name.trim()) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/products/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.detail || result.error || "Could not create this category.");
      onCreated(result.category);
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not create this category.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={title} className={styles.dialog} onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!submitting.current) close();
    }}>
      <form onSubmit={event => { event.preventDefault(); void create(); }}>
        <h2 id={title}>Add category</h2>
        <label>
          Category name
          <input ref={input} value={name} maxLength={80} required disabled={busy} onChange={event => setName(event.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={close}>Cancel</button>
          <button type="submit" disabled={busy || !name.trim()}>{busy ? "Adding…" : "Add category"}</button>
        </footer>
      </form>
    </dialog>
  );
}
