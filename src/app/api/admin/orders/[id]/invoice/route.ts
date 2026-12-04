import { NextRequest, NextResponse } from "next/server";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { CheckoutError } from "@/lib/checkout/errors";
import { orderInvoiceDocument } from "@/lib/checkout/invoice";
import { renderPrintInvoice } from "@/lib/checkout/printInvoice";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { getStorefrontProfile } from "@/lib/storefront/profile";

export const dynamic = "force-dynamic";

export const GET = withApiProtection(withAccess(async (request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  try {
    const { id } = await context.params;
    const invoice = await orderInvoiceDocument(id, { includePrintDetails: true });
    return new NextResponse(renderPrintInvoice(invoice, getStorefrontProfile(), request.headers.get("x-nonce") ?? undefined), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  } catch (error) {
    if (error instanceof CheckoutError) return NextResponse.json({ error: error.message }, { status: error.status });
    const failure = databaseFailureResponse(error);
    if (failure) return failure;
    safeFailure();
    return NextResponse.json({ error: "Could not load the invoice. Please retry." }, { status: 500 });
  }
}));
