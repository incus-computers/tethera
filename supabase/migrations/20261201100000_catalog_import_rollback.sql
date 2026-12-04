begin;

alter table public.staff_catalog_imports
  add column undo_rows jsonb,
  add column file_name text,
  add column rolled_back_at timestamptz;
create index staff_catalog_imports_history_idx on public.staff_catalog_imports(created_at desc, id desc);

create or replace function public.commit_staff_catalog_import(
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
  undo_rows jsonb[] := '{}';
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
    if previous_import.rolled_back_at is not null then
      raise exception using errcode = 'PT409', message = 'This import was undone. Start a new import to apply the file again.';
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
    undo_rows := array_append(undo_rows, jsonb_build_object(
      'sku', imported_sku,
      'productId', imported_product_id,
      'productBefore', case when has_product then to_jsonb(prior_product) else null end,
      'productAfter', (select to_jsonb(p) from public.products p where p.id = imported_product_id),
      'stockBefore', adjustment->'previousStock',
      'stockAfter', case when adjustment is not null then (
        select to_jsonb(i) from public.store_inventory i where i.product_id = imported_product_id and i.store_id = target_store_id
      ) else null end
    ));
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
  insert into public.staff_catalog_imports(id, actor_id, request_key, fingerprint, result, undo_rows, file_name)
    values (p_id, importer_id, p_key, p_fingerprint, result, to_jsonb(undo_rows), nullif(left(p_actor->>'importFilename', 160), ''));
  perform set_config('app.staff_audit_actor', coalesce(previous_actor, ''), true);
  return result;
end;
$$;

create function public.list_staff_catalog_imports(p_offset integer)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id, 'fileName', i.file_name, 'createdAt', i.created_at, 'rolledBackAt', i.rolled_back_at,
    'summary', i.result->'summary', 'canUndo', i.undo_rows is not null and i.rolled_back_at is null
  ) order by i.created_at desc, i.id desc), '[]'::jsonb)
  from (select * from public.staff_catalog_imports order by created_at desc, id desc limit 21 offset greatest(0, p_offset)) i;
$$;

create function public.undo_staff_catalog_import(p_id uuid, p_actor jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  batch public.staff_catalog_imports;
  undo_row jsonb;
  current_product public.products;
  prior_product public.products;
  current_stock jsonb;
  product_id_value text;
  sku_value text;
  completed_at timestamptz;
  store_id_value constant text := '00000000-0000-0000-0000-000000000001';
  previous_actor text := current_setting('app.staff_audit_actor', true);
  previous_package_write text := current_setting('app.package_profile_write', true);
begin
  if nullif(p_actor->>'id', '') is null or nullif(p_actor->>'name', '') is null
    or coalesce(p_actor->>'role', '') not in ('SUPER_ADMIN','CATALOG_MANAGER') then
    raise exception using errcode = '42501', message = 'Catalog rollback permission required.';
  end if;
  select * into batch from public.staff_catalog_imports where id = p_id for update;
  if not found then raise exception using errcode = 'PT404', message = 'This import could not be found.'; end if;
  if batch.rolled_back_at is not null then return batch.rolled_back_at; end if;
  if batch.undo_rows is null then
    raise exception using errcode = 'PT409', message = 'This import was saved before undo snapshots were available.';
  end if;

  perform set_config('app.staff_audit_actor', p_actor::text, true);
  for undo_row in select value from jsonb_array_elements(batch.undo_rows) order by value->>'sku' loop
    product_id_value := undo_row->>'productId';
    sku_value := undo_row->>'sku';
    select * into current_product from public.products where id = product_id_value for update;
    if not found or to_jsonb(current_product) is distinct from undo_row->'productAfter' then
      raise exception using errcode = 'PT409', message = format('Product %s has changed since this import.', sku_value);
    end if;

    if undo_row->>'stockAfter' is not null then
      select to_jsonb(i) into current_stock from public.store_inventory i
        where i.product_id = product_id_value and i.store_id = store_id_value for update;
      if current_stock is distinct from undo_row->'stockAfter' then
        raise exception using errcode = 'PT409', message = format('Stock for %s has changed since this import.', sku_value);
      end if;
      perform public.adjust_staff_inventory(jsonb_build_object(
        'productId', product_id_value, 'storeId', store_id_value,
        'newStockOnHand', (undo_row->>'stockBefore')::integer, 'expectedStock', (current_stock->>'stock_on_hand')::integer,
        'reasonCode', 'MANUAL_AUDIT', 'notes', 'Undo bulk CSV import ' || p_id::text
      ), p_actor);
    end if;

    if undo_row->>'productBefore' is null then
      if exists (select 1 from public.order_items where product_id = product_id_value)
        or exists (select 1 from public.product_variants where product_id = product_id_value)
        or exists (select 1 from public.store_inventory where product_id = product_id_value and store_id <> store_id_value) then
        raise exception using errcode = 'PT409', message = format('Product %s has been used since this import.', sku_value);
      end if;
      -- Keep the product reference for immutable inventory movements.
      update public.products set is_active = false where id = product_id_value;
    else
      prior_product := jsonb_populate_record(null::public.products, undo_row->'productBefore');
      if prior_product.category_id is not null and not exists (select 1 from public.categories where id = prior_product.category_id) then
        raise exception using errcode = 'PT409', message = format('The previous category for %s has been deleted.', sku_value);
      end if;
      perform set_config('app.package_profile_write', 'allowed', true);
      update public.products set name = prior_product.name, brand = prior_product.brand,
        category_id = prior_product.category_id, category_slug = prior_product.category_slug, pc_builder_slot = prior_product.pc_builder_slot,
        retail_price = prior_product.retail_price, sale_price = prior_product.sale_price, cost_price = prior_product.cost_price,
        is_active = prior_product.is_active, description = prior_product.description, specs = prior_product.specs
        where id = product_id_value;
      perform set_config('app.package_profile_write', coalesce(previous_package_write, ''), true);
    end if;
  end loop;

  update public.staff_catalog_imports set rolled_back_at = clock_timestamp() where id = p_id returning rolled_back_at into completed_at;
  insert into public.admin_audit_logs (actor_id, actor_name, role, action, entity_type, entity_id, after_state)
  values (p_actor->>'id', p_actor->>'name', p_actor->>'role', 'BULK_CATALOG_IMPORT_UNDONE', 'catalog', p_id::text,
    jsonb_build_object('totalRows', jsonb_array_length(batch.undo_rows), 'summary', batch.result->'summary'));
  perform set_config('app.staff_audit_actor', coalesce(previous_actor, ''), true);
  return completed_at;
end;
$$;

revoke all on function public.list_staff_catalog_imports(integer), public.undo_staff_catalog_import(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.list_staff_catalog_imports(integer), public.undo_staff_catalog_import(uuid, jsonb) to service_role;
insert into public.application_schema_versions(version) values ('20261201100000_catalog_import_rollback');

commit;
