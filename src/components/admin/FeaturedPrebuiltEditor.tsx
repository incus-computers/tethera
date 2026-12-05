"use client";

import { ArrowDown, ArrowUp, Check, Search, X } from "lucide-react";
import { useRef, useState } from "react";
import type { PrebuiltSystem } from "@/lib/data/mockHardware";
import { usePrebuiltCatalog } from "@/lib/data/usePrebuiltCatalog";
import { CatalogLoadNotice } from "@/components/products/CatalogLoadNotice";
import { formatRupiah } from "@/lib/utils/currency";
import styles from "./PromotionsWorkspace.module.css";

interface FeaturedPrebuiltEditorProps {
  ids: string[];
  sectionName: string;
  canSaveLayout: boolean;
  saving: boolean;
  onReset: () => void;
  onSave: (sectionName?: string) => void;
  onMove: (index: number, direction: "up" | "down") => void;
  onReplace: (index: number, id: string) => void;
}

function FeaturedPcPicker({ items, selectedId, otherIds, loading, loadingMore, error, retry, onSelect, onClose }: {
  items: PrebuiltSystem[];
  selectedId?: string;
  otherIds: string[];
  loading: boolean;
  loadingMore: boolean;
  error: boolean;
  retry: () => void;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const visible = items.filter(pc => !otherIds.includes(pc.id) &&
    [pc.name, pc.brand, pc.cpu, pc.gpu, pc.sku].some(field => field.toLowerCase().includes(term)));

  return (
    <section className={styles.pcPicker} id="featured-pc-options" aria-label="Prebuilt PC options">
      <div className={styles.pickerHeading}>
        <strong>Choose a prebuilt PC</strong>
        <button type="button" aria-label="Close PC selector" onClick={onClose}><X size={16} /></button>
      </div>
      <label className={styles.search}>
        <Search size={17} />
        <input autoFocus type="search" value={search} onChange={event => setSearch(event.target.value)}
          aria-label="Search prebuilt PCs" placeholder="Search by model, processor, GPU or SKU" />
      </label>
      {loading && <p role="status">Loading prebuilt PCs…</p>}
      <CatalogLoadNotice loadingMore={loadingMore} error={error} retry={retry} />
      {visible.length > 0 ? (
        <div className={styles.pcGrid}>
          {visible.map(pc => {
            const selected = selectedId === pc.id;
            return (
              <button key={pc.id} type="button" className={styles.pcTile} aria-pressed={selected}
                aria-label={selected ? `${pc.name}, current selection` : `Select ${pc.name}`}
                onClick={() => selected ? onClose() : onSelect(pc.id)}>
                <img src={pc.image || "/incus-logo.png"} alt="" loading="lazy" />
                <strong>{pc.name}</strong>
                <small>{[pc.cpu, pc.gpu].filter(Boolean).join(" · ")}</small>
                <span>{selected ? <><Check size={15} /> Selected</> : formatRupiah(pc.sale_price ?? pc.price)}</span>
              </button>
            );
          })}
        </div>
      ) : !loading && !loadingMore && !error && <p role="status">{term ? "No prebuilt PCs match that search." : "No prebuilt PCs are available for this slot."}</p>}
    </section>
  );
}

export function FeaturedPrebuiltEditor({ ids, sectionName, canSaveLayout, saving, onReset, onSave, onMove, onReplace }: FeaturedPrebuiltEditorProps) {
  const { items, loading, loadingMore, error, retry } = usePrebuiltCatalog();
  const [slot, setSlot] = useState<number | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const pickerTrigger = useRef<HTMLButtonElement | null>(null);
  const name = (nameDraft ?? sectionName).trim();
  const renaming = name !== sectionName.trim();
  const hasFourPCs = ids.length === 4;
  const saveLabel = renaming ? (hasFourPCs ? "Save layout and featured PCs" : "Save layout") : "Save featured PCs";

  function closePicker() {
    setSlot(null);
    pickerTrigger.current?.focus();
  }

  return (
    <>
      <header className={styles.heading}>
        <div>
          <h2>Featured prebuilt PCs</h2>
          <p>Choose four systems for the homepage. The first two also appear on mobile.</p>
        </div>
        <div className={styles.actions}>
          <button type="button" disabled={saving} onClick={() => { setSlot(null); onReset(); }}>Restore default PCs</button>
          <button type="button" className={styles.primary}
            disabled={saving || !name || (!hasFourPCs && !renaming) || (renaming && !canSaveLayout)}
            onClick={() => onSave(renaming ? name : undefined)}>
            {saving ? "Saving…" : saveLabel}
          </button>
        </div>
      </header>
      <div className={`${styles.dataPanel} ${styles.fields}`}>
        <label>
          Section name
          <input type="text" maxLength={100} required value={nameDraft ?? sectionName} disabled={saving}
            onChange={event => setNameDraft(event.target.value)} />
        </label>
      </div>
      <div className={styles.dataPanel}>
        {Array.from({ length: 4 }, (_, index) => {
          const id = ids[index];
          const pc = items.find(item => item.id === id);
          const name = pc?.name ?? (id ? (loading || loadingMore ? "Loading…" : error ? `PC not loaded (${id})` : `Unavailable PC (${id})`) : "Empty slot");
          return (
            <div key={index} className={styles.pcSlot}>
              <div className={styles.row}>
                <span className={styles.position}>{index + 1}</span>
                {pc?.image && <img className={styles.thumb} src={pc.image} alt="" />}
                <strong className={styles.grow}>{name}</strong>
                <div className={styles.actions}>
                  <button type="button" disabled={saving || index > ids.length} aria-expanded={slot === index}
                    aria-label={`${id ? "Replace" : "Choose"} PC in slot ${index + 1}`}
                    onClick={event => {
                      pickerTrigger.current = event.currentTarget;
                      setSlot(slot === index ? null : index);
                    }}>{id ? "Replace" : "Choose"}</button>
                  <button type="button" disabled={saving || !id || index === 0} aria-label={`Move slot ${index + 1} up`}
                    onClick={() => { setSlot(null); onMove(index, "up"); }}><ArrowUp size={15} /></button>
                  <button type="button" disabled={saving || index >= ids.length - 1} aria-label={`Move slot ${index + 1} down`}
                    onClick={() => { setSlot(null); onMove(index, "down"); }}><ArrowDown size={15} /></button>
                </div>
              </div>
              {slot === index && (
                <FeaturedPcPicker items={items} selectedId={id} otherIds={ids.filter((_, position) => position !== index)}
                  loading={loading} loadingMore={loadingMore} error={error} retry={retry} onClose={closePicker}
                  onSelect={productId => { if (!saving) { onReplace(index, productId); closePicker(); } }} />
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
