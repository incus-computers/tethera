import { withApiProtection } from "@/lib/operations/apiProtection";
import { NextRequest, NextResponse } from "next/server";
import { loadImage } from "@/lib/media/storage";
import { loadVideo } from "@/lib/media/videos";
import { RMA_VIDEO_FILE_PATTERN } from "@/lib/media/policy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function protectedGET(req: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const baseHeaders = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "public, max-age=3600, must-revalidate",
  };
  try {
    const { file } = await params;

    if (RMA_VIDEO_FILE_PATTERN.test(file)) {
      const video = await loadVideo(file);
      if (!video) {
        return new NextResponse("Video not found", {
          status: 404,
          headers: { ...baseHeaders, "Content-Type": "text/plain", "Cache-Control": "no-store" },
        });
      }
      const total = video.bytes.length;
      const videoHeaders = {
        ...baseHeaders,
        "Content-Type": video.contentType,
        "Accept-Ranges": "bytes",
        ETag: video.etag,
        "Content-Disposition": `inline; filename="${file}"`,
      };
      const range = req.headers.get("range");
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
        if (match) {
          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
          if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end < total) {
            const slice = video.bytes.subarray(start, end + 1);
            return new NextResponse(new Uint8Array(slice), {
              status: 206,
              headers: {
                ...videoHeaders,
                "Content-Range": `bytes ${start}-${end}/${total}`,
                "Content-Length": String(slice.length),
              },
            });
          }
          return new NextResponse(null, {
            status: 416,
            headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
          });
        }
      }
      if (req.headers.get("if-none-match") === video.etag) {
        return new NextResponse(null, { status: 304, headers: videoHeaders });
      }
      return new NextResponse(new Uint8Array(video.bytes), {
        headers: { ...videoHeaders, "Content-Length": String(total) },
      });
    }

    const headers = { ...baseHeaders, "Content-Type": "image/webp" };
    const image = await loadImage(file);
    if (!image) {
      return new NextResponse("Image not found", {
        status: 404,
        headers: { ...headers, "Content-Type": "text/plain", "Cache-Control": "no-store" },
      });
    }
    const safeHeaders = { ...headers, ETag: image.etag, "Content-Disposition": `inline; filename="${file}"` };
    if (req.headers.get("if-none-match") === image.etag) {
      return new NextResponse(null, { status: 304, headers: safeHeaders });
    }
    return new NextResponse(new Uint8Array(image.bytes), {
      headers: { ...safeHeaders, "Content-Length": String(image.bytes.length) },
    });
  } catch {
    return new NextResponse("Media storage is temporarily unavailable.", {
      status: 503,
      headers: { ...baseHeaders, "Content-Type": "text/plain", "Cache-Control": "no-store", "Retry-After": "5" },
    });
  }
}

export const GET = withApiProtection(protectedGET);
