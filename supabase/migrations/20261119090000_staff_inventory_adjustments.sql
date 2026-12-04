begin;

create table public.staff_inventory_requests (
  actor_id text not null,
  request_key text not null,
  input jsonb not null,
  result jsonb not null,
  primary key (actor_id, request_key)
);
alter table public.staff_inventory_requests enable row level security;
revoke all on public.staff_inventory_requests from public, anon, authenticated, service_role;

create function public.adjust_staff_inventory(p_input jsonb, p_actor jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  product text := p_input->>'productId';
  store text := p_input->>'storeId';
  variant text := p_input->>'variantId';
  actor text := p_actor->>'id';
  request_key text := p_input->>'requestKey';
  input jsonb := p_input - 'requestKey' - 'expectedStock';
  previous_request public.staff_inventory_requests;
  stock public.store_inventory;
  variant_stock public.product_variants;
  balance_id text;
  on_hand integer;
  reserved integer;
  old_threshold integer;
  next_threshold integer;
  next_count numeric;
  delta integer;
  reason text;
  field text;
  value numeric;
  changes_stock boolean := p_input ? 'deltaQuantity' or p_input ? 'newStockOnHand';
  previous_state jsonb;
  next_state jsonb;
  movement public.inventory_adjustment_ledger;
  result jsonb;
begin
  if nullif(product, '') is null or nullif(store, '') is null or nullif(actor, '') is null
     or (p_input ? 'deltaQuantity' and p_input ? 'newStockOnHand')
     or (not changes_stock and not (p_input ? 'lowStockThreshold'))
     or (p_input ? 'newStockOnHand' and not (p_input ? 'expectedStock'))
     or (p_input ? 'deltaQuantity' and request_key is null)
     or (request_key is not null and request_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$')
     or (p_input ? 'reasonCode' and coalesce(p_input->>'reasonCode', '') not in
         ('SALE', 'RESTOCK', 'RETURN', 'DAMAGE', 'MANUAL_AUDIT', 'CANCELLED_ORDER'))
     or (variant is not null and (store <> '00000000-0000-0000-0000-000000000001' or p_input ? 'lowStockThreshold')) then
    raise exception using errcode = '22023', message = 'Invalid inventory adjustment.';
  end if;
  foreach field in array array['deltaQuantity','newStockOnHand','expectedStock','lowStockThreshold'] loop
    if p_input ? field then
      if jsonb_typeof(p_input->field) <> 'number' then
        raise exception using errcode = '22023', message = 'Inventory values must be whole numbers.';
      end if;
      value := (p_input->>field)::numeric;
      if value <> trunc(value) or abs(value) > 2147483647
         or (field <> 'deltaQuantity' and value < 0) then
        raise exception using errcode = '22023', message = 'Inventory values must be whole numbers in range.';
      end if;
    end if;
  end loop;

  if request_key is not null then
    -- Serialize retries before locking stock. The key and response commit with the movement.
    perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(actor, request_key)::text, 0));
    select r.* into previous_request from public.staff_inventory_requests r
      where r.actor_id = actor and r.request_key = p_input->>'requestKey';
    if found then
      if previous_request.input is distinct from input then
        raise exception using errcode = 'PT409', message = 'This inventory request key was already used for a different adjustment.';
      end if;
      return previous_request.result;
    end if;
  end if;

  perform 1 from public.products where id = product for key share;
  if not found then raise exception using errcode = 'PT404', message = 'Product not found.'; end if;
  perform 1 from public.stores where id = store for key share;
  if not found then raise exception using errcode = 'PT404', message = 'Store not found.'; end if;

  if variant is null then
    if changes_stock and exists (select 1 from public.product_variants where product_id = product and is_active) then
      raise exception using errcode = 'PT409', message = 'Adjust the individual variant stock for this product.';
    end if;
    insert into public.store_inventory (product_id, store_id)
      values (product, store) on conflict (store_id, product_id) do nothing;
    select * into strict stock from public.store_inventory where product_id = product and store_id = store for update;
    balance_id := stock.id;
    on_hand := stock.stock_on_hand;
    reserved := stock.stock_reserved;
    old_threshold := coalesce(stock.low_stock_threshold, 2);
    next_threshold := coalesce((p_input->>'lowStockThreshold')::integer, old_threshold);
  else
    select * into variant_stock from public.product_variants where id = variant and product_id = product for update;
    if not found then raise exception using errcode = 'PT404', message = 'Variant not found for this product.'; end if;
    balance_id := variant_stock.id;
    on_hand := variant_stock.stock_quantity;
    reserved := variant_stock.reserved_quantity;
  end if;

  if p_input ? 'expectedStock' and on_hand <> (p_input->>'expectedStock')::integer then
    raise exception using errcode = 'PT409', message = 'Stock has changed. Reload the count before adjusting it.';
  end if;
  next_count := coalesce((p_input->>'newStockOnHand')::numeric, on_hand::numeric + coalesce((p_input->>'deltaQuantity')::numeric, 0));
  if changes_stock and (next_count < greatest(0, reserved) or next_count > 2147483647) then
    raise exception using errcode = 'PT409', message = 'The new stock count must be in range and cover reserved units.';
  end if;
  delta := next_count - on_hand;
  reason := coalesce(p_input->>'reasonCode', case when delta >= 0 then 'RESTOCK' else 'MANUAL_AUDIT' end);

  if variant is null then
    update public.store_inventory set stock_on_hand = next_count::integer, low_stock_threshold = next_threshold,
      updated_at = now() where id = balance_id;
  else
    update public.product_variants set stock_quantity = next_count::integer, updated_at = now() where id = balance_id;
  end if;
  if changes_stock then
    insert into public.inventory_adjustment_ledger (product_id, variant_id, store_id, delta_quantity,
      previous_stock, new_stock, reason_code, actor_id, notes)
    values (product, variant, store, delta, on_hand, next_count::integer, reason, actor, p_input->>'notes')
    returning * into movement;
  end if;

  previous_state := jsonb_build_object('stock_on_hand', on_hand, 'low_stock_threshold', old_threshold,
    'stock_reserved', reserved, 'store_id', store, 'variant_id', variant);
  next_state := jsonb_build_object('stock_on_hand', next_count, 'low_stock_threshold', next_threshold,
    'stock_reserved', reserved, 'store_id', store, 'variant_id', variant);
  insert into public.admin_audit_logs (actor_id, actor_name, role, action, entity_type, entity_id,
    before_state, after_state, ip_address, user_agent)
  values (actor, p_actor->>'name', p_actor->>'role', 'INVENTORY_ADJUSTED', 'inventory', product,
    previous_state, next_state || jsonb_build_object('reason_code', reason, 'delta', delta),
    p_actor->>'ip', p_actor->>'userAgent');

  result := jsonb_build_object('inventory', next_state || jsonb_build_object('id', balance_id, 'product_id', product),
    'ledgerEntry', case when changes_stock then to_jsonb(movement) else null end, 'previousStock', on_hand);
  if request_key is not null then
    insert into public.staff_inventory_requests values (actor, request_key, input, result);
  end if;
  return result;
end;
$$;
revoke all on function public.adjust_staff_inventory(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.adjust_staff_inventory(jsonb,jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261119090000_staff_inventory_adjustments');
alter function public.application_schema_health() rename to application_operations_schema_health;
revoke all on function public.application_operations_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_operations_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261119090000_staff_inventory_adjustments')
    and exists (select 1 from pg_class where oid = to_regclass('public.staff_inventory_requests') and relrowsecurity)
    and not has_table_privilege('anon', 'public.staff_inventory_requests', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('authenticated', 'public.staff_inventory_requests', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('service_role', 'public.staff_inventory_requests', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_function_privilege('anon', 'public.adjust_staff_inventory(jsonb,jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.adjust_staff_inventory(jsonb,jsonb)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.adjust_staff_inventory(jsonb,jsonb)', 'EXECUTE');
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
