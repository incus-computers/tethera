"use client";

import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { GripVertical } from "lucide-react";
import { BrandLogoArtwork } from "@/components/marketing/BrandLogoArtwork";
import { isBrandLogoLink, type BrandLogo } from "@/lib/data/brandLogos";
import { MEDIA_ACCEPT } from "@/lib/media/policy";
import { FloatingReorderRow, ReorderGap, useAnimatedRowReorder } from "./AnimatedRowReorder";
import styles from "./PromotionsWorkspace.module.css";

interface BrandLogoEditorProps {
  logos: readonly BrandLogo[];
  updateLogos: (update: (logos: readonly BrandLogo[]) => BrandLogo[]) => void;
  onSave: () => void;
  canSave: boolean;
  saving: boolean;
}

export function BrandLogoEditor({ logos, updateLogos, onSave, canSave, saving }: BrandLogoEditorProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const uploadRequest = useRef<AbortController | null>(null);
  const busy = saving || uploading;
  const { list, preview, handle, rowState, openGap } = useAnimatedRowReorder<HTMLDivElement>({
    ids: logos.map(logo => logo.id),
    rowAttribute: "data-brand-logo-id",
    disabled: busy,
    onReorder: (next, { id, index }) => {
      const positions = new Map(next.map((logoId, position) => [logoId, position]));
      updateLogos(previous => [...previous].sort((a, b) =>
        (positions.get(a.id) ?? next.length) - (positions.get(b.id) ?? next.length)));
      const moved = logos.find(logo => logo.id === id);
      if (moved) setAnnouncement(`${moved.name} moved to position ${index + 1}.`);
    },
  });

  useEffect(() => () => uploadRequest.current?.abort(), []);

  async function saveImage(file: File, receiveUrl: (url: string) => void) {
    if (uploadRequest.current) return;
    const controller = new AbortController();
    uploadRequest.current = controller;
    setUploading(true);
    setError("");

    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch("/api/admin/upload", { method: "POST", body, signal: controller.signal });
      const data = await response.json();
      if (!response.ok || !data.success || typeof data.url !== "string") {
        throw new Error(data.error || "Could not upload the logo.");
      }
      if (!controller.signal.aborted) receiveUrl(data.url);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not upload the logo.");
    } finally {
      if (!controller.signal.aborted) setUploading(false);
      uploadRequest.current = null;
    }
  }

  function addLogo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("name") ?? "").trim();
    const href = String(fields.get("href") ?? "").trim();
    const file = fields.get("logo");
    if (!(file instanceof File) || !file.size || busy) return;
    if (!name) {
      setError("Enter the brand name.");
      return;
    }
    if (href && !isBrandLogoLink(href)) {
      setError("Enter an HTTPS address or a storefront path for the sponsor link.");
      return;
    }

    void saveImage(file, imageUrl => {
      const logo = { id: crypto.randomUUID(), name, imageUrl, ...(href && { href }) };
      updateLogos(previous => [...previous, logo]);
      form.reset();
    });
  }

  function renderLogoRow(logo: BrandLogo, index: number, floating = false) {
    return (
      <>
        <button type="button" className={`${styles.reorderGrip} ${styles.position}`}
          aria-label={`Reorder ${logo.name}`}
          aria-description="Drag the handle or use the Up and Down arrow keys."
          title="Drag to reorder or use the arrow keys" disabled={floating || busy || logos.length < 2}
          {...(floating ? {} : handle(logo.id))}>
          <span className={styles.reorderGripContent}>
            <GripVertical size={16} aria-hidden="true" />{index + 1}
          </span>
        </button>
        <div className={styles.logoPreview}><BrandLogoArtwork logo={logo} /></div>
        <strong className={styles.grow}>{logo.name}</strong>
        <div className={styles.actions}>
          <label className={`${styles.buttonLink} ${styles.logoUpload}`}>
            Replace image
            <input type="file" className="sr-only" aria-label={`Replace image for ${logo.name}`} accept={MEDIA_ACCEPT}
              disabled={floating || busy}
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (!file || busy) return;
                void saveImage(file, imageUrl => updateLogos(previous => previous.map(item =>
                  item.id === logo.id ? { ...item, imageUrl } : item)));
              }} />
          </label>
          <button type="button" className={styles.danger} aria-label={`Remove ${logo.name}`} disabled={floating || busy}
            onClick={() => updateLogos(previous => previous.filter(item => item.id !== logo.id))}>Remove</button>
        </div>
      </>
    );
  }

  const previewIndex = logos.findIndex(logo => logo.id === preview?.id);

  return (
    <>
      <header className={styles.heading}>
        <div><h2>Brand logos</h2><p>Drag the handles to reorder logos. Save the layout to publish your changes.</p></div>
        <button type="button" className={styles.primary} disabled={!canSave || busy} onClick={onSave}>{saving ? "Saving…" : "Save layout"}</button>
      </header>
      <form className={`${styles.dataPanel} ${styles.fields} ${styles.logoForm}`} onSubmit={addLogo}>
        <label>Brand name<input name="name" maxLength={100} required /></label>
        <label>Sponsor link (optional)<input name="href" maxLength={2048} placeholder="https:// or /components" /></label>
        <label>Logo image<input type="file" name="logo" accept={MEDIA_ACCEPT} required disabled={busy} /></label>
        <button type="submit" disabled={busy}>Add logo</button>
      </form>
      {uploading && <p role="status">Uploading logo…</p>}
      {error && <p role="alert" className={styles.danger}>{error}</p>}
      <div className={styles.dataPanel} data-reorder-active={Boolean(preview) || undefined} ref={list}>
        {!logos.length && <p className={styles.empty}>No brand logos. The carousel is hidden when the list is empty.</p>}
        {logos.map((logo, index) => (
          <Fragment key={logo.id}>
            <ReorderGap index={index} open={openGap === index} />
            <div className={`${styles.row} ${styles.layoutRow} ${styles.brandLogoRow}`} data-brand-logo-id={logo.id}
              {...rowState(logo.id, index)}>
              {renderLogoRow(logo, index)}
            </div>
          </Fragment>
        ))}
        <ReorderGap index={logos.length} open={openGap === logos.length} />
        <span className="sr-only" role="status">{announcement}</span>
      </div>
      {preview && previewIndex >= 0 && (
        <FloatingReorderRow preview={preview}>
          <div className={`${styles.row} ${styles.brandLogoRow}`}>{renderLogoRow(logos[previewIndex], previewIndex, true)}</div>
        </FloatingReorderRow>
      )}
    </>
  );
}
