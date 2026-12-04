"use client";

import { useId, useRef, useState } from "react";
import { bannerCropStyle, bannerCropsEqual, BANNER_MAX_ZOOM, DEFAULT_BANNER_CROP, moveBannerImage, type BannerCrop } from "@/lib/media/bannerCrop";
import styles from "./BannerEditor.module.css";

export function BannerCropEditor({ src, value, onChange, onDone }: {
  src: string;
  value: BannerCrop | null;
  onChange: (crop: BannerCrop | null) => void;
  onDone: () => void;
}) {
  const [screen, setScreen] = useState<"desktop" | "mobile">("desktop");
  const [dragging, setDragging] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const start = useRef<{ pointer: number; x: number; y: number; crop: BannerCrop } | null>(null);
  const hintId = useId();
  const crop = value ?? DEFAULT_BANNER_CROP;

  function pan(base: BannerCrop, x: number, y: number) {
    const bounds = frame.current?.getBoundingClientRect();
    const source = image.current;
    if (!bounds?.width || !bounds.height || !source?.naturalWidth || !source.naturalHeight) return;
    const next = moveBannerImage(base, bounds,
      { width: source.naturalWidth, height: source.naturalHeight }, { x, y });
    if (!bannerCropsEqual(next, crop)) onChange(next);
  }

  function finishDrag(pointer: number) {
    if (start.current?.pointer !== pointer) return;
    start.current = null;
    setDragging(false);
  }

  return (
    <section className={styles.cropEditor} aria-label="Banner crop editor">
      <div className={styles.cropActions} role="group" aria-label="Crop preview size">
        <button type="button" aria-pressed={screen === "desktop"} onClick={() => setScreen("desktop")}>Desktop</button>
        <button type="button" aria-pressed={screen === "mobile"} onClick={() => setScreen("mobile")}>Mobile</button>
      </div>
      <div ref={frame} className={styles.cropFrame} data-screen={screen} data-dragging={dragging || undefined}
        role="group" tabIndex={0} aria-label="Crop image" aria-describedby={hintId}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0 || !image.current?.naturalWidth) return;
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          start.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, crop };
          setDragging(true);
        }}
        onPointerMove={event => {
          const active = start.current;
          if (active?.pointer === event.pointerId) pan(active.crop, event.clientX - active.x, event.clientY - active.y);
        }}
        onPointerUp={event => finishDrag(event.pointerId)}
        onLostPointerCapture={event => finishDrag(event.pointerId)}
        onKeyDown={event => {
          const step = event.shiftKey ? 40 : 12;
          const directions: Record<string, [number, number]> = {
            ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0],
          };
          const direction = directions[event.key];
          if (!direction) return;
          event.preventDefault();
          pan(crop, ...direction);
        }}>
        <img ref={image} src={src} alt="" draggable={false} style={bannerCropStyle(crop)}
          onLoad={() => setImageFailed(false)} onError={() => setImageFailed(true)} />
      </div>
      {imageFailed && <p role="alert" className={styles.error}>The browser could not load this image for cropping.</p>}
      <p id={hintId} className={styles.cropHint}>Drag the image or use the arrow keys to reposition it.</p>
      <label className={styles.cropZoom}>
        <span>Zoom</span>
        <input type="range" min={1} max={BANNER_MAX_ZOOM} step={0.05} value={crop.zoom}
          aria-valuetext={`${crop.zoom.toFixed(2)} times`} onChange={event => onChange({ ...crop, zoom: Number(event.target.value) })} />
      </label>
      <div className={styles.cropActions}>
        <button type="button" onClick={() => onChange(null)} disabled={!value}>Reset crop</button>
        <button type="button" onClick={onDone}>Done</button>
      </div>
    </section>
  );
}
