// Keep in sync with images.remotePatterns in next.config.mjs and img-src in securityHeaders.ts.
export const ALLOWED_REMOTE_IMAGE_HOSTS: ReadonlySet<string> = new Set([
  "images.unsplash.com",
  "plus.unsplash.com",
]);

export function isAllowedImageUrl(link: unknown): link is string {
  if (typeof link !== "string" || !link || link.length > 2048 || /[\s\\\u0000-\u001f]/.test(link)) {
    return false;
  }
  if (/^\/(?!\/)/.test(link)) return true;
  try {
    const url = new URL(link);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      ALLOWED_REMOTE_IMAGE_HOSTS.has(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function isSafeNavigationLink(link: unknown): link is string {
  if (typeof link !== "string" || !link || link.length > 2048 || /[\s\\\u0000-\u001f]/.test(link)) {
    return false;
  }
  if (/^\/(?!\/)/.test(link)) return true;
  try {
    const url = new URL(link);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
