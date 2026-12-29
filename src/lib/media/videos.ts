import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getServerSupabase } from "@/lib/db/client";
import { checkDatabaseReadiness } from "@/lib/db/health";
import { BaseRepository } from "@/lib/db/repositories/base.repository";
import {
  MEDIA_MAX_BYTES,
  RMA_VIDEO_BUCKET,
  RMA_VIDEO_FILE_PATTERN,
  RMA_VIDEO_MAX_BYTES,
} from "./policy";
import { MediaError } from "./images";

interface MediaAsset {
  id: string;
  file_name: string;
  sha256: string;
  size_bytes: number;
  width: number;
  height: number;
  created_by: string;
  created_at: string;
}

const assets = () => new BaseRepository<MediaAsset>("media_assets");

function demoVideoBytes() {
  const state = globalThis as typeof globalThis & { __demoRmaVideoBytes?: Map<string, Buffer> };
  return (state.__demoRmaVideoBytes ||= new Map());
}

function storageFailure(): never {
  throw new MediaError("Evidence video storage is temporarily unavailable. Please retry.", 503);
}

/** Bound streamed multipart upload up to 25 MB for RMA evidence (photo or video). */
export async function readRmaEvidenceFile(request: Request): Promise<File> {
  const maxRequest = RMA_VIDEO_MAX_BYTES + 64 * 1024;
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) {
    throw new MediaError("Upload one photo (JPEG/PNG/WebP) or video (MP4/WebM/MOV) using the file field.", 415);
  }
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxRequest)) {
    throw new MediaError("Evidence uploads must be 25 MB or smaller.", 413);
  }
  if (!request.body) throw new MediaError("No file provided.");

  const reader = request.body.getReader();
  let size = 0;
  let finished = false;
  let failure: MediaError | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;

  function stop(controller: ReadableStreamDefaultController<Uint8Array>, error: MediaError) {
    failure = error;
    controller.error(error);
    void reader.cancel().catch(() => {});
  }

  const bounded = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        deadline = setTimeout(() => {
          stop(controller, new MediaError("Evidence upload timed out. Please retry.", 408));
        }, 60_000);
        deadline.unref?.();
      },
      async pull(controller) {
        const { done, value } = await reader.read();
        if (failure) return;
        if (done) {
          finished = true;
          clearTimeout(deadline);
          controller.close();
          return;
        }
        size += value.byteLength;
        if (size > maxRequest) {
          stop(controller, new MediaError("Evidence uploads must be 25 MB or smaller.", 413));
          return;
        }
        controller.enqueue(value);
      },
    },
    { highWaterMark: 0 }
  );

  let form: FormData;
  try {
    form = await new Response(bounded, { headers: { "content-type": contentType } }).formData();
  } catch {
    throw failure ?? new MediaError("Invalid upload form.");
  } finally {
    clearTimeout(deadline);
    if (!finished && !failure) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  const entries = Array.from(form.entries());
  if (entries.length !== 1 || entries[0][0] !== "file" || !(entries[0][1] instanceof File)) {
    throw new MediaError("Upload exactly one photo or video using the file field.");
  }
  const file = entries[0][1];
  if (!file.size) throw new MediaError("The uploaded file is empty.");
  if (file.size > RMA_VIDEO_MAX_BYTES) {
    throw new MediaError("Evidence uploads must be 25 MB or smaller.", 413);
  }
  return file;
}

export function detectVideoFormat(bytes: Buffer): { ext: "mp4" | "webm"; contentType: "video/mp4" | "video/webm" } | null {
  if (bytes.length < 12) return null;
  // ISO Base Media File Format (MP4 / QuickTime MOV): bytes 4..7 == "ftyp"
  if (bytes.toString("ascii", 4, 8) === "ftyp") {
    return { ext: "mp4", contentType: "video/mp4" };
  }
  // WebM / Matroska EBML header: 1A 45 DF A3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { ext: "webm", contentType: "video/webm" };
  }
  return null;
}

export function isImageSignature(bytes: Buffer): boolean {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return true;
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return true;
  return false;
}

export async function validateVideoFile(file: File): Promise<{ bytes: Buffer; ext: "mp4" | "webm"; contentType: "video/mp4" | "video/webm" }> {
  if (file.size > RMA_VIDEO_MAX_BYTES) {
    throw new MediaError("Video uploads must be 25 MB or smaller.", 413);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const detected = detectVideoFormat(bytes);
  if (!detected) {
    throw new MediaError("Unsupported video format. Upload an MP4, WebM, or MOV video.", 415);
  }
  return { bytes, ...detected };
}

export function assertImageSizeLimit(file: File) {
  if (file.size > MEDIA_MAX_BYTES) {
    throw new MediaError("Photo uploads must be 5 MB or smaller.", 413);
  }
}

async function videoBucket() {
  const client = getServerSupabase();
  if (!client) return null;
  try {
    await checkDatabaseReadiness();
    const { data, error } = await client.storage.getBucket(RMA_VIDEO_BUCKET);
    if (error || !data || data.public !== false) storageFailure();
    return client.storage.from(RMA_VIDEO_BUCKET);
  } catch {
    return storageFailure();
  }
}

export async function saveVideo(
  video: { bytes: Buffer; ext: "mp4" | "webm"; contentType: "video/mp4" | "video/webm" },
  actor: string
) {
  const id = randomUUID();
  const fileName = `${id}.${video.ext}`;
  const store = await videoBucket();
  if (store) {
    try {
      const { error } = await store.upload(fileName, video.bytes, {
        contentType: video.contentType,
        cacheControl: "3600",
        upsert: false,
      });
      if (error) storageFailure();
    } catch {
      storageFailure();
    }
  } else {
    const memory = demoVideoBytes();
    const total = Array.from(memory.values()).reduce((n, b) => n + b.length, 0);
    if (total + video.bytes.length > 128 * 1024 * 1024) {
      throw new MediaError("Demo video storage is full. Restart the demo server to reset it.", 503);
    }
    memory.set(fileName, Buffer.from(video.bytes));
  }

  try {
    await assets().create({
      id,
      file_name: fileName,
      sha256: createHash("sha256").update(video.bytes).digest("hex"),
      size_bytes: video.bytes.length,
      width: 0,
      height: 0,
      created_by: actor,
      created_at: new Date().toISOString(),
    });
  } catch {
    storageFailure();
  }

  return {
    fileName,
    url: `/api/uploads/${fileName}`,
    sizeBytes: video.bytes.length,
    kind: "video" as const,
    contentType: video.contentType,
  };
}

export async function loadVideo(fileName: string) {
  const match = RMA_VIDEO_FILE_PATTERN.exec(fileName);
  if (!match) return null;
  const ext = match[1] as "mp4" | "webm";
  const id = fileName.slice(0, -(ext.length + 1));
  const record = await assets().findById(id);
  if (!record) return null;
  if (record.file_name !== fileName || record.size_bytes < 1 || record.size_bytes > RMA_VIDEO_MAX_BYTES) {
    storageFailure();
  }
  const store = await videoBucket();
  let bytes: Buffer | undefined;
  if (store) {
    try {
      const { data, error } = await store.download(fileName);
      if (error || !data || data.size !== record.size_bytes) storageFailure();
      bytes = Buffer.from(await data.arrayBuffer());
    } catch {
      storageFailure();
    }
  } else {
    bytes = demoVideoBytes().get(fileName);
  }
  if (
    !bytes ||
    bytes.length !== record.size_bytes ||
    createHash("sha256").update(bytes).digest("hex") !== record.sha256
  ) {
    storageFailure();
  }
  return {
    bytes,
    etag: `"${record.sha256}"`,
    contentType: ext === "webm" ? "video/webm" : "video/mp4",
  };
}
