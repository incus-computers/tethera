"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AdminThemeToggle } from "@/components/admin/AdminTheme";
import { BannerPreview } from "./BannerPreview";
import { BannerCropEditor } from "./BannerCropEditor";
import { BannerDestinationPicker } from "./BannerDestinationPicker";
import { bannerCropsEqual, readBannerCrop } from "@/lib/media/bannerCrop";
import { MEDIA_ACCEPT } from "@/lib/media/policy";
import { mapBannerToPromoSlide } from "@/lib/data/promotionalBannersData";
import type { DynamicBannerSlide } from "@/lib/db/types";
import styles from "./BannerEditor.module.css";

const bannerList = "/admin?tab=promotions&view=banners";

function isBannerDestination(value: string) {
  if (value.startsWith("#") || /^\/(?![\/\\])/.test(value)) return true;
  if (!/^https:\/\//i.test(value)) return false;
  try {
    return Boolean(new URL(value).hostname);
  } catch {
    return false;
  }
}

function formValues(banner?: DynamicBannerSlide, position = 1) {
  return {
    title: banner?.title ?? "",
    description: banner?.description ?? "",
    highlight: banner?.highlight ?? "",
    perk: banner?.perk ?? "",
    badge: banner?.badge ?? "",
    cta_text: banner?.cta_text ?? "",
    cta_link: banner?.cta_link ?? "/components",
    secondary_cta_text: banner?.secondary_cta_text ?? "",
    secondary_cta_link: banner?.secondary_cta_link ?? "",
    image_url: banner?.image_url ?? "",
    image_crop: readBannerCrop(banner?.image_crop),
    hide_overlay: banner?.hide_overlay ?? false,
    display_order: String(banner?.display_order ?? position),
  };
}

function BannerEditor({ banner, position }: { banner?: DynamicBannerSlide; position: number }) {
  const router = useRouter();
  const [draft, setDraft] = useState(() => formValues(banner, position));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [error, setError] = useState("");
  const type = banner && draft.image_url.trim() === (banner.image_url ?? "")
    ? banner.type
    : draft.image_url.trim() ? "image" : "content";
  const artworkOnly = type === "image" && draft.hide_overlay;

  function update<K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) {
    setDraft(previous => ({ ...previous, [key]: value }));
  }

  function setArtwork(url: string, openCrop: boolean) {
    setDraft(previous => ({ ...previous, image_url: url, image_crop: null }));
    setCropOpen(openCrop);
  }

  async function upload(file: File) {
    setUploading(true);
    setError("");
    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch("/api/admin/upload", { method: "POST", body });
      const data = await response.json();
      if (!response.ok || !data.success || typeof data.url !== "string") throw new Error(data.error || "Could not upload the image.");
      setArtwork(data.url, true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not upload the image.");
    } finally {
      setUploading(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || uploading) return;
    setError("");
    const fields = {
      ...draft,
      title: draft.title.trim(),
      image_url: draft.image_url.trim(),
      cta_link: draft.cta_link.trim(),
      secondary_cta_link: draft.secondary_cta_link.trim(),
      display_order: Number(draft.display_order),
    };
    if (!fields.cta_link) {
      setError("Select a destination for this banner.");
      return;
    }
    if (!fields.title || !Number.isSafeInteger(fields.display_order)) {
      setError("Enter a headline and valid slide position.");
      return;
    }
    const invalidLink = (fields.cta_link !== banner?.cta_link && !isBannerDestination(fields.cta_link))
      || (fields.secondary_cta_link && fields.secondary_cta_link !== banner?.secondary_cta_link
        && !isBannerDestination(fields.secondary_cta_link));
    if (invalidLink) {
      setError("Use a storefront path or an HTTPS link for the destination.");
      return;
    }

    const original = banner && formValues(banner);
    const patch: Partial<DynamicBannerSlide> = {};
    for (const key of Object.keys(draft) as Array<keyof typeof draft>) {
      if (key === "image_crop") {
        if (!bannerCropsEqual(fields.image_crop, original?.image_crop)) patch.image_crop = fields.image_crop;
        continue;
      }
      if (!original || String(fields[key]) !== String(original[key])) {
        Object.assign(patch, { [key]: fields[key] });
      }
    }
    if (!original || fields.image_url !== original.image_url) patch.type = type;

    setSaving(true);
    try {
      const response = await fetch("/api/admin/banners", {
        method: banner ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(banner ? { id: banner.id, ...patch } : patch),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.detail || data.error || "Could not save the banner.");
      router.push(bannerList);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the banner.");
      setSaving(false);
    }
  }

  const preview = mapBannerToPromoSlide({
    ...banner, ...draft, display_order: Number(draft.display_order), type, is_active: banner?.is_active ?? true, id: banner?.id ?? "preview",
  });

  return (
    <>
      <header className={styles.heading}>
        <h1>{banner ? "Edit homepage banner" : "Add homepage banner"}</h1>
        {banner && <span className={styles.status}>{banner.is_active ? "Published" : "Hidden"}</span>}
      </header>
      <div className={styles.columns}>
        <form className={styles.panel} onSubmit={save}>
          <fieldset className={styles.fields} disabled={saving || uploading}>
            <legend>Artwork</legend>
            <label>
              <span>Image URL</span>
              <input value={draft.image_url} placeholder="Paste a link or upload an image" onChange={event => setArtwork(event.target.value, false)} />
            </label>
            <label>
              <span>Upload image</span>
              <input type="file" accept={MEDIA_ACCEPT} onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void upload(file);
              }} />
            </label>
            {draft.image_url.trim() && (
              cropOpen ? (
                <BannerCropEditor key={draft.image_url} src={draft.image_url.trim()} value={draft.image_crop}
                  onChange={crop => update("image_crop", crop)} onDone={() => setCropOpen(false)} />
              ) : (
                <div className={styles.cropActions}>
                  <button type="button" onClick={() => setCropOpen(true)}>Adjust crop</button>
                </div>
              )
            )}
            <label className={styles.check}>
              <input type="checkbox" disabled={type !== "image"} checked={draft.hide_overlay} onChange={event => update("hide_overlay", event.target.checked)} />
              Use image only
            </label>
          </fieldset>
          <fieldset className={styles.fields} disabled={saving}>
            <legend>Content and link</legend>
            <label>
              <span>Headline</span>
              <input required value={draft.title} onChange={event => update("title", event.target.value)} />
            </label>
            {!artworkOnly && (
              <>
                <label>
                  <span>Short label <small>Optional</small></span>
                  <input value={draft.badge} onChange={event => update("badge", event.target.value)} />
                </label>
                <label>
                  <span>Description</span>
                  <textarea rows={3} value={draft.description} onChange={event => update("description", event.target.value)} />
                </label>
                <label>
                  <span>Button text</span>
                  <input placeholder="Explore now" value={draft.cta_text} onChange={event => update("cta_text", event.target.value)} />
                </label>
              </>
            )}
            <BannerDestinationPicker value={draft.cta_link} onChange={href => update("cta_link", href)} />
            <label>
              <span>Slide position</span>
              <input type="number" step={1} required value={draft.display_order} onChange={event => update("display_order", event.target.value)} />
            </label>
          </fieldset>
          {!artworkOnly && (
            <details className={styles.extra}>
              <summary>Optional banner details</summary>
              <fieldset className={styles.fields} disabled={saving}>
                <label>
                  <span>Highlight</span>
                  <input value={draft.highlight} onChange={event => update("highlight", event.target.value)} />
                </label>
                <label>
                  <span>Perk</span>
                  <input value={draft.perk} onChange={event => update("perk", event.target.value)} />
                </label>
                {type === "content" && (
                  <>
                    <label>
                      <span>Secondary button text</span>
                      <input value={draft.secondary_cta_text} onChange={event => update("secondary_cta_text", event.target.value)} />
                    </label>
                    <label>
                      <span>Secondary button link</span>
                      <input value={draft.secondary_cta_link} onChange={event => update("secondary_cta_link", event.target.value)} />
                    </label>
                  </>
                )}
              </fieldset>
            </details>
          )}
          <footer className={styles.actions}>
            {uploading && <p role="status">Uploading image…</p>}
            {error && <p role="alert" className={styles.error}>{error}</p>}
            <Link href={bannerList}>Cancel</Link>
            <button type="submit" disabled={saving || uploading}>{saving ? "Saving…" : banner ? "Save changes" : "Publish banner"}</button>
          </footer>
        </form>
        <section aria-label="Banner preview" className={styles.preview}>
          <h2>Banner preview</h2>
          <BannerPreview slide={preview} />
        </section>
      </div>
    </>
  );
}

function BannerPage({ id }: { id: string }) {
  const creating = id === "new";
  const [details, setDetails] = useState<{ banner?: DynamicBannerSlide; position: number } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/admin/banners", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (response.status === 401) throw new Error("Sign in to Admin to open the banner editor.");
        if (!response.ok || !data.success) throw new Error(data.detail || data.error || "Could not load homepage banners.");
        if (!data.canEdit) throw new Error("Super admin access is required to edit homepage banners.");
        const banners: DynamicBannerSlide[] = data.banners;
        const banner = creating ? undefined : banners.find(item => item.id === id);
        if (!creating && !banner) throw new Error("This banner could not be found.");
        setDetails({ banner, position: Math.max(0, ...banners.map(item => item.display_order)) + 1 });
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not load this banner.");
      }
    }
    void load();
    return () => controller.abort();
  }, [id, creating]);

  return (
    <article className={styles.page}>
      <nav className={styles.top} aria-label="Banner editor navigation">
        <Link href={bannerList}><ArrowLeft size={18} /> Homepage banners</Link>
        <AdminThemeToggle />
      </nav>
      {details ? <BannerEditor {...details} /> : error ? <p role="alert" className={styles.error}>{error}</p> : <p role="status">Loading banner…</p>}
    </article>
  );
}

export default function AdminBannerPage() {
  const { id } = useParams<{ id: string }>();
  return <BannerPage key={id} id={id} />;
}
