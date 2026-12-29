import { NextRequest, NextResponse } from "next/server";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { checkOrigin, authResponse } from "@/lib/auth/session";
import { assertOrderOwner } from "@/lib/auth/routeGuard";
import { AuthError } from "@/lib/auth/errors";
import { db } from "@/lib/db";
import { MediaError, normalizeImage, withImageSlot } from "@/lib/media/images";
import { saveImage } from "@/lib/media/storage";
import {
  assertImageSizeLimit,
  detectVideoFormat,
  isImageSignature,
  readRmaEvidenceFile,
  saveVideo,
  validateVideoFile,
} from "@/lib/media/videos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = withApiProtection(async (req: NextRequest) => {
  try {
    checkOrigin(req, "storefront");
    const orderNumber = (req.nextUrl.searchParams.get("orderNumber") || "").trim().toUpperCase();
    if (!orderNumber) {
      return NextResponse.json(
        { success: false, error: "Order number is required before uploading evidence." },
        { status: 400 }
      );
    }
    const order = await db.orders.findByOrderNumber(orderNumber);
    await assertOrderOwner(req, order);
    if (!order?.paid_at) {
      return NextResponse.json(
        { success: false, error: "Evidence uploads require a paid order." },
        { status: 409 }
      );
    }
    const actor = order.customer_id || `guest:${order.id}`;
    return await withImageSlot(async () => {
      const file = await readRmaEvidenceFile(req);
      const header = Buffer.from(await file.slice(0, 16).arrayBuffer());
      if (detectVideoFormat(header)) {
        const video = await validateVideoFile(file);
        const saved = await saveVideo(video, actor);
        return NextResponse.json({ success: true, ...saved, message: "Evidence video uploaded." });
      }
      if (isImageSignature(header)) {
        assertImageSizeLimit(file);
        const image = await normalizeImage(file);
        const saved = await saveImage(image, actor);
        return NextResponse.json({ success: true, ...saved, kind: "image", message: "Evidence photo uploaded." });
      }
      throw new MediaError("Unsupported file format. Upload a JPEG, PNG, WebP photo or MP4, WebM, MOV video.", 415);
    });
  } catch (error) {
    if (error instanceof AuthError) return authResponse(error);
    const status = error instanceof MediaError ? error.status : 503;
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof MediaError
            ? error.message
            : "Evidence upload is temporarily unavailable. Please retry.",
      },
      { status, headers: status === 503 ? { "Retry-After": "5" } : {} }
    );
  }
}, { streamBody: true });
