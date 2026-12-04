"use client";

import Link from "next/link";
import { DEFAULT_BRAND_LOGOS, type BrandLogo } from "@/lib/data/brandLogos";
import { BrandLogoArtwork } from "./BrandLogoArtwork";

const logoClasses = "flex shrink-0 items-center justify-center text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white transition-colors";

function LogoTrack({ logos, duplicate = false }: { logos: readonly BrandLogo[]; duplicate?: boolean }) {
  return (
    <div className={`flex shrink-0 items-center justify-around gap-8 px-5 sm:gap-12 min-w-[100cqw] ${duplicate ? "motion-reduce:hidden" : "motion-reduce:w-full motion-reduce:flex-wrap"}`}
      aria-hidden={duplicate || undefined}>
      {logos.map(logo => logo.href ? (
        <Link key={logo.id} href={logo.href} aria-label={logo.name} tabIndex={duplicate ? -1 : undefined} className={logoClasses}>
          <BrandLogoArtwork logo={logo} />
        </Link>
      ) : (
        <span key={logo.id} role="img" aria-label={logo.name} className={logoClasses}>
          <BrandLogoArtwork logo={logo} />
        </span>
      ))}
    </div>
  );
}

export function SponsorMarquee({ logos = DEFAULT_BRAND_LOGOS }: { logos?: readonly BrandLogo[] }) {
  if (!logos.length) return null;

  return (
    <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-6 lg:px-8 xl:px-12 2xl:px-16">
      <div className="w-full bg-slate-100/70 dark:bg-zinc-900/80 border border-slate-300 dark:border-white/40 rounded-2xl overflow-hidden transition-colors">
        <div className="px-4 py-2.5 flex items-center border-b border-slate-300/80 dark:border-white/40">
          <span className="w-2 h-2 rounded-full bg-[#37baf2] shrink-0 mr-2" />
          <span className="uppercase tracking-wider text-xs sm:text-sm font-bold text-zinc-900 dark:text-zinc-100">Featured Brand Sponsors</span>
        </div>
        <div className="relative py-3 w-full overflow-hidden [container-type:inline-size]">
          <div className={logos.length > 1
            ? "animate-marquee items-center hover:[animation-play-state:paused] focus-within:[animation-play-state:paused] motion-reduce:animate-none motion-reduce:!w-full"
            : "flex w-full"}>
            <LogoTrack logos={logos} />
            {logos.length > 1 && <LogoTrack logos={logos} duplicate />}
          </div>
        </div>
      </div>
    </div>
  );
}
