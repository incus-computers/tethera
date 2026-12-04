import { NextResponse } from "next/server";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { databaseFailureResponse, internalServerErrorProblem } from "@/lib/api/problemDetails";
import { bannersRepository } from "@/lib/db/repositories/banners.repository";
import { mapBannerToPromoSlide } from "@/lib/data/promotionalBannersData";

export const dynamic = "force-dynamic";

async function getPublishedBanners() {
  try {
    const banners = await bannersRepository.getActiveBanners();
    return NextResponse.json({ success: true, slides: banners.map(mapBannerToPromoSlide) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return databaseFailureResponse(error) || internalServerErrorProblem("Could not load homepage banners.");
  }
}

export const GET = withApiProtection(getPublishedBanners);
