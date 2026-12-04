import type { CSSProperties } from "react";

export interface BannerCrop {
  x: number;
  y: number;
  zoom: number;
}

export const DEFAULT_BANNER_CROP: BannerCrop = { x: 50, y: 50, zoom: 1 };
export const BANNER_MAX_ZOOM = 3;

export function readBannerCrop(value: unknown): BannerCrop | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { x, y, zoom } = value as Partial<BannerCrop>;
  if (typeof x !== "number" || !Number.isFinite(x) || x < 0 || x > 100 ||
      typeof y !== "number" || !Number.isFinite(y) || y < 0 || y > 100 ||
      typeof zoom !== "number" || !Number.isFinite(zoom) || zoom < 1 || zoom > BANNER_MAX_ZOOM) return null;
  return { x, y, zoom };
}

export function bannerCropStyle(crop: BannerCrop | null | undefined): CSSProperties | undefined {
  if (!crop) return undefined;
  const position = `${crop.x}% ${crop.y}%`;
  return {
    objectFit: "cover",
    objectPosition: position,
    transform: `scale(${crop.zoom})`,
    transformOrigin: position,
  };
}

export function bannerCropsEqual(a?: BannerCrop | null, b?: BannerCrop | null) {
  return a?.x === b?.x && a?.y === b?.y && a?.zoom === b?.zoom;
}

export function moveBannerImage(
  crop: BannerCrop,
  frame: { width: number; height: number },
  image: { width: number; height: number },
  offset: { x: number; y: number },
): BannerCrop {
  const scale = Math.max(frame.width / image.width, frame.height / image.height) * crop.zoom;
  const overflowX = image.width * scale - frame.width;
  const overflowY = image.height * scale - frame.height;
  const position = (start: number, distance: number, overflow: number) =>
    overflow < 1 ? start : Math.min(100, Math.max(0, start - distance / overflow * 100));
  return {
    x: position(crop.x, offset.x, overflowX),
    y: position(crop.y, offset.y, overflowY),
    zoom: crop.zoom,
  };
}
