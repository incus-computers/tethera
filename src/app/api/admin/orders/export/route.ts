import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { auditIdentity, staffAuditActor } from "@/lib/admin/audit";
import { AdminInputError } from "@/lib/admin/input";
import { badRequestProblem, databaseFailureResponse, internalServerErrorProblem } from "@/lib/api/problemDetails";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { withAccess } from "@/lib/auth/routeGuard";
import { db } from "@/lib/db";
import { DatabaseError } from "@/lib/db/errors";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { orderExportDates } from "@/lib/orders/exportDates";
import { orderHistoryCsvHeader, orderHistoryCsvRows, readOrderExportBatches, type OrderExportRow } from "@/lib/orders/historyExport";

export const dynamic = "force-dynamic";

async function exportOrders(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  try {
    const access = await requireAdminPermission(req, "orders:export");
    if (!access.authorized || !access.user) {
      return NextResponse.json({ success: false, error: access.error }, { status: access.status || 403 });
    }
    const actor = staffAuditActor(req, access.user);
    const exportId = randomUUID();
    const query = req.nextUrl.searchParams;
    const scope = query.get("scope") ?? "all";
    if (scope !== "all" && scope !== "completed") throw new AdminInputError("scope", "Choose all orders or completed orders.");
    const now = new Date();
    const period = query.get("period") ?? "today";
    const range = orderExportDates(period, query.get("from"), query.get("to"), now);
    const endBefore = range.endBefore < now.toISOString() ? range.endBefore : now.toISOString();
    const encoder = new TextEncoder();
    let batchNumber = 0;
    const auditedBatch = async (rows: OrderExportRow[]) => {
      const batch = ++batchNumber;
      const bytes = encoder.encode((batch === 1 ? "\ufeff" + orderHistoryCsvHeader : "") + orderHistoryCsvRows(rows));
      const details = {
        period, scope, from: range.from, to: range.to, start_at: range.startAt, end_before: endBefore,
        batch, row_count: rows.length, order_ids: rows.map(order => order.id),
      };
      // Persist the exact rows before handing their CSV bytes to the response stream.
      const event = await db.auditLogs.log({
        ...auditIdentity(actor, actor.role),
        action: batch === 1 ? "ORDER_HISTORY_EXPORT" : "ORDER_HISTORY_EXPORT_BATCH",
        entity_type: "order_history_export", entity_id: exportId, after_state: details,
      });
      if (!isDeepStrictEqual(event.after_state, details)) throw new DatabaseError("auditOrderHistoryExport", "admin_audit_logs");
      return bytes;
    };
    const batches = readOrderExportBatches(range.startAt, endBefore, scope === "completed");
    const first = await batches.next();
    const firstBytes = await auditedBatch(first.done ? [] : first.value);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(firstBytes);
        if (first.done) controller.close();
      },
      async pull(controller) {
        try {
          const batch = await batches.next();
          if (batch.done) controller.close();
          else controller.enqueue(await auditedBatch(batch.value));
        } catch (error) {
          safeFailure();
          controller.error(error);
        }
      },
      async cancel() { await batches.return(undefined); },
    }, { highWaterMark: 0 });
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
