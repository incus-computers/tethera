begin;

create table public.staff_catalog_imports (
  id uuid primary key,
  actor_id text not null,
  request_key text not null,
  fingerprint text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  unique (actor_id, request_key)
);
alter table public.staff_catalog_imports enable row level security;
revoke all on public.staff_catalog_imports from public, anon, authenticated, service_role;
create index if not exists products_import_sku_idx on public.products (upper(sku));

create function public.commit_staff_catalog_import(
  p_id uuid, p_key text, p_fingerprint text, p_rows jsonb, p_actor jsonb, p_inventory_allowed boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  importer_id text := p_actor->>'id';
  previous_actor text := current_setting('app.staff_audit_actor', true);
  previous_import public.staff_catalog_imports;
  entry jsonb;
  imported_sku text;
  imported_product_id text;
  prior_product public.products;
  has_product boolean;
  patch jsonb;
  stock jsonb;
  adjustment jsonb;
  on_hand integer;
  target_store_id constant text := '00000000-0000-0000-0000-000000000001';
  action text;
  created_count integer := 0;
  updated_count integer := 0;
  adjusted_count integer := 0;
  outcomes jsonb[] := '{}';
  summary jsonb;
  result jsonb;
begin
  if nullif(importer_id, '') is null or nullif(p_actor->>'name', '') is null
    or coalesce(p_actor->>'role', '') not in ('SUPER_ADMIN','CATALOG_MANAGER')
    or p_id is null or coalesce(p_key, '') !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    or coalesce(p_fingerprint, '') !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid catalog import.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array('catalog-import', importer_id, p_key)::text, 0));
  select * into previous_import from public.staff_catalog_imports i
    where i.actor_id = importer_id and i.request_key = p_key;
  if found then
    if previous_import.fingerprint <> p_fingerprint then
      raise exception using errcode = 'PT409', message = 'This import key was already used for a different CSV file.';
    end if;
    return previous_import.result;
  end if;
  if jsonb_array_length(p_rows) = 0 or exists (
    select 1 from jsonb_array_elements(p_rows) row
    group by row->>'sku' having count(*) > 1 or row->>'sku' is null or row->>'sku' = ''
  ) then
    raise exception using errcode = '22023', message = 'The import requires unique SKUs.';
  end if;
  perform set_config('app.staff_audit_actor', p_actor::text, true);

  -- Process SKUs in a consistent order so overlapping imports acquire locks in the same order.
  -- Keep row numbers in the outcome so the receipt can be presented in file order.
  for entry in select value || jsonb_build_object('position', position)
    from jsonb_array_elements(p_rows) with ordinality rows(value, position) order by value->>'sku'
  loop
    imported_sku := entry->>'sku';
    select * into prior_product from public.products p where upper(p.sku) = imported_sku order by p.id limit 1 for update;
    has_product := found;
    if has_product and exists (select 1 from public.products p where upper(p.sku) = imported_sku and p.id <> prior_product.id) then
      raise exception using errcode = 'PT409', message = 'Multiple catalog products share a SKU in this file.';
    end if;
    if not has_product and entry->>'needsExisting' = 'true' then
      raise exception using errcode = '22023', message = 'A SKU from the exported stock snapshot no longer exists. Refresh the export.';
    end if;
    stock := nullif(entry->'stock', 'null'::jsonb);
    if stock is null and (not has_product or prior_product.id = entry->>'productId') then
      stock := jsonb_build_object('newStockOnHand', 10);
    end if;
    if stock is not null and p_inventory_allowed is not true then
      raise exception using errcode = 'PT403', message = 'Inventory adjustment permission required.';
    end if;
    patch := entry->'patch';
    if has_product then
      imported_product_id := prior_product.id;
      action := 'updated';
      perform public.write_staff_catalog('product', 'update', imported_product_id, patch, null);
      updated_count := updated_count + 1;
    else
      if (stock->>'deltaQuantity')::integer < 0 then
        raise exception using errcode = '22023', message = 'A new product cannot start with a negative stock delta.';
      end if;
      if exists (select 1 from public.product_variants v where v.sku = imported_sku) then
        raise exception using errcode = '22023', message = 'Adjust variant stock from the product''s Inventory section.';
      end if;
      imported_product_id := entry->>'productId';
      action := 'created';
      patch := jsonb_build_object(
        'sku', imported_sku, 'slug', entry->>'slug', 'warranty_months', 24, 'pc_builder_slot', null, 'specs', '{}'::jsonb,
        'images', jsonb_build_array('https://images.unsplash.com/photo-1591799264318-7e6ef8ddb7ea?w=500&auto=format&fit=crop&q=60'),
        'description', (patch->>'brand') || ' ' || (patch->>'name') || ' high performance hardware.'
      ) || patch;
      perform public.write_staff_catalog('product', 'create', imported_product_id, patch, null);
      created_count := created_count + 1;
    end if;

    adjustment := null;
    if stock is not null then
      if stock ? 'newStockOnHand' and not stock ? 'expectedStock' then
        select i.stock_on_hand into on_hand from public.store_inventory i
          where i.product_id = imported_product_id and i.store_id = target_store_id for update;
        stock := stock || jsonb_build_object('expectedStock', coalesce(on_hand, 0));
      end if;
      adjustment := public.adjust_staff_inventory(stock || jsonb_strip_nulls(jsonb_build_object(
        'productId', imported_product_id, 'storeId', target_store_id, 'requestKey', entry->>'stockKey',
        'notes', 'Bulk CSV import: ' || imported_sku
      )), p_actor);
      adjusted_count := adjusted_count + 1;
    end if;
    outcomes[(entry->>'position')::integer] := jsonb_build_object(
      'sku', imported_sku, 'productId', imported_product_id, 'action', action, 'movementId', adjustment->'ledgerEntry'->'id'
    );
  end loop;

  summary := jsonb_build_object('created', created_count, 'updated', updated_count, 'stockAdjusted', adjusted_count);
  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, after_state)
  values (importer_id, p_actor->>'name', p_actor->>'role', 'BULK_CATALOG_IMPORT', 'catalog', p_id::text,
    jsonb_build_object('totalRows', jsonb_array_length(p_rows), 'summary', summary));
  result := jsonb_build_object('id', p_id, 'summary', summary || jsonb_build_object('total', jsonb_array_length(p_rows)),
    'rows', to_jsonb(outcomes));
  insert into public.staff_catalog_imports(id, actor_id, request_key, fingerprint, result)
    values (p_id, importer_id, p_key, p_fingerprint, result);
  perform set_config('app.staff_audit_actor', coalesce(previous_actor, ''), true);
  return result;
end;
$$;
revoke all on function public.commit_staff_catalog_import(uuid,text,text,jsonb,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.commit_staff_catalog_import(uuid,text,text,jsonb,jsonb,boolean) to service_role;

insert into public.application_schema_versions(version) values ('20261120090000_atomic_staff_catalog_import');
alter function public.application_schema_health() rename to application_public_projection_schema_health;
revoke all on function public.application_public_projection_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_public_projection_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261120090000_atomic_staff_catalog_import')
    and exists (select 1 from pg_class where oid = to_regclass('public.staff_catalog_imports') and relrowsecurity)
    and has_function_privilege('service_role', 'public.commit_staff_catalog_import(uuid,text,text,jsonb,jsonb,boolean)', 'EXECUTE')
    and not exists (
      select 1 from (values ('anon'), ('authenticated')) client(role)
      where has_function_privilege(client.role, 'public.commit_staff_catalog_import(uuid,text,text,jsonb,jsonb,boolean)', 'EXECUTE')
    )
    and not exists (
      select 1 from (values ('anon'), ('authenticated'), ('service_role')) caller(role)
      where has_table_privilege(caller.role, 'public.staff_catalog_imports', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
    );
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
