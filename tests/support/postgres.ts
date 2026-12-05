import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

/** Disposable PostgreSQL WASM engine: never opens network or loads .env files. */
export async function bootstrapPostgres(options: {
  legacyBroadGrants?: boolean;
  missingCollectionRoutines?: boolean;
  beforeMigration?: string;
} = {}) {
  const supabase = path.join(process.cwd(), "supabase");
  const migrationDir = path.join(supabase, "migrations");
  const migrations = (await readdir(migrationDir)).filter(file => file.endsWith(".sql")).sort();
  const end = options.beforeMigration === undefined ? migrations.length : migrations.indexOf(options.beforeMigration);
  if (end < 0) throw new Error(`Unknown migration ${options.beforeMigration}`);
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
  try {
    await pg.exec(await readFile(path.join(supabase, "schema.sql"), "utf8"));
    for (const file of migrations.slice(0, end)) {
      if (options.legacyBroadGrants && file === "20261106230000_least_privilege.sql") {
        await pg.exec(`
          grant all on all tables in schema public to anon,authenticated,service_role;
          grant select(cost_price),update(cost_price) on public.products to anon,authenticated;
          grant execute on all functions in schema public to anon,authenticated,service_role;
          grant create on schema public to public;
          alter default privileges grant all on tables to anon,authenticated,service_role;
          alter default privileges grant execute on functions to public,anon,authenticated,service_role;
        `);
      }
      if (options.missingCollectionRoutines && file === "20261119130000_public_order_catalog_projections.sql") {
        await pg.exec(`drop function public.read_collection_page(text,jsonb,integer,integer,text);
          drop function public.collection_stock(text), public.collection_status(text,text), public.collection_search(text);
          drop index public.orders_owner_page_idx;`);
      }
      await pg.exec(await readFile(path.join(migrationDir, file), "utf8"));
    }
    return pg;
  } catch (error) {
    await pg.close();
    throw error;
  }
}
