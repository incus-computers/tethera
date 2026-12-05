import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { bootstrapPostgres } from "./support/postgres";

describe("Staff audit database writes", () => {
  let pg: Awaited<ReturnType<typeof bootstrapPostgres>>;
  const actor = { id: "fixture-staff", name: "Fixture Staff", role: "CATALOG_MANAGER", requestId: randomUUID(), ip: "192.0.2.7" };
  const storeId = "00000000-0000-0000-0000-000000000001";

  async function command(commandName: string, args: object, acting = actor) {
    const result = await pg.query<{ result: any }>("select public.run_staff_audit_command($1, $2::jsonb, $3::jsonb) as result", [
      commandName, JSON.stringify(args), JSON.stringify(acting),
    ]);
    return result.rows[0].result;
  }

  beforeAll(async () => {
    pg = await bootstrapPostgres();
  });

  it("retains export range and order IDs in the immutable audit log as the service role", async () => {
    const details = {
      period: "custom", from: "2026-12-01", to: "2026-12-02", start_at: "2026-11-30T17:00:00.000Z",
      end_before: "2026-12-02T17:00:00.000Z", scope: "completed", batch: 1, row_count: 2, order_ids: ["order-a", "order-b"],
    };
    await pg.exec("set role service_role");
    try {
      const recorded = await pg.query("insert into public.admin_audit_logs (actor_id, actor_name, role, action, entity_type, entity_id, after_state) values ($1,$2,'SUPER_ADMIN','ORDER_HISTORY_EXPORT','order_history_export',$3,$4::jsonb) returning after_state", [
        actor.id, actor.name, randomUUID(), JSON.stringify({ ...details, customer_email: "private@example.test" }),
      ]);
      expect(recorded.rows).toEqual([{ after_state: details }]);
      const sanitised = await pg.query("select public.staff_audit_state('order_history_export', $1::jsonb) as state", [
        JSON.stringify({ scope: "all", order_ids: ["order-a", { customer_name: "Private" }] }),
      ]);
      expect(sanitised.rows).toEqual([{ state: { scope: "all" } }]);
    } finally {
      await pg.exec("reset role");
    }
  });

  it("enforces positive prices on publication and rolls back rejected product and variant writes", async () => {
    const id = "fixture-price-gate";
    const product = (p_operation: string, p_patch: object) => command("write_staff_catalog", {
      p_entity: "product", p_operation, p_id: id, p_patch,
    });
    const draft = { name: "Unpriced fixture", slug: id, sku: id, brand: "Fixture", retail_price: 0 };
    await expect(product("create", draft)).rejects.toMatchObject({ code: "PT422" });
    await expect(product("create", { ...draft, is_active: false })).resolves.toMatchObject({ is_active: false });
    await expect(product("update", { is_active: true })).rejects.toMatchObject({ code: "PT422" });
    await product("update", { retail_price: 1000, is_active: true });
    await expect(product("update", { sale_price: 0 })).rejects.toMatchObject({ code: "PT422" });

    const variation = { id: id + "-variant", name: "Black", sku: id + "-variant", price: 1000, salePrice: 0, attributes: { Colour: "Black" } };
    await expect(product("update", { name: "Failed edit", variations: [variation] })).rejects.toMatchObject({ code: "PT422" });
    expect((await pg.query("select name from public.products where id = $1", [id])).rows).toEqual([{ name: draft.name }]);
    await product("update", { variations: [{ ...variation, isActive: false }] });
    await expect(product("update", { variations: [{ ...variation, isActive: true }] })).rejects.toMatchObject({ code: "PT422" });
    await product("update", { variations: [{ ...variation, isActive: true, salePrice: 500 }] });
    expect((await pg.query("select is_active, sale_price from public.product_variants where id = $1", [variation.id])).rows)
      .toEqual([{ is_active: true, sale_price: "500.00" }]);
  });

  it("saves banner framing with the original image and rolls back invalid crop updates", async () => {
    const staff = { ...actor, role: "SUPER_ADMIN" };
    const image_crop = { x: 25, y: 70, zoom: 1.5 };
    const update = (p_patch: object) => command("write_staff_catalog", {
      p_entity: "banner", p_operation: "update", p_id: "banner-2", p_patch,
    }, staff);
    const saved = await update({ image_crop });
    expect(saved.image_crop).toEqual(image_crop);
    expect(saved.image_url).toBeTruthy();
    await expect(update({ title: "Must not persist", image_crop: { ...image_crop, zoom: 4 } }))
      .rejects.toMatchObject({ code: "23514" });
    expect((await pg.query("select title, image_crop from public.promotional_banners where id = 'banner-2'")).rows)
      .toEqual([{ title: saved.title, image_crop }]);
    expect((await update({ image_crop: null })).image_crop).toBeNull();
    const audit = await pg.query("select changed_fields from public.admin_audit_logs where action = 'BANNER_IMAGE_CROP_UPDATED'");
    expect(audit.rows).toEqual([{ changed_fields: ["image_crop"] }, { changed_fields: ["image_crop"] }]);
  });

  it("reorders homepage banners as one audited write and rejects a stale order", async () => {
    const { rows } = await pg.query<{ id: string }>(
      'select id from public.promotional_banners order by display_order, id collate "C"',
    );
    const originalIds = rows.map(banner => banner.id);
    const nextIds = [...originalIds.slice(1), originalIds[0]];
    const staff = JSON.stringify({ ...actor, role: "SUPER_ADMIN" });
    const reorder = () => pg.query("select public.reorder_staff_banners($1::text[], $2::text[], $3::jsonb)", [originalIds, nextIds, staff]);
    await pg.exec("set role service_role");
    try {
      await reorder();
      await expect(reorder()).rejects.toMatchObject({ code: "PT409" });
    } finally {
      await pg.exec("reset role");
    }
    const saved = await pg.query<{ id: string; display_order: number }>(
      "select id, display_order from public.promotional_banners order by display_order",
    );
    expect(saved.rows).toEqual(nextIds.map((id, index) => ({ id, display_order: index + 1 })));
    const audit = await pg.query("select entity_id from public.admin_audit_logs where entity_type = 'banner' and action = 'BANNER_UPDATED'");
    expect(audit.rows).toHaveLength(nextIds.length);
  });

  it("rolls back the whole catalog import on late inventory failure and replays a successful batch", async () => {
    await pg.exec(`insert into public.products(id,sku,slug,name,brand,retail_price)
      values ('atomic-existing','ATOMIC-A','atomic-existing','Original first','Fixture',1000),
             ('atomic-last','ATOMIC-Z','atomic-last','Original last','Fixture',1000);
      update public.products set is_active = false, sale_price = 800, cost_price = 600, warranty_months = 12 where id = 'atomic-existing';
      update public.products set warranty_months = 18 where id = 'atomic-last';
      insert into public.store_inventory(product_id,store_id,stock_on_hand)
      values ('atomic-existing','${storeId}',10),('atomic-last','${storeId}',5);`);
    const rows = [
      { sku: "ATOMIC-A", productId: "unused-a", patch: { name: "First update", specs: { fixture: "new" } }, stock: { deltaQuantity: 2 }, stockKey: "atomic-csv-1" },
      { sku: "ATOMIC-M", productId: "atomic-created", slug: "atomic-created", patch: { name: "New row", brand: "Fixture", retail_price: 1200 } },
      { sku: "ATOMIC-Z", productId: "unused-z", patch: { name: "Last update", warranty_months: 0 }, stock: { newStockOnHand: 8, expectedStock: 4 } },
    ];
    const commit = async (input: object[]) => {
      const json = JSON.stringify(input);
      const { rows: result } = await pg.query<{ result: any }>(
        "select public.commit_staff_catalog_import($1,$2,$3,$4::jsonb,$5::jsonb,true) result",
        [randomUUID(), "atomic-import", createHash("sha256").update(json).digest("hex"), json, JSON.stringify(actor)],
      );
      return result[0].result;
    };
    await expect(commit(rows)).rejects.toMatchObject({ code: "PT409" });
    expect((await pg.query("select id,name from public.products where sku like 'ATOMIC-%' order by sku")).rows)
      .toEqual([{ id: "atomic-existing", name: "Original first" }, { id: "atomic-last", name: "Original last" }]);
    expect((await pg.query("select stock_on_hand from public.store_inventory where product_id like 'atomic-%' order by product_id")).rows)
      .toEqual([{ stock_on_hand: 10 }, { stock_on_hand: 5 }]);
    expect((await pg.query("select id from public.inventory_adjustment_ledger where product_id like 'atomic-%'")).rows).toEqual([]);
    expect((await pg.query("select id from public.admin_audit_logs where entity_id like 'atomic-%' or action = 'BULK_CATALOG_IMPORT'")).rows).toEqual([]);
    expect((await pg.query("select id from public.staff_catalog_imports where request_key = 'atomic-import'")).rows).toEqual([]);

    const valid = rows.map(row => row.sku === "ATOMIC-Z" ? { ...row, stock: { newStockOnHand: 8, expectedStock: 5 } } : row);
    await pg.exec("alter table public.admin_audit_logs add constraint fixture_no_bulk_audit check (action <> 'BULK_CATALOG_IMPORT')");
    try {
      await expect(commit(valid)).rejects.toMatchObject({ code: "23514" });
      expect((await pg.query("select id from public.inventory_adjustment_ledger where product_id like 'atomic-%'")).rows).toEqual([]);
      expect((await pg.query("select id from public.products where id = 'atomic-created'")).rows).toEqual([]);
      expect((await pg.query("select id from public.staff_catalog_imports where request_key = 'atomic-import'")).rows).toEqual([]);
    } finally {
      await pg.exec("alter table public.admin_audit_logs drop constraint fixture_no_bulk_audit");
    }
    const receipt = await commit(valid);
    expect(receipt.summary).toEqual({ created: 1, updated: 2, stockAdjusted: 2, total: 3 });
    expect(receipt.rows.map((row: any) => row.sku)).toEqual(["ATOMIC-A", "ATOMIC-M", "ATOMIC-Z"]);
    expect(receipt.rows.map((row: any) => Boolean(row.movementId))).toEqual([true, false, true]);
    expect((await pg.query("select is_active, warranty_months, cost_price from public.products where id = 'atomic-created'")).rows)
      .toEqual([{ is_active: false, warranty_months: 0, cost_price: null }]);
    expect((await pg.query("select id from public.store_inventory where product_id = 'atomic-created'")).rows).toEqual([]);
    expect((await pg.query("select sale_price, cost_price, is_active, warranty_months from public.products where id = 'atomic-existing'")).rows)
      .toEqual([{ sale_price: "800.00", cost_price: "600.00", is_active: false, warranty_months: 12 }]);
    expect((await pg.query("select warranty_months from public.products where id = 'atomic-last'")).rows)
      .toEqual([{ warranty_months: 0 }]);
    expect(await commit(valid)).toEqual(receipt);
    await expect(commit(rows)).rejects.toMatchObject({ code: "PT409" });
    expect((await pg.query("select stock_on_hand from public.store_inventory where product_id = 'atomic-existing'")).rows)
      .toEqual([{ stock_on_hand: 12 }]);
    expect((await pg.query("select id from public.admin_audit_logs where action = 'BULK_CATALOG_IMPORT'")).rows).toHaveLength(1);

    const undo = () => pg.query<{ at: string }>("select public.undo_staff_catalog_import($1,$2::jsonb)::text at", [receipt.id, JSON.stringify(actor)]);
    await pg.exec("update public.products set name = 'Later edit' where id = 'atomic-last'");
    await expect(undo()).rejects.toMatchObject({ code: "PT409", message: "Product ATOMIC-Z has changed since this import." });
    expect((await pg.query("select name from public.products where id = 'atomic-existing'")).rows).toEqual([{ name: "First update" }]);
    expect((await pg.query("select stock_on_hand from public.store_inventory where product_id = 'atomic-existing'")).rows).toEqual([{ stock_on_hand: 12 }]);
    await pg.exec("update public.products set name = 'Last update' where id = 'atomic-last'");
    await pg.exec("update public.store_inventory set stock_on_hand = 9 where product_id = 'atomic-last'");
    await expect(undo()).rejects.toMatchObject({ code: "PT409", message: "Stock for ATOMIC-Z has changed since this import." });
    expect((await pg.query("select stock_on_hand from public.store_inventory where product_id = 'atomic-existing'")).rows).toEqual([{ stock_on_hand: 12 }]);
    await pg.exec("update public.store_inventory set stock_on_hand = 8 where product_id = 'atomic-last'");
    const completion = await undo();
    expect((await undo()).rows).toEqual(completion.rows);
    await expect(commit(valid)).rejects.toMatchObject({ code: "PT409", message: "This import was undone. Start a new import to apply the file again." });
    expect((await pg.query("select name, specs, is_active, coalesce(stock_on_hand, 0) stock_on_hand from public.products p left join public.store_inventory i on p.id = i.product_id where sku like 'ATOMIC-%' order by sku")).rows)
      .toEqual([{ name: "Original first", specs: {}, is_active: false, stock_on_hand: 10 },
        { name: "New row", specs: {}, is_active: false, stock_on_hand: 0 },
        { name: "Original last", specs: {}, is_active: true, stock_on_hand: 5 }]);
    expect((await pg.query("select warranty_months from public.products where id = 'atomic-last'")).rows)
      .toEqual([{ warranty_months: 18 }]);
    expect((await pg.query("select count(*)::int n from public.inventory_adjustment_ledger where product_id like 'atomic-%'")).rows).toEqual([{ n: 4 }]);
    const history = await pg.query<{ imports: any[] }>("select public.list_staff_catalog_imports(0) imports");
    expect(history.rows[0].imports).toEqual(expect.arrayContaining([expect.objectContaining({ id: receipt.id, canUndo: false, rolledBackAt: expect.any(String) })]));
    const legacyId = randomUUID();
    await pg.query("insert into public.staff_catalog_imports(id,actor_id,request_key,fingerprint,result) values ($1, $2, 'legacy-import', 'legacy', $3::jsonb)",
      [legacyId, actor.id, JSON.stringify(receipt)]);
    await expect(pg.query("select public.undo_staff_catalog_import($1,$2::jsonb)", [legacyId, JSON.stringify(actor)]))
      .rejects.toMatchObject({ code: "PT409", message: "This import was saved before undo snapshots were available." });
  });
  afterAll(async () => {
    await pg?.close();
  });

  it("commits canonical variant definitions and keeps inventory and retirement in the same transaction", async () => {
    const productId = "hardware-variant-fixture", id = "hardware-variant-1";
    const variant = { id, sku: "HARDWARE-01", name: "Rev 1", price: 2500, salePrice: 2000,
      revision: "1.1", barcode: "0123456789012", attributes: { Capacity: "32 GB", Color: "Black" }, stockCount: 100 };
    const write = (p_operation: string, p_patch: object) =>
      command("write_staff_catalog", { p_entity: "product", p_operation, p_id: productId, p_patch });
    await write("create", { sku: "HARDWARE-PARENT", name: "Hardware fixture", slug: productId, brand: "Fixture", retail_price: 3000,
      specs: { ramType: "DDR5" }, variations: [variant] });
    const read = async () => (await pg.query("select * from public.product_variants where id=$1", [id])).rows[0];
    expect(await read()).toMatchObject({ id, sku: variant.sku, stock_quantity: 0, reserved_quantity: 0, attributes: variant.attributes });
    await pg.query("update public.product_variants set stock_quantity=4,reserved_quantity=1 where id=$1", [id]);
    await write("update", { variations: [{ ...variant, price: 2600, salePrice: 1900, revision: "1.2" }] });
    expect(await read()).toMatchObject({ price: "2600.00", sale_price: "1900.00", stock_quantity: 4, reserved_quantity: 1, revision: "1.2" });
    const audit = await pg.query("select before_state,after_state from public.admin_audit_logs where entity_id=$1 and action='VARIANT_UPDATED'", [productId]);
    expect(audit.rows).toMatchObject([{ before_state: { variant_id: id, retail_price: 2500, revision: "1.1" },
      after_state: { variant_id: id, retail_price: 2600, revision: "1.2" } }]);
    await expect(write("update", { name: "Roll back product edit", removedVariantIds: [id] })).rejects.toMatchObject({ code: "PT409" });
    expect((await pg.query("select name from public.products where id=$1", [productId])).rows).toEqual([{ name: "Hardware fixture" }]);
    await pg.query("update public.product_variants set stock_quantity=0,reserved_quantity=0 where id=$1", [id]);
    await write("update", { removedVariantIds: [id] });
    expect(await read()).toMatchObject({ id, is_active: false });
  });

  it("commits initial stock and sanitized product and price events under the verified request", async () => {
    const productId = "product-audit-fixture";
    const product = {
      sku: "AUDIT-001", name: "Audit fixture", slug: "audit-fixture", brand: "Fixture",
      description: "private description", retail_price: 250000, specs: { private_metadata: "private detail" },
    };
    await pg.exec("set role service_role");
    try {
      const created = await command("write_staff_catalog", {
        p_entity: "product", p_operation: "create", p_id: productId, p_patch: product,
        p_stock: { productId, storeId, newStockOnHand: 4, expectedStock: 0, reasonCode: "RESTOCK" },
      });
      expect(created).toMatchObject({ id: productId, retail_price: 250000 });
      const updated = await command("write_staff_catalog", {
        p_entity: "product", p_operation: "update", p_id: productId, p_patch: { retail_price: 300000, specs: { power_w: 154 } },
      });
      expect(updated.specs).toMatchObject({ private_metadata: "private detail", power_w: 154 });
      expect((await pg.query("select stock_on_hand from public.store_inventory where product_id = $1", [productId])).rows).toEqual([{ stock_on_hand: 4 }]);
      const events = (await pg.query<{ id: string; before_state: object; after_state: object }>(
        "select * from public.admin_audit_logs where entity_id = $1 order by action", [productId],
      )).rows;
      expect(events).toMatchObject([
        { action: "INVENTORY_ADJUSTED", actor_name: actor.name, role: actor.role, request_id: actor.requestId, after_state: { stock_on_hand: 4 } },
        { action: "PRODUCT_CREATED", before_state: null, after_state: { retail_price: 250000 } },
        { action: "PRODUCT_UPDATED", before_state: { retail_price: 250000 }, after_state: { retail_price: 300000 }, changed_fields: ["retail_price", "specs"] },
      ]);
      for (const event of events) expect(event.id).toMatch(/^[a-f0-9-]{36}$/);
      expect(events[1].after_state).not.toHaveProperty("description");
      expect(events[2].after_state).not.toHaveProperty("specs");
      expect(await command("write_staff_catalog", {
        p_entity: "product", p_operation: "update", p_id: productId, p_patch: { retail_price: 300000 },
      })).toMatchObject({ retail_price: 300000 });
      expect((await pg.query("select id from public.admin_audit_logs where entity_id = $1", [productId])).rows).toHaveLength(3);
    } finally {
      await pg.exec("reset role");
    }
  });

  it("rolls back each catalog mutation when its audit event fails", async () => {
    const productId = "audit-rejected-product";
    const promotionId = "audit-rejected-promotion";
    await pg.exec(`alter table public.admin_audit_logs
      add constraint fixture_reject_audit check (
        (entity_id, action) not in (('audit-rejected-product', 'PRODUCT_CREATED'), ('audit-rejected-promotion', 'PROMOTION_CREATED'))
      );`);
    try {
      await expect(command("write_staff_catalog", {
        p_entity: "product", p_operation: "create", p_id: productId,
        p_patch: { sku: "AUDIT-002", name: "Rejected audit", slug: "audit-rejected", brand: "Fixture", retail_price: 10 },
        p_stock: { productId, storeId, newStockOnHand: 1, expectedStock: 0, reasonCode: "RESTOCK" },
      })).rejects.toMatchObject({ code: "23514" });
      await expect(command("write_staff_catalog", {
        p_entity: "promotion", p_operation: "create", p_id: promotionId,
        p_patch: { code: "AUDIT-PROMO", title: "Rejected audit", discount_type: "percentage", discount_value: 10 },
      })).rejects.toMatchObject({ code: "23514" });
      expect((await pg.query("select id from public.products where id = $1", [productId])).rows).toEqual([]);
      expect((await pg.query("select id from public.store_inventory where product_id = $1", [productId])).rows).toEqual([]);
      expect((await pg.query("select id from public.promotions where id = $1", [promotionId])).rows).toEqual([]);
      expect((await pg.query("select id from public.admin_audit_logs where entity_id in ($1, $2)", [productId, promotionId])).rows).toEqual([]);
    } finally {
      await pg.exec("alter table public.admin_audit_logs drop constraint fixture_reject_audit");
    }
  });

  it("audits homepage changes without including the edited copy", async () => {
    const saved = await command("save_staff_homepage", {
      defaults: { modules: [], customPcHero: { title: "Original" }, featuredPrebuiltIds: [] },
      input: { customPcHero: { title: "Updated" }, featuredPrebuiltIds: ["fixture"] },
    });
    expect(saved.customPcHero.title).toBe("Updated");
    expect((await pg.query("select * from public.admin_audit_logs where entity_id = 'homepage'")).rows).toMatchObject([{
      before_state: { enabled_modules: 0, featured_systems: 0 },
      after_state: { enabled_modules: 0, featured_systems: 1 },
      changed_fields: ["customPcHero", "featuredPrebuiltIds"],
      request_id: actor.requestId,
    }]);
  });

  it("records package measurements and actual staff attribution", async () => {
    const product = (await pg.query<{ id: string }>("select id from public.products order by id limit 1")).rows[0];
    const args = {
      p_product_id: product.id, p_variant_id: null, p_kind: "shipping",
      p_profile: { weight_grams: 150, dimensions_cm: { length: 10, width: 5, height: 2 }, handling: "standard" },
    };
    expect(await command("save_package_profile", args)).toBe(true);
    expect(await command("save_package_profile", { ...args, p_profile: { ...args.p_profile, weight_grams: 275 } })).toBe(true);
    const events = (await pg.query<{ after_state: { weight_grams: number } }>(
      "select * from public.admin_audit_logs where entity_id = $1 and action = 'PACKAGE_PROFILE_SAVED'", [product.id],
    )).rows;
    const latest = events.find(event => event.after_state.weight_grams === 275);
    expect(latest).toMatchObject({
      actor_id: actor.id, actor_name: actor.name, role: actor.role, request_id: actor.requestId,
      before_state: { weight_grams: 150 }, after_state: { weight_grams: 275, length_cm: 10 },
    });
  });
});
