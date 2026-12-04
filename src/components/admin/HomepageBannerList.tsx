"use client";

import Link from "next/link";
import { GripVertical, ImageIcon, MoreHorizontal, Plus } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { compareBannerOrder } from "@/lib/data/promotionalBannersData";
import type { DynamicBannerSlide } from "@/lib/db/types";
import { FloatingReorderRow, ReorderGap, useAnimatedRowReorder } from "./AnimatedRowReorder";
import styles from "./PromotionsWorkspace.module.css";

interface BannerListProps {
  banners: DynamicBannerSlide[];
  onReorder: (previousIds: string[], orderedIds: string[]) => Promise<void>;
  onToggleActive: (id: string, active: boolean) => void;
  onDelete: (id: string) => void;
}

function BannerReorderGap({ index, open }: { index: number; open: boolean }) {
  return (
    <tr className={styles.bannerReorderGap} aria-hidden="true">
      <td colSpan={4}><ReorderGap index={index} open={open} /></td>
    </tr>
  );
}

export function HomepageBannerList({ banners, onReorder, onToggleActive, onDelete }: BannerListProps) {
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const savedOrder = [...banners].sort(compareBannerOrder).map(banner => banner.id);
  const ids = pendingOrder ?? savedOrder;
  const byId = new Map(banners.map(banner => [banner.id, banner]));
  const saving = pendingOrder !== null;
  const { list, preview, handle, rowState, openGap } = useAnimatedRowReorder<HTMLTableSectionElement>({
    ids,
    rowAttribute: "data-banner-id",
    disabled: saving,
    onReorder: next => { void saveOrder(next); },
  });

  async function saveOrder(next: string[]) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPendingOrder(next);
    setError("");
    try {
      await onReorder(savedOrder, next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save banner order.");
    } finally {
      inFlight.current = false;
      setPendingOrder(null);
    }
  }

  function renderBannerCells(banner: DynamicBannerSlide, index: number, floating = false) {
    return (
      <>
        <td className={styles.position}>
          <button type="button" className={styles.reorderGrip} aria-label={`Reorder ${banner.title}`}
            aria-description="Drag the handle or use the Up and Down arrow keys."
            title="Drag to reorder or use the arrow keys" disabled={floating || ids.length < 2}
            aria-disabled={saving || undefined}
            {...(floating ? {} : handle(banner.id))}>
            <span className={styles.reorderGripContent}>
              <GripVertical size={16} aria-hidden="true" />{saving ? index + 1 : banner.display_order ?? index + 1}
            </span>
          </button>
        </td>
        <th scope="row">
          <div className={styles.bannerIdentity}>
            <span className={styles.bannerThumb}>
              {banner.image_url ? <img src={banner.image_url} alt="" loading="lazy" /> : <ImageIcon size={18} aria-hidden="true" />}
            </span>
            <span>{banner.title}</span>
          </div>
        </th>
        <td><span className={styles.state} data-state={banner.is_active ? "Active" : "Hidden"}>{banner.is_active ? "Published" : "Hidden"}</span></td>
        <td>
          <div className={styles.bannerActions}>
            {floating ? (
              <>
                <span className={styles.buttonLink}>Edit</span>
                <span className={styles.bannerMore}><MoreHorizontal size={18} /></span>
              </>
            ) : (
              <>
                <Link className={styles.buttonLink} aria-label={`Edit banner ${banner.title}`} href={`/admin/banners/${encodeURIComponent(banner.id)}`}>Edit</Link>
                <details className={styles.bannerMenu} name="homepage-banner-actions">
                  <summary className={styles.bannerMore} aria-label={`More actions for ${banner.title}`}><MoreHorizontal size={18} aria-hidden="true" /></summary>
                  <div className={styles.bannerMenuActions}>
                    <button type="button" onClick={event => {
                      event.currentTarget.closest("details")?.removeAttribute("open");
                      onToggleActive(banner.id, banner.is_active);
                    }}>{banner.is_active ? "Hide banner" : "Publish banner"}</button>
                    <button type="button" className={styles.danger} aria-label={`Delete banner ${banner.title}`} onClick={event => {
                      event.currentTarget.closest("details")?.removeAttribute("open");
                      onDelete(banner.id);
                    }}>Delete banner</button>
                  </div>
                </details>
              </>
            )}
          </div>
        </td>
      </>
    );
  }

  const movingBanner = preview ? byId.get(preview.id) : undefined;
  return (
    <div className={styles.bannerView}>
      <header className={styles.heading}>
        <div><h2>Homepage banners</h2><p>Drag the handles to change the order of slides on the homepage.</p></div>
        <Link className={`${styles.buttonLink} ${styles.primary}`} href="/admin/banners/new"><Plus size={16} />Add banner</Link>
      </header>
      <span className="sr-only" role="status">{saving ? "Saving banner order…" : ""}</span>
      {error && <p role="alert" className={styles.danger}>{error}</p>}
      {!ids.length ? <p className={`${styles.dataPanel} ${styles.empty}`}>No homepage banners yet.</p> : (
        <table className={styles.bannerTable} aria-label="Homepage banner list" aria-busy={saving}>
          <thead>
            <tr><th scope="col">Order</th><th scope="col">Banner</th><th scope="col">Status</th><th scope="col">Actions</th></tr>
          </thead>
          <tbody data-reorder-active={Boolean(preview) || undefined} ref={list}>
            {ids.map((id, index) => {
              const banner = byId.get(id);
              return banner && (
                <Fragment key={id}>
                  <BannerReorderGap index={index} open={openGap === index} />
                  <tr data-banner-id={id} {...rowState(id, index)}>
                    {renderBannerCells(banner, index)}
                  </tr>
                </Fragment>
              );
            })}
            <BannerReorderGap index={ids.length} open={openGap === ids.length} />
          </tbody>
        </table>
      )}
      {preview && movingBanner && (
        <FloatingReorderRow preview={preview}>
          <table className={`${styles.bannerTable} ${styles.bannerDragTable}`}>
            <colgroup>{preview.columnWidths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
            <tbody><tr>{renderBannerCells(movingBanner, ids.indexOf(preview.id), true)}</tr></tbody>
          </table>
        </FloatingReorderRow>
      )}
    </div>
  );
}
