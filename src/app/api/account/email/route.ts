import { NextRequest, NextResponse } from "next/server";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { authResponse, checkOrigin, issueSession } from "@/lib/auth/session";
import { sendNotificationEmailCode, verifyNotificationEmailCode } from "@/lib/auth/customer";
import { AuthError } from "@/lib/auth/errors";

export const POST = withApiProtection(async (req: NextRequest) => {
  try {
    checkOrigin(req, "storefront");
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      throw new AuthError("Invalid JSON body.", 400);
    }

    if (body?.action === "send") {
      const result = await sendNotificationEmailCode(req, body.email);
      return NextResponse.json({ success: true, ...result }, { headers: { "Cache-Control": "no-store" } });
    }

    if (body?.action === "verify") {
      const { user, refreshedSession } = await verifyNotificationEmailCode(req, body.email, body.code);
      const response = NextResponse.json({ success: true, user }, { headers: { "Cache-Control": "no-store" } });
      if (refreshedSession) {
        await issueSession(
          response,
          "customer",
          user.id,
          user.email,
          refreshedSession.access_token,
          refreshedSession.expires_at,
          false,
        );
      }
      return response;
    }

    throw new AuthError("Unsupported email verification action.", 400);
  } catch (error) {
    return authResponse(error);
  }
});
