import { MEDIA_FILE_PATTERN } from "@/lib/media/policy";

export interface BrandLogo {
  id: string;
  name: string;
  href?: string;
  imageUrl?: string;
}

export const DEFAULT_BRAND_LOGOS: readonly BrandLogo[] = [
  { id: "nvidia", name: "NVIDIA GeForce", href: "/components/gpu" },
  { id: "amd", name: "AMD", href: "/components/cpu" },
  { id: "intel", name: "Intel", href: "/components/cpu" },
  { id: "asus-rog", name: "ASUS ROG", href: "/components/motherboards" },
  { id: "corsair", name: "Corsair", href: "/components/ram" },
  { id: "lian-li", name: "Lian Li", href: "/components/cases" },
  { id: "msi", name: "MSI Gaming", href: "/components/motherboards" },
  { id: "fractal", name: "Fractal Design", href: "/components/cases" },
  { id: "seasonic", name: "Seasonic", href: "/components/power-supplies" },
  { id: "samsung", name: "Samsung", href: "/components/storage" },
  { id: "nzxt", name: "NZXT", href: "/components/cooling" },
];

const builtInIds = new Set(DEFAULT_BRAND_LOGOS.map(logo => logo.id));

export function isBrandLogoLink(value: string) {
  if (/[\u0000-\u0020\\]/.test(value)) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function readBrandLogos(input: unknown): BrandLogo[] | null {
  if (!Array.isArray(input)) return null;
  const logos: BrandLogo[] = [];
  const ids = new Set<string>();

  for (const entry of input) {
    if (!entry || typeof entry !== "object") return null;
    const { id, name, href, imageUrl } = entry;
    if (typeof id !== "string" || !/^[a-z0-9-]{1,100}$/.test(id) || ids.has(id)) return null;
    if (typeof name !== "string" || !name.trim() || name.length > 100) return null;
    if (href !== undefined && (typeof href !== "string" || href.length > 2048 || !isBrandLogoLink(href))) return null;
    if (imageUrl === undefined) {
      if (!builtInIds.has(id)) return null;
    } else if (typeof imageUrl !== "string" || !imageUrl.startsWith("/api/uploads/") ||
      !MEDIA_FILE_PATTERN.test(imageUrl.slice("/api/uploads/".length))) {
      return null;
    }

    logos.push({ id, name: name.trim(), ...(href && { href }), ...(imageUrl && { imageUrl }) });
    ids.add(id);
  }

  return logos;
}
