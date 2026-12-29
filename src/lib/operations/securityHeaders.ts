export function contentSecurityPolicy(nonce: string, development: boolean) {
  return ["default-src 'self'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""} https://maps.googleapis.com https://maps.gstatic.com`,
    "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com", "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://images.unsplash.com https://plus.unsplash.com https://*.google.com https://*.googleapis.com https://*.gstatic.com https://*.tile.openstreetmap.org https://unpkg.com",
    `connect-src 'self'${development ? " ws: wss:" : ""} https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.tile.openstreetmap.org`,
    "frame-src https://app.sandbox.midtrans.com https://app.midtrans.com", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join("; ");
}

export function applySecurityHeaders(
  headers: Headers,
  csp: string,
  protocol: string,
  forwardedProto?: string | null,
  options?: { allowCamera?: boolean }
) {
  headers.set("Content-Security-Policy", csp);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  const cameraPolicy = options?.allowCamera ? "camera=(self)" : "camera=()";
  headers.set("Permissions-Policy", `${cameraPolicy}, microphone=(), geolocation=(self)`);
  const isHttps =
    protocol === "https:" ||
    forwardedProto === "https" ||
    (process.env.APP_ORIGIN || process.env.APP_URL || "").startsWith("https://");
  if (process.env.NODE_ENV === "production" && isHttps) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}
