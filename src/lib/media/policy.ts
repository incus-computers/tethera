// Shared with admin file pickers; the server independently enforces every limit.
export const MEDIA_ACCEPT = "image/jpeg,image/png,image/webp";
export const MEDIA_MAX_BYTES = 5 * 1024 * 1024;
export const MEDIA_MAX_PIXELS = 16_000_000;
export const MEDIA_MAX_DIMENSION = 8000;
export const MEDIA_OUTPUT_DIMENSION = 2560;
export const MEDIA_BUCKET = "catalog-media-v1";
export const MEDIA_FILE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/;

export const RMA_VIDEO_ACCEPT = "video/mp4,video/webm,video/quicktime";
export const RMA_MEDIA_ACCEPT = `${MEDIA_ACCEPT},${RMA_VIDEO_ACCEPT}`;
export const RMA_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export const RMA_VIDEO_BUCKET = "rma-evidence-v1";
export const RMA_VIDEO_FILE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(mp4|webm)$/;

export function isVideoEvidenceUrl(url: string): boolean {
  return /\.(mp4|webm)(?:[?#].*)?$/i.test(url.trim());
}
