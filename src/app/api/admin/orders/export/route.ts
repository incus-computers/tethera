import { NextRequest, NextResponse } from "next/server";
import { AdminInputError } from "@/lib/admin/input";
import { badRequestProblem, databaseFailureResponse, internalServerErrorProblem } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { orderExportDates } from "@/lib/orders/exportDates";
import { orderHistoryCsvHeader, orderHistoryCsvRows, readOrderExportBatches } from "@/lib/orders/historyExport";

export const dynamic = "force-dynamic";

async function exportOrders(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  try {
    const query = req.nextUrl.searchParams;
    const scope = query.get("scope") ?? "all";
    if (scope !== "all" && scope !== "completed") throw new AdminInputError("scope", "Choose all orders or completed orders.");
    const now = new Date();
    const range = orderExportDates(query.get("period") ?? "today", query.get("from"), query.get("to"), now);
    const endBefore = range.endBefore < now.toISOString() ? range.endBefore : now.toISOString();
    const batches = readOrderExportBatches(range.startAt, endBefore, scope === "completed");
    const first = await batches.next();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("\ufeff" + orderHistoryCsvHeader + (first.done ? "" : orderHistoryCsvRows(first.value))));
        if (first.done) controller.close();
      },
      async pull(controller) {
        try {
          const batch = await batches.next();
          if (batch.done) controller.close();
          else controller.enqueue(encoder.encode(orderHistoryCsvRows(batch.value)));
        } catch (error) {
          safeFailure();
          controller.error(error);
        }
      },
      async cancel() { await batches.return(undefined); },
    });
    const filename = `incus-${scope === "completed" ? "completed-" : ""}orders-${range.from}-to-${range.to}.csv`;
    return new NextResponse(stream, { headers: {
      "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store",
    } });
  } catch (error) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance });
    const failure = databaseFailureResponse(error);
    if (failure) return failure;
    safeFailure();
    return internalServerErrorProblem("Could not export order history. Please try again.", { instance });
  }
}

export const GET = withApiProtection(withAccess(exportOrders));
