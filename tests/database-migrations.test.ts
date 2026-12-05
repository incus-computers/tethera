import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import fs from "node:fs";
import { bootstrapPostgres } from "./support/postgres";

let pg:PGlite;
const a="11111111-1111-4111-8111-111111111111",b="22222222-2222-4222-8222-222222222222";
const order=(id:string)=>({id,order_number:id,customer_name:"Fixture",customer_email:"fixture@example.com",customer_phone:"+628123456789",fulfillment_type:"delivery",subtotal:1000,shipping_fee:100,assembly_fee:0,discount_amount:0,total:1100,tax_amount:99,dpp_amount:901,tax_rate:0.11});
async function create(id:string,items:unknown[]) { return pg.query("select public.create_order_with_items($1::jsonb,$2::jsonb) as result",[JSON.stringify(order(id)),JSON.stringify(items)]); }
beforeAll(async()=>{
 pg=await bootstrapPostgres();
 await pg.query("insert into public.products(id,sku,name,slug,brand,retail_price) values('fixture-product','FIXTURE-SKU','Fixture','fixture-product','Fixture',1000)");
 await pg.query("insert into auth.users(id) values($1),($2)",[a,b]);
 await pg.query("insert into public.customer_profiles(id,user_id,email,full_name,phone,address_line1,subdistrict,city,province,postal_code) values('profile-a',$1,'a@example.com','A','','','','','',''),('profile-b',$2,'b@example.com','B','','','','','','')",[a,b]);
},30000);
afterAll(async()=>{await pg?.close();});
describe("complete migrations on disposable PostgreSQL",()=>{
 it("bootstraps the exact baseline and all migrations and reports readiness",async()=>{
  expect((await pg.query<{ready:boolean}>("select public.application_schema_health() ready")).rows[0].ready).toBe(true);
 });
 it("updates only unchanged pickup banner fields on existing installations", async () => {
  const file = "20261205120000_pickup_banner_copy.sql";
  const existing = await bootstrapPostgres({ beforeMigration: file });
  try {
   await existing.exec(`
    update public.promotional_banners set highlight = 'Ready for Pickup at Mangga Dua in 60 Minutes',
      description = 'Custom merchant description' where id = 'banner-3';
    update public.promotional_banners set title = 'Custom collection banner',
      description = 'Need parts right away? Order before 4:00 PM for 60-minute pickup from our Mangga Dua Mall Store (Lt. 3 No. 36). Secure 4-digit pickup PIN sent straight to your WhatsApp and Email upon payment.'
      where id = 'banner-6';
   `);
   const migration = fs.readFileSync(`supabase/migrations/${file}`, "utf8");
   await existing.exec(migration);
   await existing.exec(migration);
   const { rows } = await existing.query("select title, highlight, description from public.promotional_banners where id in ('banner-3','banner-6') order by id");
   expect(rows).toEqual([
    expect.objectContaining({ highlight: "Click & Collect at Mangga Dua after confirmation", description: "Custom merchant description" }),
    expect.objectContaining({ title: "Custom collection banner", description: expect.stringContaining("wait for pickup confirmation") }),
   ]);
  } finally {
   await existing.close();
  }
 }, 30_000);
 it("reports ready only after the warranty submission and item-list migrations are installed", async () => {
  const claimsMigration = "20261203090000_customer_warranty_claims.sql";
  const beforeWarranty = await bootstrapPostgres({ beforeMigration: claimsMigration });
  const ready = async () => (await beforeWarranty.query<{ ready: boolean }>("select public.application_schema_health() ready")).rows[0].ready;
  const apply = (file: string) => beforeWarranty.exec(fs.readFileSync(`supabase/migrations/${file}`, "utf8"));
  try {
   expect(await ready()).toBe(true);
   // Install the new check on the historical schema to test the missing-feature state.
   await apply("20261205100000_warranty_schema_readiness.sql");
   expect(await ready()).toBe(false);
   await apply(claimsMigration);
   expect(await ready()).toBe(false);
   await apply("20261204140000_item_warranty_claims.sql");
   expect(await ready()).toBe(true);
  } finally {
   await beforeWarranty.close();
  }
 }, 30_000);
 it.each([
  ["missing claim RPC", "alter function public.submit_warranty_claim(text,text,text,integer,text) rename to temporarily_missing_warranty_claim",
   "alter function public.temporarily_missing_warranty_claim(text,text,text,integer,text) rename to submit_warranty_claim"],
  ["missing warranty column", "alter table public.return_requests rename column warranty_quantity to temporarily_missing_quantity",
   "alter table public.return_requests rename column temporarily_missing_quantity to warranty_quantity"],
  ["lost service grant", "revoke execute on function public.read_customer_warranty_items(text,integer,integer) from service_role",
   "grant execute on function public.read_customer_warranty_items(text,integer,integer) to service_role"],
  ["exposed claim RPC", "grant execute on function public.submit_warranty_claim(text,text,text,integer,text) to authenticated",
   "revoke execute on function public.submit_warranty_claim(text,text,text,integer,text) from authenticated"],
  ["exposed warranty column", "grant select(warranty_quantity) on public.return_requests to anon",
   "revoke select(warranty_quantity) on public.return_requests from anon"],
 ])("rejects %s even with the readiness migration recorded", async (_scenario, change, restore) => {
  await pg.transaction(async tx => {
   await tx.exec(change);
   expect((await tx.query<{ready:boolean}>("select public.application_schema_health() ready")).rows[0].ready).toBe(false);
   await tx.exec(restore);
   expect((await tx.query<{ready:boolean}>("select public.application_schema_health() ready")).rows[0].ready).toBe(true);
  });
 });
 it("deletes empty custom categories and protects built-ins and product assignments", async () => {
  await pg.exec(`
    insert into public.categories (id, name, slug, sort_order) values
      ('cat-audio-demo', 'Audio Demo', 'audio-demo', 100),
      ('cat-adapters-demo', 'Adapters Demo', 'adapters-demo', 100),
      ('cat-legacy-demo', 'Legacy Demo', 'legacy-demo', 100);
    insert into public.products (id,sku,name,slug,brand,retail_price,category_id,category_slug,is_active) values
      ('assigned-category-product','CAT-ASSIGNED','Assigned Product','assigned-category-product','Fixture',1000,'cat-adapters-demo','adapters-demo',false),
      ('legacy-category-product','CAT-LEGACY','Legacy Product','legacy-category-product','Fixture',1000,null,'legacy-demo',true);
  `);
  const actor = { id: "category-tester", name: "Catalog tester", role: "CATALOG_MANAGER", requestId: a };
  const run = async (slug: string) => (await pg.query<{ result: string }>(
    "select public.delete_staff_product_category($1, $2::jsonb) as result", [slug, JSON.stringify(actor)]
  )).rows[0].result;
  await pg.exec("set role authenticated");
  try { await expect(run("audio-demo")).rejects.toMatchObject({ code: "42501" }); }
  finally { await pg.exec("reset role"); }
  await pg.exec("set role service_role");
  try {
    expect(await run("cpu")).toBe("protected");
    expect(await run("adapters-demo")).toBe("in_use");
    expect(await run("legacy-demo")).toBe("in_use");
    expect(await run("audio-demo")).toBe("deleted");
    expect(await run("audio-demo")).toBe("missing");
  } finally { await pg.exec("reset role"); }
  expect((await pg.query("select entity_id, before_state from public.admin_audit_logs where action = 'CATEGORY_DELETED'")).rows)
    .toEqual([{ entity_id: "cat-audio-demo", before_state: { name: "Audio Demo", slug: "audio-demo" } }]);
  expect((await pg.query("select id from public.products where sku in ('CAT-ASSIGNED', 'CAT-LEGACY')")).rows).toHaveLength(2);
  await pg.exec(`delete from public.products where sku in ('CAT-ASSIGNED', 'CAT-LEGACY');
    delete from public.categories where slug in ('adapters-demo', 'legacy-demo');`);
 });
 it("contains every persisted TypeScript model column",async()=>{
  const tables:Record<string,string>={Store:"stores",Category:"categories",Product:"products",StoreInventory:"store_inventory",CustomBuild:"custom_builds",Order:"orders",OrderItem:"order_items",ProductVariantRow:"product_variants",Cart:"carts",CartItemRow:"cart_items",InventoryReservationRow:"inventory_reservations",FulfillmentRow:"fulfillments",FulfillmentItemRow:"fulfillment_items",ReturnRequestRow:"return_requests",RefundRow:"refunds",InventoryAdjustmentLedgerRow:"inventory_adjustment_ledger",AdminUserRow:"admin_users",AdminAuditLogRow:"admin_audit_logs",CustomerProfileRow:"customer_profiles",CrmEmailCampaignRow:"crm_email_campaigns",MarketplaceIntegration:"marketplace_integrations",MarketplaceProductMapping:"marketplace_product_mappings",MarketplaceSyncLog:"marketplace_sync_logs",Promotion:"promotions",DynamicBannerSlide:"promotional_banners",ProductReviewRow:"product_reviews",WishlistItemRow:"customer_wishlist",StockNotificationRow:"stock_notifications"};
  const columns=(await pg.query<{table_name:string;column_name:string}>("select table_name,column_name from information_schema.columns where table_schema='public'")).rows;
  const source=ts.createSourceFile("types.ts",fs.readFileSync("src/lib/db/types.ts","utf8"),ts.ScriptTarget.Latest,true);
  const missing:string[]=[];
  for(const statement of source.statements) {
   if(!ts.isInterfaceDeclaration(statement) || !tables[statement.name.text])continue;
   for(const member of statement.members) {
    if(!member.name)continue;
    const name=member.name.getText(source).replace(/['"]/g,"");
    if(statement.name.text==="Product" && name==="variations")continue; // stored as specs.variations
    if(!columns.some(c=>c.table_name===tables[statement.name.text] && c.column_name===name))missing.push(tables[statement.name.text]+"."+name);
   }
  }
  expect(missing).toEqual([]);
 });
 it("persists the complete order and financial snapshots in one transaction",async()=>{
  const result=await create("persisted-order",[{product_id:"fixture-product",quantity:1,unit_price:1000,product_title_snapshot:"Fixture",sku_snapshot:"FIXTURE-SKU",tax_amount_snapshot:99,tax_rate_snapshot:0.11}]);
  const saved=(result.rows[0] as any).result;
  expect(saved.order.total).toBe(1100);expect(saved.order.tax_amount).toBe(99);
  expect(saved.items).toHaveLength(1);expect(saved.items[0].order_id).toBe("persisted-order");
 });
 it("rolls back the header and earlier lines if a later FK insert fails",async()=>{
  await expect(create("rollback-order",[{product_id:"fixture-product",quantity:1,unit_price:1000},{product_id:"missing-product",quantity:1,unit_price:1000}])).rejects.toMatchObject({code:"23503"});
  expect((await pg.query("select id from public.orders where id='rollback-order'")).rows).toEqual([]);
  expect((await pg.query("select id from public.order_items where order_id='rollback-order'")).rows).toEqual([]);
 });
 it("does not partially save duplicate order numbers or duplicate line IDs",async()=>{
  await expect(create("persisted-order",[{product_id:"fixture-product",quantity:1,unit_price:1000}])).rejects.toMatchObject({code:"23505"});
  await expect(create("duplicate-line-order",[{id:"same-line",product_id:"fixture-product",quantity:1,unit_price:1000},{id:"same-line",product_id:"fixture-product",quantity:1,unit_price:1000}])).rejects.toMatchObject({code:"23505"});
  expect((await pg.query("select id from public.orders where id='duplicate-line-order'")).rows).toEqual([]);
 });
 it("rejects missing model columns instead of silently discarding JSON keys",async()=>{
  await expect(create("unknown-column",[{product_id:"fixture-product",quantity:1,unit_price:1000,unmigrated_snapshot:1}])).rejects.toMatchObject({code:"42703"});
  expect((await pg.query("select id from public.orders where id='unknown-column'")).rows).toEqual([]);
 });
 it("enforces new quantity constraints and rolls back the whole order",async()=>{
  await expect(create("invalid-quantity",[{product_id:"fixture-product",quantity:0,unit_price:1000}])).rejects.toMatchObject({code:"23514"});
  expect((await pg.query("select id from public.orders where id='invalid-quantity'")).rows).toEqual([]);
 });
 it("supports all promotion types and their extended fields",async()=>{
  await pg.query("insert into public.promotions(id,code,title,discount_type,discount_value,eligible_categories,max_global_uses,max_uses_per_user,buy_x_get_y) values('promo-new','NEW','New','buy_x_get_y',0,array['cpu'],5,1,$1::jsonb)", [
    JSON.stringify({buy_sku:"FIXTURE-SKU",buy_quantity:2,get_sku:"FIXTURE-SKU",get_discount_percent:100}),
  ]);
  expect((await pg.query<any>("select eligible_categories,max_global_uses from public.promotions where id='promo-new'")).rows[0]).toEqual({eligible_categories:["cpu"],max_global_uses:5});
 });
 it("rejects invalid direct catalog, stock, and promotion writes", async () => {
  await expect(pg.query("update public.products set sale_price=retail_price+1 where id='fixture-product'"))
    .rejects.toMatchObject({code:"23514",constraint:"products_valid_idr_prices"});
  await expect(pg.query("update public.products set cost_price=0.50 where id='fixture-product'"))
    .rejects.toMatchObject({code:"23514",constraint:"products_valid_idr_prices"});
  await expect(pg.query("insert into public.store_inventory(product_id,store_id,stock_on_hand) values('fixture-product','00000000-0000-0000-0000-000000000001',-1)"))
    .rejects.toMatchObject({code:"23514",constraint:"store_inventory_nonnegative_stock"});
  await expect(pg.query("insert into public.product_variants(product_id,sku,name,attribute_type,attribute_value,price,stock_quantity) values('fixture-product','BAD-STOCK','Bad','colour','Blue',1000,-2)"))
    .rejects.toMatchObject({code:"23514",constraint:"product_variants_nonnegative_stock"});
  await expect(pg.query("insert into public.promotions(code,title,discount_type,discount_value) values('TOO-HIGH','Invalid','percentage',100.01)"))
    .rejects.toMatchObject({code:"23514",constraint:"promotions_valid_discount"});
  await expect(pg.query("insert into public.promotions(code,title,discount_type,discount_value,starts_at,ends_at) values('BAD-DATES','Invalid','percentage',10,'2027-02-01','2027-01-01')"))
    .rejects.toMatchObject({code:"23514",constraint:"promotions_valid_schedule"});
  await expect(pg.query("insert into public.promotions(code,title,discount_type,discount_value,buy_x_get_y) values('INVALID-BUNDLE','Invalid','buy_x_get_y',0,$1::jsonb)",[
    JSON.stringify({buy_sku:"FIXTURE-SKU",buy_quantity:1.5,get_sku:"FIXTURE-SKU",get_discount_percent:100}),
  ])).rejects.toMatchObject({code:"23514",constraint:"promotions_valid_bundle_rule"});
 });
 it("enforces private wishlist ownership and does not expose raw reviews publicly",async()=>{
  await pg.query("insert into public.customer_wishlist(id,user_id,product_id) values('wish-a',$1,'fixture-product'),('wish-b',$2,'fixture-product')",[a,b]);
  await pg.query("insert into public.product_reviews(id,product_id,user_id,customer_name,customer_email,rating,title,content) values('review-a','fixture-product','profile-a','A','a@example.com',5,'Good','Works'),('review-b','fixture-product','profile-b','B','b@example.com',4,'Good','Works')");
  await pg.transaction(async tx=>{
   await tx.exec("set local role authenticated");
   await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[a]);
   expect((await tx.query<any>("select id from public.customer_wishlist")).rows).toEqual([{id:"wish-a"}]);
   expect((await tx.query<any>("select id from public.product_reviews")).rows).toEqual([{id:"review-a"}]);
  });
  await expect(pg.transaction(async tx=>{await tx.exec("set local role anon");await tx.query("select customer_email from public.product_reviews");})).rejects.toMatchObject({code:"42501"});
 });
 it("restricts write RPCs and readiness to the trusted service role",async()=>{
  expect((await pg.query<any>("select has_function_privilege('anon','public.create_order_with_items(jsonb,jsonb)','EXECUTE') as allowed")).rows[0].allowed).toBe(false);
  expect((await pg.query<any>("select has_function_privilege('authenticated','public.process_order_payment_success(text,text)','EXECUTE') as allowed")).rows[0].allowed).toBe(false);
  expect((await pg.query<any>("select has_function_privilege('service_role','public.create_order_with_items(jsonb,jsonb)','EXECUTE') as allowed")).rows[0].allowed).toBe(true);
 });
 it("detects schema drift rather than trusting the migration marker alone",async()=>{
  await pg.exec("alter table public.orders rename column tax_amount to temporary_tax_amount");
  expect((await pg.query<any>("select public.application_schema_health() ready")).rows[0].ready).toBe(false);
  await pg.exec("alter table public.orders rename column temporary_tax_amount to tax_amount");
 });
 it("restores a missing collection RPC before enabling the shopper projections",async()=>{
  const repaired = await bootstrapPostgres({ missingCollectionRoutines: true });
  try {
   await repaired.exec(`insert into public.orders(id,order_number,customer_id,customer_name,customer_email,customer_phone,
     fulfillment_type,subtotal,total,status,notes)
     values('repair-order','REPAIR-ORDER','repair-owner','Fixture Buyer','buyer@example.test','081234567890',
      'delivery',1000,1000,'pending_payment','Internal note');`);
   expect((await repaired.query<{ready:boolean}>("select public.application_schema_health() ready")).rows[0].ready).toBe(true);
   await repaired.transaction(async tx => {
    await tx.exec("set local role service_role");
    const catalog = await tx.query<{r:{rows:unknown[]}}>("select public.read_collection_page('catalog','{}',1,5,null) r");
    expect(Array.isArray(catalog.rows[0].r.rows)).toBe(true);
    const orders = await tx.query<{r:{rows:Record<string,unknown>[]}}>(
     "select public.read_collection_page('orders','{}',1,5,'repair-owner') r");
    expect(orders.rows[0].r.rows).toMatchObject([{id:"repair-order",items:[]}]);
    expect(orders.rows[0].r.rows[0]).not.toHaveProperty("notes");
   });
   await expect(repaired.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select public.read_collection_page('orders','{}',1,5,'repair-owner')");
   })).rejects.toMatchObject({code:"42501"});
  } finally {
   await repaired.close();
  }
 }, 30000);
});
