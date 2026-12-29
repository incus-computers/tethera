import { NextRequest, NextResponse } from "next/server";
import { requestBudgetDenial } from "@/lib/operations/abuse";
import { applySecurityHeaders, contentSecurityPolicy } from "@/lib/operations/securityHeaders";

export async function middleware(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID()), csp = contentSecurityPolicy(nonce, process.env.NODE_ENV !== "production");
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce); headers.set("Content-Security-Policy", csp);
  const isHealth = req.nextUrl.pathname === "/api/health";
  const budgeted = !isHealth && (req.nextUrl.pathname.startsWith("/api/") || req.nextUrl.pathname === "/_next/image");
  const denied = budgeted ? await requestBudgetDenial(req) : null;
  const response = denied ?? NextResponse.next({ request: { headers } });
  const allowCamera =
    req.nextUrl.pathname === "/admin" ||
    req.nextUrl.pathname.startsWith("/admin/") ||
    req.nextUrl.pathname === "/returns/request" ||
    req.nextUrl.pathname === "/account";
  applySecurityHeaders(response.headers, csp, req.nextUrl.protocol, req.headers.get("x-forwarded-proto"), {
    allowCamera,
  });
  if (!budgeted && !isHealth) response.headers.set("Cache-Control", "private, no-store");
  return response;
}
// Next.js buffers request bodies for middleware. The upload handler applies its own HTTP protections.
export const config = { matcher: ["/api/((?!admin/upload(?:/|$)).*)", "/_next/image", "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|webp|gif|ico|woff2|svg)$).*)"] };
