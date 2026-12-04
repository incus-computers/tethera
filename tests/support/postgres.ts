import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** Disposable PostgreSQL WASM engine: never opens network or loads .env files. */
export async function bootstrapPostgres(options: { legacyBroadGrants?: boolean; missingCollectionRoutines?: boolean } = {}) {
  const pg = new PGlite({ extensions: { pg_trgm, "uuid-ossp": uuid_ossp } });
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
    $$;
    grant usage on schema public,auth to anon,authenticated,service_role;
    grant select on auth.users to service_role;
    create publication supabase_realtime;
    -- Minimal Storage metadata fixture, not an implementation of hosted Storage.
    create schema storage;
    create table storage.buckets(id text primary key,name text not null,public boolean not null default false,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon,authenticated,service_role;
    grant all on storage.objects to anon,authenticated,service_role;
  `);
  const files = ["schema.sql", "migrations/20261105_phase2_architecture_upgrade.sql", "migrations/20261106090000_verified_auth_sessions.sql", "migrations/20261106120000_durable_feature_storage.sql", "migrations/20261106150000_trusted_checkout.sql", "migrations/20261106180000_inventory_transitions.sql", "migrations/20261106210000_midtrans_attempts.sql", "migrations/20261106230000_least_privilege.sql", "migrations/20261106233000_biteship_dispatch.sql", "migrations/20261107010000_refund_recovery.sql", "migrations/20261107040000_packaged_fulfillment.sql", "migrations/20261107070000_financial_reconciliation.sql", "migrations/20261107100000_durable_jobs.sql", "migrations/20261107130000_safe_media_storage.sql", "migrations/20261108100000_query_pagination.sql"];
  try {
    for (const file of files) {
      if(options.legacyBroadGrants && file.includes("least_privilege")) await pg.exec(`
        grant all on all tables in schema public to anon,authenticated,service_role;
        grant select(cost_price),update(cost_price) on public.products to anon,authenticated;
        grant execute on all functions in schema public to anon,authenticated,service_role;
        grant create on schema public to public;
        alter default privileges grant all on tables to anon,authenticated,service_role;
        alter default privileges grant execute on functions to public,anon,authenticated,service_role;
      `);
      await pg.exec(await readFile(path.join(process.cwd(), "supabase", file), "utf8"));
    }
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261109090000_operational_controls.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261119090000_staff_inventory_adjustments.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261119100000_staff_order_transitions.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261119110000_catalog_promotion_validation.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261119120000_transactional_staff_audit.sql"), "utf8"));
    if (options.missingCollectionRoutines) {
      await pg.exec(`drop function public.read_collection_page(text,jsonb,integer,integer,text);
        drop function public.collection_stock(text), public.collection_status(text,text), public.collection_search(text);
        drop index public.orders_owner_page_idx;`);
    }
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261119130000_public_order_catalog_projections.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261120090000_atomic_staff_catalog_import.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261120100000_staff_variant_pricing.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261120110000_hardware_catalog.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261120120000_order_serial_tracking.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261120130000_return_serial_verification.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261120140000_return_bench_tests.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261120150000_return_decisions.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261120160000_return_receipts_without_stock.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261121090000_supplier_purchases.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261122090000_pickup_ready_notifications.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261123090000_revert_order_advance.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261126090000_bulk_product_actions.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261127090000_incus_order_numbers.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261128090000_homepage_banner_reorder.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261130090000_banner_image_crop.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261201090000_delete_empty_product_categories.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261201100000_catalog_import_rollback.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261202090000_admin_product_filters.sql"), "utf8"));
    await pg.exec(await readFile(path.join(process.cwd(), "supabase/migrations/20261202100000_admin_product_sort.sql"), "utf8"));
    return pg;
  } catch (error) {
    await pg.close();
    throw error;
  }
}
