import "server-only";
import { BaseRepository } from "./base.repository";
import { DynamicBannerSlide } from "../types";
import { CANONICAL_PROMO_BANNERS, compareBannerOrder } from "../../data/promotionalBannersData";

export class BannersRepository extends BaseRepository<DynamicBannerSlide> {
  constructor() {
    super("promotional_banners", CANONICAL_PROMO_BANNERS);
  }

  async getActiveBanners(): Promise<DynamicBannerSlide[]> {
    return this.getOrderedBanners(false);
  }

  async getOrderedBanners(includeHidden: boolean): Promise<DynamicBannerSlide[]> {
    const banners = await this.findMany(includeHidden ? undefined : { is_active: true });
    return banners.sort(compareBannerOrder);
  }
}

export const bannersRepository = new BannersRepository();
