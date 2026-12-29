begin;

-- A35: Case-insensitive variant SKU collision check and blank-brand preservation on CSV updates.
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
    if stock is not null and p_inventory_allowed is not true then
      raise exception using errcode = 'PT403', message = 'Inventory adjustment permission required.';
    end if;
    patch := entry->'patch';
    if has_product then
      if not patch ? 'sale_price' and prior_product.sale_price > (patch->>'retail_price')::numeric then
        raise exception using errcode = '22023',
          message = format('The existing sale price for %s exceeds the new retail price. Supply a new sale_price or enter CLEAR.', imported_sku);
      end if;
      imported_product_id := prior_product.id;
      action := 'updated';
      perform public.write_staff_catalog('product', 'update', imported_product_id, patch, null);
      updated_count := updated_count + 1;
    else
      if (stock->>'deltaQuantity')::integer < 0 then
        raise exception using errcode = '22023', message = 'A new product cannot start with a negative stock delta.';
      end if;
      if exists (select 1 from public.product_variants v where upper(btrim(v.sku)) = upper(btrim(imported_sku))) then
        raise exception using errcode = '22023', message = 'Adjust variant stock from the product''s Inventory section.';
      end if;
      imported_product_id := entry->>'productId';
      action := 'created';
      patch := jsonb_build_object(
        'sku', imported_sku, 'slug', entry->>'slug', 'brand', 'Incus', 'warranty_months', 0, 'pc_builder_slot', null, 'specs', '{}'::jsonb,
        'images', '[]'::jsonb,
        'description', coalesce(nullif(patch->>'brand', ''), 'Incus') || ' ' || (patch->>'name') || ' high performance hardware.'
      ) || patch || jsonb_build_object(
        'is_active', patch->'is_active' is not distinct from 'true'::jsonb
          and stock is not null and patch->>'warranty_months' is not null
      );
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
  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, after_state, ip_address, user_agent)
  values (importer_id, p_actor->>'name', p_actor->>'role', 'BULK_CATALOG_IMPORT', 'catalog', p_id::text,
    jsonb_build_object('totalRows', jsonb_array_length(p_rows), 'summary', summary), p_actor->>'ipAddress', p_actor->>'userAgent');
  result := jsonb_build_object('id', p_id, 'summary', summary || jsonb_build_object('total', jsonb_array_length(p_rows)),
    'rows', to_jsonb(outcomes));
  insert into public.staff_catalog_imports(id, actor_id, request_key, fingerprint, result, undo_rows, file_name)
    values (p_id, importer_id, p_key, p_fingerprint, result, to_jsonb(undo_rows), nullif(left(p_actor->>'importFilename', 160), ''));
  perform set_config('app.staff_audit_actor', coalesce(previous_actor, ''), true);
  return result;
end;
$$;

-- A46: Record ip_address and user_agent in admin_audit_logs on ORDER_STATUS_REVERTED.
create or replace function public.apply_staff_order_change(p_order_id text,p_change jsonb,p_actor jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  original public.orders%rowtype;
  updated public.orders%rowtype;
  last_change public.admin_audit_logs%rowtype;
  previous_status text;
  allowed_target text;
begin
  if not (p_change ? 'revert') then
    return public.apply_staff_order_change_before_revert(p_order_id,p_change,p_actor);
  end if;
  if p_actor->>'role' is distinct from 'SUPER_ADMIN' or coalesce(p_actor->>'id','')='' then
    raise exception using errcode='42501',message='Only Super Admins can revert workflow advances.';
  end if;
  if p_change->'revert' is distinct from 'true'::jsonb or jsonb_typeof(p_change->'expectedStatus') is distinct from 'string'
    or p_change-array['revert','expectedStatus']<>'{}'::jsonb then
    raise exception using errcode='22023',message='Supply the current status to revert the last advance.';
  end if;
  select * into original from public.orders where id=p_order_id for update;
  if not found then raise exception using errcode='PT404',message='Order not found.'; end if;
  if original.status is distinct from p_change->>'expectedStatus' then
    raise exception using errcode='PT409',message='The order has changed. Refresh it before continuing.';
  end if;
  if original.paid_at is null or original.status not in ('finding_stock','testing_bench','ready_for_pickup','ready_for_dispatch')
    or exists(select 1 from public.payment_attempts where order_id=p_order_id and state<>'settled')
    or exists(select 1 from public.shipping_operations where order_id=p_order_id)
    or exists(select 1 from public.fulfillments where order_id=p_order_id)
    or exists(select 1 from public.refund_operations where order_id=p_order_id and state<>'completed')
    or exists(select 1 from public.return_requests where order_id=p_order_id and status not in ('rejected','completed')) then
    raise exception using errcode='PT409',message='This order has no reversible fulfillment advance. Review payment, shipping and returns.';
  end if;
  select * into last_change from public.admin_audit_logs where entity_type='order' and entity_id=p_order_id
    and action in ('ORDER_STATUS_CHANGED','ORDER_STATUS_REVERTED','ORDER_PICKUP_CONFIRMED') order by created_at desc,id desc limit 1;
  previous_status := last_change.before_state->>'status';
  allowed_target := case
    when previous_status in ('order_accepted','payment_received','processing') then 'finding_stock'
    when previous_status in ('assembly_in_progress','assembling') then 'testing_bench'
    when previous_status in ('finding_stock','testing_bench','quality_check','packed') then
      case when original.fulfillment_type='delivery' then 'ready_for_dispatch' else 'ready_for_pickup' end
  end;
  if last_change.action is distinct from 'ORDER_STATUS_CHANGED' or last_change.after_state->>'status' is distinct from original.status
    or allowed_target is distinct from original.status then
    raise exception using errcode='PT409',message='There is no recorded workflow advance to revert for this status.';
  end if;
  update public.orders set status=previous_status,updated_at=now() where id=p_order_id returning * into updated;
  insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,before_state,after_state,ip_address,user_agent)
    values(p_actor->>'id',p_actor->>'name',p_actor->>'role','ORDER_STATUS_REVERTED','order',p_order_id,
      jsonb_build_object('status',original.status),jsonb_build_object('status',updated.status),p_actor->>'ipAddress',p_actor->>'userAgent');
  return jsonb_build_object('success',true,'order',to_jsonb(updated)-'pickup_code');
end;
$$;

revoke all on function public.commit_staff_catalog_import(uuid, text, text, jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.commit_staff_catalog_import(uuid, text, text, jsonb, jsonb, boolean) to service_role;
revoke all on function public.apply_staff_order_change(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.apply_staff_order_change(text, jsonb, jsonb) to service_role;

commit;
