import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { POST } from "@/app/api/admin/products/bulk/actions/route";
import { POST as create } from "@/app/api/admin/products/route";
import { db } from "@/lib/db";
import { fixtureCookie, staffRequest } from "./support/session";
import { bootstrapPostgres } from "./support/postgres";

const request = (body: object, role = "CATALOG_MANAGER") =>
  staffRequest("http://localhost/api/admin/products/bulk/actions", {
    method: "POST",
    headers: {
      cookie: fixtureCookie(role),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

async function product() {
  const sku = randomUUID();
  const response = await create(
    staffRequest("http://localhost/api/admin/products", {
      method: "POST",
      headers: { cookie: fixtureCookie(), "Content-Type": "application/json" },
      body: JSON.stringify({
        name: sku,
        sku,
        brand: "Fixture",
        retail_price: 1000,
        initial_stock: 0,
      }),
    }),
  );
  expect(response.status).toBe(200);
  return (await response.json()).product;
}

describe("bulk product API", () => {
  it("discounts from regular prices and deactivates and deletes selected products", async () => {
    const first = await product(),
      second = await product();
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await POST(
        request({
          ids: [first.id, second.id],
          action: "discount",
          percentage: 12.5,
        }),
      );
      expect(response.status).toBe(200);
      expect((await db.products.findById(first.id))?.sale_price).toBe(875);
    }
    expect(
      (
        await POST(
          request({ ids: [first.id, second.id], action: "deactivate" }),
        )
      ).status,
    ).toBe(200);
    expect((await db.products.findById(first.id))?.is_active).toBe(false);
    expect(
      (await POST(request({ ids: [first.id, second.id], action: "delete" })))
        .status,
    ).toBe(200);
    expect(await db.products.findById(first.id)).toBeNull();
    expect(await db.products.findById(second.id)).toBeNull();
  });

  it("rejects unauthorized, invalid, and stale selections without changing products", async () => {
    const first = await product();
    expect(
      (
        await POST(
          request({ ids: [first.id], action: "delete" }, "SUPPORT_AGENT"),
        )
      ).status,
    ).toBe(403);
    for (const body of [
      { ids: [], action: "delete" },
      { ids: [first.id, first.id], action: "delete" },
      { ids: [first.id], action: "discount", percentage: 100 },
      { ids: [first.id], action: "discount", percentage: 1.001 },
    ])
      expect((await POST(request(body))).status).toBe(400);
    expect(
      (
        await POST(
          request({ ids: [first.id, "missing-product"], action: "deactivate" }),
        )
      ).status,
    ).toBe(409);
    expect((await db.products.findById(first.id))?.is_active).toBe(true);
  });

  it("rolls back earlier demo writes when saving fails later in the batch", async () => {
    const products = [await product(), await product()].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    const update = db.products.update.bind(db.products);
    const spy = vi
      .spyOn(db.products, "update")
      .mockImplementation(async (id, patch) => {
        if (id === products[1].id) throw new Error("Injected late failure");
        return update(id, patch);
      });
    try {
      expect(
        (
          await POST(
            request({
              ids: products.map((p) => p.id),
              action: "discount",
              percentage: 20,
            }),
          )
        ).status,
      ).toBe(500);
      expect(
        (await db.products.findById(products[0].id))?.sale_price,
      ).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("atomic database bulk product actions", () => {
  let pg: Awaited<ReturnType<typeof bootstrapPostgres>>;
  const actor = {
    id: "bulk-staff",
    name: "Bulk Staff",
    role: "CATALOG_MANAGER",
  };
  const bulk = async (
    ids: string[],
    action: string,
    percentage: number | null = null,
  ) =>
    pg.query(
      "select public.bulk_staff_products($1::text[], $2, $3::numeric, $4::jsonb) as result",
      [ids, action, percentage, JSON.stringify(actor)],
    );
  beforeAll(async () => {
    pg = await bootstrapPostgres();
  });
  afterAll(async () => {
    await pg?.close();
  });

  it("updates variant discounts and preserves stock, with complete rollback on audit failure", async () => {
    await pg.exec(
      "insert into public.products(id,sku,slug,name,brand,retail_price) values ('bulk-a','BULK-A','bulk-a','First','Fixture',1000), ('bulk-b','BULK-B','bulk-b','Second','Fixture',2000)",
    );
    await pg.query(
      "select public.run_staff_audit_command('write_staff_catalog', $1::jsonb, $2::jsonb)",
      [
        JSON.stringify({
          p_entity: "product",
          p_operation: "update",
          p_id: "bulk-a",
          p_patch: {
            variations: [
              {
                id: "bulk-v",
                sku: "BULK-V",
                name: "Black",
                price: 2500,
                attributes: { Colour: "Black" },
              },
            ],
          },
        }),
        JSON.stringify(actor),
      ],
    );
    await pg.exec(
      "update public.product_variants set stock_quantity=4,reserved_quantity=1 where id='bulk-v'",
    );
    await pg.exec(
      "alter table public.admin_audit_logs add constraint fail_second_bulk_event check (entity_id <> 'bulk-b')",
    );
    try {
      await expect(
        bulk(["bulk-a", "bulk-b"], "discount", 12.5),
      ).rejects.toMatchObject({ code: "23514" });
      expect(
        (
          await pg.query(
            "select sale_price from public.products where id='bulk-a'",
          )
        ).rows[0],
      ).toMatchObject({ sale_price: null });
      expect(
        (
          await pg.query(
            "select sale_price from public.product_variants where id='bulk-v'",
          )
        ).rows[0],
      ).toMatchObject({ sale_price: null });
    } finally {
      await pg.exec(
        "alter table public.admin_audit_logs drop constraint fail_second_bulk_event",
      );
    }
    await bulk(["bulk-a", "bulk-b"], "discount", 12.5);
    await bulk(["bulk-a", "bulk-b"], "discount", 12.5);
    expect(
      (
        await pg.query(
          "select sale_price from public.products where id='bulk-a'",
        )
      ).rows[0],
    ).toMatchObject({ sale_price: "875.00" });
    expect(
      (
        await pg.query(
          "select sale_price, stock_quantity, reserved_quantity from public.product_variants where id='bulk-v'",
        )
      ).rows[0],
    ).toMatchObject({
      sale_price: "2188.00",
      stock_quantity: 4,
      reserved_quantity: 1,
    });
    await bulk(["bulk-a", "bulk-b"], "deactivate");
    expect(
      (
        await pg.query(
          "select is_active from public.products where id='bulk-a'",
        )
      ).rows[0],
    ).toEqual({ is_active: false });
    await bulk(["bulk-b"], "delete");
    expect(
      (await pg.query("select id from public.products where id='bulk-b'")).rows,
    ).toEqual([]);
  });

  it("denies direct customer access to the bulk command", async () => {
    for (const role of ["anon", "authenticated"]) {
      expect(
        (
          await pg.query<{ allowed: boolean }>(
            "select has_function_privilege($1, 'public.bulk_staff_products(text[],text,numeric,jsonb)', 'execute') as allowed",
            [role],
          )
        ).rows[0].allowed,
      ).toBe(false);
    }
  });
});
