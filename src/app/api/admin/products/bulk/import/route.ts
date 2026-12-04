import { createHash } from "node:crypto";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";
import { databaseFailureResponse } from "@/lib/api/problemDetails";
import { withAccess } from "@/lib/auth/routeGuard";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { parseProductCsv, validateBulkCsvRows } from "@/lib/csv/productCsv";
import { StockAdjustmentError, stockAdjustmentFailure, stockRequestKey } from "@/lib/inventory/adjustments";
import { IMPORT_HISTORY_PAGE_SIZE, importStaffCatalog, listCatalogImports, undoCatalogImport } from "@/lib/admin/catalogImport";
import { AdminInputError } from "@/lib/admin/input";
import { db } from "@/lib/db";
import {
  badRequestProblem,
  unauthorizedProblem,
  forbiddenProblem,
  unprocessableEntityProblem,
  internalServerErrorProblem,
} from "@/lib/api/problemDetails";
import { safeRevalidate } from "@/lib/cache/revalidate";

export const dynamic = "force-dynamic";

function importFileName(req: NextRequest) {
  const header = req.headers.get("x-import-filename");
  if (!header) return undefined;
  try { return decodeURIComponent(header).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 160) || undefined; }
  catch { return undefined; }
}

async function handlePOST(req: NextRequest) {
  try {
    const perm = await requireAdminPermission(req, "products:write");
    if (!perm.authorized) {
      return perm.status === 401
        ? unauthorizedProblem(perm.error || "Administrative authentication required.", {
            instance: req.nextUrl.pathname,
          })
        : forbiddenProblem(perm.error || "Access denied.", {
            instance: req.nextUrl.pathname,
          });
    }

    let csvContent = "";
    const contentType = req.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      if (file && typeof file === "object" && "text" in file) {
        csvContent = await (file as any).text();
      }
    } else {
      const rawText = await req.text();
      if (rawText.trim().startsWith("{")) {
        try {
          const parsed = JSON.parse(rawText);
          csvContent = parsed.csvContent || "";
        } catch {
          csvContent = rawText;
        }
      } else {
        csvContent = rawText;
      }
    }

    if (typeof csvContent !== "string" || !csvContent.trim()) {
      return badRequestProblem("Empty CSV content provided.", {
        instance: req.nextUrl.pathname,
      });
    }

    // 1. Parse CSV rows
    const { rows } = parseProductCsv(csvContent);
    if (rows.length === 0) {
      return NextResponse.json(
        { success: false, error: "No product data rows found in CSV." },
        { status: 400 }
      );
    }

    const validation = validateBulkCsvRows(rows, new Set(), await db.categories.findMany());

    if (!validation.isValid || validation.errors.length > 0) {
      const msg = `Validation failed with ${validation.errors.length} error(s). Entire upload halted to protect database integrity.`;
      return unprocessableEntityProblem(msg, {
        instance: req.nextUrl.pathname,
        invalid_params: validation.errors.map((e) => ({
          name: `row_${e.rowNumber}_${e.field}`,
          reason: e.message,
        })),
        extensions: {
          message: msg,
          errors: validation.errors,
        },
      });
    }

    const batchKey = stockRequestKey(req);
    if (!batchKey && validation.preview.some(item => item.stockDelta != null)) {
      return badRequestProblem("Supply an Idempotency-Key when importing stock deltas.", { instance: req.nextUrl.pathname });
    }
    if (validation.preview.some(item => item.parentSku)) {
      return badRequestProblem("Adjust variant stock from the product's Inventory section.", { instance: req.nextUrl.pathname });
    }

    const fingerprint = createHash("sha256").update(csvContent).digest("hex");
    const result = await importStaffCatalog(validation.preview, batchKey, fingerprint, perm.user!, req, importFileName(req));

    safeRevalidate("product");
    safeRevalidate("inventory");
    const { created, updated } = result.summary;
    return NextResponse.json({
      success: true,
      message: `Bulk CSV import completed successfully. ${created} created, ${updated} updated.`,
      importId: result.id,
      summary: result.summary,
      rows: result.rows,
    });
  } catch (error: any) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance: req.nextUrl.pathname });
    if (error instanceof StockAdjustmentError && error.status === 403) {
      return forbiddenProblem(error.message, { instance: req.nextUrl.pathname });
    }
    const adjustmentFailure = stockAdjustmentFailure(error, req);
    if (adjustmentFailure) return adjustmentFailure;
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return internalServerErrorProblem("Failed to process bulk CSV import.", {
      instance: req.nextUrl.pathname,
    });
  }
}

async function handleGET(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  try {
    const page = Number(req.nextUrl.searchParams.get("page") ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) return badRequestProblem("Choose a valid history page.", { instance });
    const rows = await listCatalogImports((page - 1) * IMPORT_HISTORY_PAGE_SIZE);
    return NextResponse.json({ success: true, imports: rows.slice(0, IMPORT_HISTORY_PAGE_SIZE), hasMore: rows.length > IMPORT_HISTORY_PAGE_SIZE });
  } catch (error) {
    const failure = databaseFailureResponse(error);
    if (failure) return failure;
    safeFailure();
    return internalServerErrorProblem("Could not load import history.", { instance });
  }
}

async function handleDELETE(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  try {
    const permission = await requireAdminPermission(req, "inventory:adjust");
    if (!permission.user) return permission.status === 403 ? forbiddenProblem("Inventory adjustment permission required.", { instance })
      : unauthorizedProblem("Sign in to undo an import.", { instance });
    const id = req.nextUrl.searchParams.get("id") ?? "";
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return badRequestProblem("Choose a valid import.", { instance });
    const rolledBackAt = await undoCatalogImport(id, permission.user, req);
    safeRevalidate("product");
    safeRevalidate("inventory");
    return NextResponse.json({ success: true, rolledBackAt });
  } catch (error) {
    const failure = stockAdjustmentFailure(error, req) ?? databaseFailureResponse(error);
    if (failure) return failure;
    safeFailure();
    return internalServerErrorProblem("Could not undo this import.", { instance });
  }
}

export const GET = withApiProtection(withAccess(handleGET));
export const POST = withApiProtection(withAccess(handlePOST));
export const DELETE = withApiProtection(withAccess(handleDELETE));
