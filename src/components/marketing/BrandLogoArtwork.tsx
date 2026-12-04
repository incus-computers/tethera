import type { ReactNode } from "react";
import type { BrandLogo } from "@/lib/data/brandLogos";

const builtInArtwork: Record<string, ReactNode> = {
  "nvidia": (
    <svg className="h-6 w-auto" viewBox="0 0 120 28" fill="currentColor">
      <path d="M12.5 4.2C7 4.2 2.5 8.7 2.5 14.2c0 5.5 4.5 10 10 10 4.2 0 7.8-2.6 9.3-6.4h-3.4c-1.2 2.1-3.4 3.6-5.9 3.6-3.9 0-7-3.1-7-7s3.1-7 7-7c2.5 0 4.7 1.4 5.9 3.6h3.4C20.3 6.8 16.7 4.2 12.5 4.2z" />
      <text x="32" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="15" letterSpacing="0.5">
        NVIDIA
      </text>
    </svg>
  ),
  "amd": (
    <svg className="h-6 w-auto" viewBox="0 0 100 28" fill="currentColor">
      <polygon points="4,4 18,4 18,18 25,18 25,25 4,25" />
      <polygon points="20,11 27,4 27,11" />
      <text x="35" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="16" letterSpacing="1">
        AMD
      </text>
    </svg>
  ),
  "intel": (
    <svg className="h-6 w-auto" viewBox="0 0 100 28" fill="currentColor">
      <text x="5" y="19" fontFamily="system-ui, sans-serif" fontWeight="800" fontSize="17" letterSpacing="1">
        intel
      </text>
      <circle cx="58" cy="7" r="2.5" fill="currentColor" />
    </svg>
  ),
  "asus-rog": (
    <svg className="h-6 w-auto" viewBox="0 0 130 28" fill="currentColor">
      <path d="M4 14 L12 6 L20 14 L16 14 L12 10 L8 14 Z" />
      <text x="26" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="14" letterSpacing="0.8">
        REPUBLIC OF GAMERS
      </text>
    </svg>
  ),
  "corsair": (
    <svg className="h-6 w-auto" viewBox="0 0 120 28" fill="currentColor">
      <path d="M5 22 C9 14 16 8 22 5 C19 12 14 18 5 22 Z" />
      <text x="28" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="14" letterSpacing="1.2">
        CORSAIR
      </text>
    </svg>
  ),
  "lian-li": (
    <svg className="h-6 w-auto" viewBox="0 0 110 28" fill="currentColor">
      <rect x="4" y="6" width="14" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <text x="24" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="14" letterSpacing="1">
        LIAN LI
      </text>
    </svg>
  ),
  "msi": (
    <svg className="h-6 w-auto" viewBox="0 0 95 28" fill="currentColor">
      <path d="M4 18 L10 6 L16 18 L22 6 L28 18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <text x="36" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="15" letterSpacing="1.5">
        MSI
      </text>
    </svg>
  ),
  "fractal": (
    <svg className="h-6 w-auto" viewBox="0 0 130 28" fill="currentColor">
      <path d="M6 6 H20 V10 H10 V14 H18 V18 H10 V22 H6 Z" />
      <text x="26" y="19" fontFamily="system-ui, sans-serif" fontWeight="800" fontSize="13" letterSpacing="1">
        FRACTAL
      </text>
    </svg>
  ),
  "seasonic": (
    <svg className="h-6 w-auto" viewBox="0 0 120 28" fill="currentColor">
      <circle cx="12" cy="14" r="7" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <text x="25" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="14" letterSpacing="0.8">
        SEASONIC
      </text>
    </svg>
  ),
  "samsung": (
    <svg className="h-6 w-auto" viewBox="0 0 120 28" fill="currentColor">
      <text x="5" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="15" letterSpacing="2">
        SAMSUNG
      </text>
    </svg>
  ),
  "nzxt": (
    <svg className="h-6 w-auto" viewBox="0 0 90 28" fill="currentColor">
      <text x="4" y="19" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="16" letterSpacing="2.5">
        NZXT
      </text>
    </svg>
  ),
};

export function BrandLogoArtwork({ logo }: { logo: BrandLogo }) {
  return logo.imageUrl ? (
    <img src={logo.imageUrl} alt="" className="h-9 w-28 object-contain sm:h-10 sm:w-32" />
  ) : builtInArtwork[logo.id];
}
