import { NextRequest, NextResponse } from "next/server";
import { AdminInputError, inputObject, text } from "@/lib/admin/input";
import { badRequestProblem, conflictProblem, databaseFailureResponse, forbiddenProblem, internalServerErrorProblem, notFoundProblem, unauthorizedProblem } from "@/lib/api/problemDetails";
import { auditIdentity, staffAuditActor, type StaffAuditActor } from "@/lib/admin/audit";
import { requireAdminPermission } from "@/lib/auth/rbac";
import { withAccess } from "@/lib/auth/routeGuard";
import { safeRevalidate } from "@/lib/cache/revalidate";
import { HARDWARE_CATEGORIES } from "@/lib/data/adminHardwareCategories";
import { categorySlugFromName, CUSTOM_CATEGORY_SORT_ORDER, isCustomProductCategory } from "@/lib/data/productCategories";
import { normalizeCategory } from "@/lib/csv/productCsv";
import { DatabaseError, db, getServerSupabase } from "@/lib/db";
import { demoTransaction } from "@/lib/inventory/demoTransaction";
import { withApiProtection } from "@/lib/operations/apiProtection";
import { safeFailure } from "@/lib/operations/telemetry";

async function createCategory(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  const duplicate = () => conflictProblem("A category with this name already exists. Choose it from the category list.", { instance });
  try {
    const body = inputObject(await req.json().catch(() => null), "Category");
    const name = text(body.name, "Category name", 80).replace(/\s+/g, " ");
    const slug = categorySlugFromName(name);
    if (!slug || slug.length > 80) return badRequestProblem("Use a category name with letters or numbers.", { instance });
    if (["all", "all-products", "components", "constructor", "prototype"].includes(slug)
      || HARDWARE_CATEGORIES.some(category => category.slug === slug)
      || normalizeCategory(slug.replace(/-/g, " "))
      || await db.categories.findBySlug(slug)) {
      return duplicate();
    }

    const access = await requireAdminPermission(req, "products:write");
    if (!access.user) return access.status === 403 ? forbiddenProblem("Catalog write permission required.", { instance })
      : unauthorizedProblem("Sign in to create a category.", { instance });
    const category = await db.categories.create({ id: `cat-${slug}`, name, slug, sort_order: CUSTOM_CATEGORY_SORT_ORDER, pc_builder_slot: null });
    const actor = staffAuditActor(req, access.user);
    await db.auditLogs.log({
      ...auditIdentity(actor, actor.role),
      action: "CATEGORY_CREATED",
      entity_type: "category",
      entity_id: category.id,
      after_state: { name: category.name, slug: category.slug },
    });
    safeRevalidate("category", { categorySlug: slug });
    return NextResponse.json({ success: true, category }, { status: 201 });
  } catch (error) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance });
    if (error instanceof DatabaseError && error.code === "23505") return duplicate();
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return internalServerErrorProblem("Could not create this category. Please try again.", { instance });
  }
}

async function deleteDemoCategory(slug: string, actor: StaffAuditActor) {
  return demoTransaction(async () => {
    const category = await db.categories.findBySlug(slug);
    if (!category) return "missing";
    if (!isCustomProductCategory(category)) return "protected";
    if (await db.products.count({ category_id: category.id }) || await db.products.count({ category_slug: slug }) ||
        await db.categories.count({ parent_id: category.id })) return "in_use";
    await db.categories.delete(category.id);
    await db.auditLogs.log({ ...auditIdentity(actor, actor.role), action: "CATEGORY_DELETED", entity_type: "category", entity_id: category.id,
      before_state: { name: category.name, slug } });
    return "deleted";
  });
}

async function deleteCategory(req: NextRequest) {
  const instance = req.nextUrl.pathname;
  try {
    const access = await requireAdminPermission(req, "products:delete");
    if (!access.user) return access.status === 403 ? forbiddenProblem("Catalog deletion permission required.", { instance })
      : unauthorizedProblem("Sign in to delete a category.", { instance });
    const slug = text(req.nextUrl.searchParams.get("slug"), "Category slug", 80);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return badRequestProblem("Choose a valid category.", { instance });
    const actor = staffAuditActor(req, access.user);
    const client = getServerSupabase();
    const result = client ? await client.rpc("delete_staff_product_category", { p_slug: slug, p_actor: actor })
      : { data: await deleteDemoCategory(slug, actor), error: null };
    if (result.error) throw new DatabaseError("deleteCategory", "categories", result.error.code);

    if (result.data === "missing") return notFoundProblem("This category no longer exists.", { instance });
    if (result.data === "protected") return forbiddenProblem("Built-in categories cannot be deleted.", { instance });
    if (result.data === "in_use") return conflictProblem("Move the products or subcategories out of this category before deleting it.", { instance });
    if (result.data !== "deleted") throw new DatabaseError("deleteCategory", "categories");

    safeRevalidate("category", { categorySlug: slug });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof AdminInputError) return badRequestProblem(error.message, { instance });
    const databaseFailure = databaseFailureResponse(error);
    if (databaseFailure) return databaseFailure;
    safeFailure();
    return internalServerErrorProblem("Could not delete this category. Please try again.", { instance });
  }
}

export const POST = withApiProtection(withAccess(createCategory));
export const DELETE = withApiProtection(withAccess(deleteCategory));
