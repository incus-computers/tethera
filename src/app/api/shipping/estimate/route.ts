import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { ShippingError } from "@/lib/shipping/gateway";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { NextRequest, NextResponse } from "next/server";
import { getAggregatedShippingRates } from "@/lib/shipping/registry";
import { FLAGSHIP_ORIGIN, resolveDistanceKm } from "@/lib/shipping/distance";
import { ShippingEstimateRequest, ShippingEstimateResponse, DeliveryLocation, ShippableItem } from "@/lib/shipping/types";

 async function protectedPOST(req: NextRequest) {
  try {
    const body = await req.json();

    const destination: DeliveryLocation = body.destination || {
      address: body.address || "",
      areaId: body.areaId,
      subdistrict: body.subdistrict,
      district: body.district,
      city: body.city,
      postalCode: body.postalCode,
      latitude: body.latitude,
      longitude: body.longitude,
    };

    if (!destination.address && (!destination.latitude || !destination.longitude)) {
      return NextResponse.json(
        { success: false, message: "A valid destination address or coordinates are required." },
        { status: 400 }
      );
    }

    const items: ShippableItem[] = body.items || [
      {
        id: "default-item",
        name: "PC Component",
        weightGrams: body.totalWeightGrams || 1500,
        price: body.totalPrice || 100,
        dimensionsCm: { length: 30, width: 25, height: 15 },
      },
    ];

    const totalWeightGrams =
      body.totalWeightGrams ||
      items.reduce((sum, item) => sum + (item.weightGrams || 1000) * (item.quantity || 1), 0);

    const distanceKm = resolveDistanceKm(destination);

    const estimateRequest: ShippingEstimateRequest = {
      origin: FLAGSHIP_ORIGIN,
      destination: {
        ...destination,
        distanceKm,
      },
      items: items.map((item) => ({ ...item, weightGrams: typeof item.weightGrams === "number" && item.weightGrams > 0 ? item.weightGrams : 1500, dimensionsCm: item.dimensionsCm && item.dimensionsCm.length > 0 && item.dimensionsCm.width > 0 && item.dimensionsCm.height > 0 ? item.dimensionsCm : { length: 30, width: 25, height: 15 } })),
      totalWeightGrams,
    };

    const rates = await getAggregatedShippingRates(estimateRequest, body.filterCourierId);

    const availableRates = rates.filter((r) => r.isAvailable);
    const cheapestRate = availableRates.length > 0 ? availableRates[0] : undefined;
    const fastestRate = availableRates.find((r) => r.serviceCode.includes("instant")) || availableRates[0];

    const responsePayload: ShippingEstimateResponse = {
      success: true,
      origin: FLAGSHIP_ORIGIN,
      destination: {
        ...destination,
        distanceKm,
      },
      distanceKm,
      rates,
      cheapestRate,
      fastestRate,
      timestamp: new Date().toISOString(),
    };

    return NextResponse.json(responsePayload);
  } catch (error: any) {
    if(error instanceof ShippingError)return NextResponse.json({success:false,message:error.message},{status:error.status});
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return NextResponse.json(
      { success: false, message: "Failed to calculate courier rates." },
      { status: 500 }
    );
  }
}
export const POST = withApiProtection(protectedPOST);
