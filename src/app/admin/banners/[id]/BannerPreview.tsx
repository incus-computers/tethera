import { ArrowRight, ShieldCheck } from "lucide-react";
import type { PromoSlide } from "@/lib/data/promotionalBannersData";
import { bannerCropStyle } from "@/lib/media/bannerCrop";
import styles from "./BannerPreview.module.css";

export function BannerPreview({ slide }: { slide: PromoSlide }) {
  const image = slide.type === "image" && slide.imageUrl;
  const imageOnly = Boolean(image && slide.hideOverlay);

  return (
    <div className={styles.frame}>
      <div className={styles.slide} data-with-image={Boolean(image)} data-image-only={imageOnly}>
        {image && <img className={styles.artwork} src={image} alt={imageOnly ? slide.title : ""} style={bannerCropStyle(slide.imageCrop)} />}
        {!imageOnly && (
          <div className={styles.copy}>
            {slide.badge && <p className={styles.label}>{slide.badge}</p>}
            <p className={styles.title}>{slide.title || "Banner headline"}</p>
            {slide.highlight && <p className={styles.highlight}>{slide.highlight}</p>}
            {slide.description && <p className={styles.description}>{slide.description}</p>}
            {slide.perk && <p className={styles.perk}><ShieldCheck size={16} />{slide.perk}</p>}
            <div className={styles.links}>
              <span className={styles.cta}>{slide.ctaText || "Explore now"} <ArrowRight size={16} /></span>
              {!image && slide.secondaryCtaLink && slide.secondaryCtaText && <span>{slide.secondaryCtaText}</span>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
