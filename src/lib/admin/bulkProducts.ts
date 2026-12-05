import "server-only";
import type { NextRequest } from "next/server";
import type { AdminUser } from "@/lib/auth/adminAuth";
import { DatabaseError, db, getServerSupabase } from "@/lib/db";
import { demoTransaction } from "@/lib/inventory/demoTransaction";
import { StockAdjustmentError } from "@/lib/inventory/adjustments";
import { AdminInputError, inputObject, percentage, text } from "./input";
import { staffAuditActor } from "./audit";
import { writeCatalog } from "./catalogWrites";

export function readBulkProducts(value: unknown) {
  const body = inputObject(value, "Bulk action");
  if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 100)
    throw new AdminInputError("ids", "Select between 1 and 100 products.");
  const ids = body.ids.map((id) => text(id, "Product ID", 160));
  if (new Set(ids).size !== ids.length)
    throw new AdminInputError("ids", "Select each product once.");
  const action = text(body.action, "Action", 20);
  if (action !== "discount" && action !== "deactivate" && action !== "delete")
    throw new AdminInputError("action", "Choose a valid bulk action.");
  const discount =
    action === "discount"
      ? percentage(body.percentage, "Discount percentage")
      : null;
  if (discount !== null && (discount <= 0 || discount >= 100))
    throw new AdminInputError(
      "percentage",
      "Enter a discount greater than 0 and less than 100 percent.",
    );
  return { ids: ids.sort(), action, percentage: discount };
}

export async function bulkProducts(
  input: ReturnType<typeof readBulkProducts>,
  user: AdminUser,
  req: NextRequest,
) {
  const client = getServerSupabase();
  if (client) {
    const { data, error } = await client.rpc("bulk_staff_products", {
      p_ids: input.ids,
      p_action: input.action,
      p_percentage: input.percentage,
      p_actor: staffAuditActor(req, user),
    });
    if (error?.code === "PT404")
      throw new StockAdjustmentError(
        "A selected product no longer exists. Refresh the list and try again.",
        409,
      );
    if (error?.code === "23503")
      throw new StockAdjustmentError(
        "A selected product is used by existing records. Deactivate it from listings instead.",
        409,
      );
    if (error?.code === "PT422") throw new AdminInputError("price", error.message);
    if (error) throw new DatabaseError("bulkProducts", "products", error.code);
    return data as { count: number };
  }
  // Initialize demo tables before taking the rollback snapshot.
  await db.products.findById(input.ids[0]);
  return demoTransaction(async () => {
    const products = await Promise.all(
      input.ids.map((id) => db.products.findById(id)),
    );
    if (products.some((product) => !product))
      throw new StockAdjustmentError(
        "A selected product no longer exists. Refresh the list and try again.",
        409,
      );
    const discountPrice = (price: number) =>
      Math.round(
        (price * (10000 - Math.round(input.percentage! * 100))) / 10000,
      );
    for (const product of products) {
      if (input.action === "delete") {
        await writeCatalog("product", "delete", product!.id, {}, user, req);
      } else if (input.action === "deactivate") {
        await writeCatalog(
          "product",
          "update",
          product!.id,
          { is_active: false },
          user,
          req,
        );
      } else {
        const [available] = await db.products.withVariantAvailability(
          [product!],
          { includeUnlisted: true },
        );
        const variations = available.variations
          ?.filter((variant) => variant.isActive !== false)
          .map((variant) => {
            const price = variant.originalPrice ?? variant.price;
            return {
              ...variant,
              price,
              originalPrice: undefined,
              salePrice: discountPrice(price),
            };
          });
        await writeCatalog(
          "product",
          "update",
          product!.id,
          {
            sale_price: discountPrice(product!.retail_price),
            ...(variations?.length ? { variations } : {}),
          },
          user,
          req,
        );
      }
    }
    return { count: products.length };
  });
}
