begin;

alter table public.admin_audit_logs
  add column request_id uuid,
  add column changed_fields text[] not null default '{}';

create index admin_audit_logs_entity_time_idx on public.admin_audit_logs(entity_type, created_at desc, id);

-- Keep the projection in sync with src/lib/admin/audit.ts, which also covers historical rows.
create function public.staff_audit_state(p_entity text, p_state jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_state) is distinct from 'object' then null
    else coalesce((
      select jsonb_object_agg(key, value)
      from jsonb_each(p_state)
      where jsonb_typeof(value) in ('boolean', 'string', 'number', 'null') and key = any(case p_entity
        when 'product' then array['sku','name','brand','category_slug','retail_price','sale_price','cost_price','warranty_months','is_active','pc_builder_slot','kind','variant_id',
          'weight_grams','length_cm','width_cm','height_cm','handling','variants_share_package']
        when 'promotion' then array['code','discount_type','discount_value','min_spend','max_discount','is_active','start_date','end_date','starts_at','ends_at','usage_limit','max_global_uses','max_uses_per_user']
        when 'banner' then array['type','is_active','display_order','hide_overlay']
        when 'inventory' then array['store_id','variant_id','stock_on_hand','stock_reserved','low_stock_threshold','reason_code','delta']
        when 'order' then array['status','notes_changed']
        when 'fulfillment' then array['orderStatus','fulfillmentNumber','carrier','itemsCount','nextOrderStatus']
        when 'shipping_operation' then array['order_id','orderId','status','insured_value','items_count']
        when 'refund' then array['order_id','amount','order_status','status']
        when 'rma' then array['status','receipt_id','items_count','notes_changed']
        when 'catalog' then array['totalRows']
        when 'storefront' then array['enabled_modules','featured_systems']
        when 'system' then array['version','status']
        else array[]::text[]
      end)
    ), '{}'::jsonb) || case when p_entity = 'catalog' and jsonb_typeof(p_state->'summary') = 'object'
      then jsonb_build_object('summary', coalesce((
        select jsonb_object_agg(key, value) from jsonb_each(p_state->'summary')
        where key in ('created', 'updated', 'stockAdjusted') and jsonb_typeof(value) = 'number'
      ), '{}'::jsonb)) else '{}'::jsonb end
  end;
$$;

create function public.prepare_staff_audit_entry()
returns trigger language plpgsql set search_path = '' as $$
declare
  actor jsonb := nullif(current_setting('app.staff_audit_actor', true), '')::jsonb;
  shipping_state jsonb;
begin
  if actor->>'id' = new.actor_id then
    new.actor_name := actor->>'name';
    new.role := actor->>'role';
    new.request_id := (actor->>'requestId')::uuid;
    new.ip_address := actor->>'ip';
  end if;
  if new.action = 'REFUND_CONFIRMED' then
    new.actor_id := 'system';
    new.actor_name := 'Payment reconciliation';
    new.role := 'SYSTEM';
    new.request_id := null;
    new.ip_address := null;
  end if;
  new.user_agent := null;
  if new.request_id is null then new.ip_address := null; end if;
  if new.entity_type = 'order' and new.after_state ? 'notes' then
    new.after_state := new.after_state || jsonb_build_object('notes_changed', (new.before_state->'notes') is distinct from (new.after_state->'notes'));
  end if;
  if new.entity_type in ('rma', 'shipping_operation') and jsonb_typeof(new.after_state->'items') = 'array' then
    new.after_state := new.after_state || jsonb_build_object('items_count', jsonb_array_length(new.after_state->'items'));
  end if;
  if new.entity_type = 'shipping_operation' and new.action in ('DISPATCH_PREPARED', 'PARCEL_PREPARED') then
    select jsonb_build_object('order_id', operation.order_id, 'status', operation.state) into shipping_state
    from public.shipping_operations operation where operation.id = new.entity_id;
    new.after_state := coalesce(new.after_state, '{}'::jsonb) || coalesce(shipping_state, '{}'::jsonb);
  end if;
  new.before_state := public.staff_audit_state(new.entity_type, new.before_state);
  new.after_state := public.staff_audit_state(new.entity_type, new.after_state);
  return new;
end;
$$;

create trigger prepare_staff_audit_entry before insert on public.admin_audit_logs
  for each row execute function public.prepare_staff_audit_entry();

-- Customer-created cases have no staff identity. Existing open cases are returned without an insert.
create function public.audit_staff_return_creation()
returns trigger language plpgsql set search_path = '' as $$
declare
  actor_id text := nullif(current_setting('app.staff_audit_actor', true), '')::jsonb->>'id';
begin
  if actor_id is not null then
    insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, after_state)
    values (actor_id, actor_id, 'ADMIN', 'RMA_CREATED', 'rma', new.id, jsonb_build_object('status', new.status));
  end if;
  return new;
end;
$$;
revoke all on function public.audit_staff_return_creation() from public, anon, authenticated, service_role;
create trigger audit_staff_return_creation after insert on public.return_requests
  for each row execute function public.audit_staff_return_creation();

create function public.staff_package_state(p_kind text, p_variant_id text, p_profile jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('kind', p_kind, 'variant_id', p_variant_id, 'weight_grams', p_profile->'weight_grams',
    'length_cm', p_profile->'dimensions_cm'->'length', 'width_cm', p_profile->'dimensions_cm'->'width',
    'height_cm', p_profile->'dimensions_cm'->'height', 'handling', p_profile->'handling',
    'variants_share_package', p_profile->'variants_share_package');
$$;
revoke all on function public.staff_package_state(text,text,jsonb) from public, anon, authenticated, service_role;

create or replace function public.save_package_profile(p_product_id text,p_variant_id text,p_kind text,p_profile jsonb,p_actor text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  before_profile jsonb;
  previous_mode text := current_setting('app.package_profile_write', true);
begin
  select specs->p_kind into before_profile from public.products where id = p_product_id for update;
  if not found then raise exception using errcode = 'PT404', message = 'Product not found'; end if;
  if p_kind is null or p_kind not in ('shipping','assembled_shipping')
    or coalesce(p_profile->>'handling','') not in ('standard','fragile')
    or (p_kind = 'assembled_shipping' and p_profile->>'handling' <> 'fragile')
    or coalesce((p_profile->>'weight_grams')::numeric,0) not between 1 and 100000
    or (p_profile->>'weight_grams')::numeric <> trunc((p_profile->>'weight_grams')::numeric)
    or exists (select 1 from unnest(array['length','width','height']) d
      where coalesce((p_profile->'dimensions_cm'->>d)::numeric,0) not between 1 and 300
      or (p_profile->'dimensions_cm'->>d)::numeric <> trunc((p_profile->'dimensions_cm'->>d)::numeric)) then
    raise exception using errcode = '22023', message = 'Invalid packed measurements';
  end if;
  perform set_config('app.package_profile_write', 'allowed', true);
  if p_variant_id is null then
    update public.products set specs = jsonb_set(coalesce(specs, '{}'), array[p_kind], p_profile) where id = p_product_id;
  else
    if p_kind <> 'shipping' then raise exception using errcode = '22023', message = 'Variant profile must describe the packaged product'; end if;
    select shipping into before_profile from public.product_variants where id = p_variant_id and product_id = p_product_id for update;
    if not found then raise exception using errcode = 'PT404', message = 'Canonical variant not found'; end if;
    update public.product_variants set shipping = p_profile, weight_grams = (p_profile->>'weight_grams')::integer, updated_at = now()
      where id = p_variant_id and product_id = p_product_id;
  end if;
  perform set_config('app.package_profile_write', coalesce(previous_mode, ''), true);
  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, before_state, after_state)
  values (p_actor, p_actor, 'CATALOG_MANAGER', 'PACKAGE_PROFILE_SAVED', 'product', p_product_id,
    public.staff_package_state(p_kind, p_variant_id, before_profile), public.staff_package_state(p_kind, p_variant_id, p_profile));
  return true;
end;
$$;

create or replace function public.transition_return_request(p_rma_id text,p_status text,p_notes text,p_actor text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  saved public.return_requests;
  before_case public.return_requests;
  order_id text;
begin
  select r.order_id into order_id from public.return_requests r where r.id = p_rma_id;
  perform 1 from public.orders where id = order_id for update;
  select * into before_case from public.return_requests where id = p_rma_id for update;
  if not found then raise exception using errcode = 'PT404', message = 'Return request not found'; end if;
  if p_status is null or not (p_status = before_case.status
    or (before_case.status = 'requested' and p_status in ('approved', 'rejected'))
    or (before_case.status = 'approved' and p_status in ('item_received', 'rejected'))
    or (before_case.status = 'item_received' and p_status = 'inspected')
    or (before_case.status = 'inspected' and p_status = 'completed')) then
    raise exception using errcode = 'PT409', message = 'Invalid return status transition';
  end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception using errcode = '22023', message = 'Return notes too long'; end if;
  update public.return_requests set status = p_status, admin_notes = coalesce(p_notes, admin_notes), handled_by = p_actor,
    inspected_at = case when p_status = 'inspected' then coalesce(inspected_at, now()) else inspected_at end,
    resolved_at = case when p_status in ('completed', 'rejected') then coalesce(resolved_at, now()) else resolved_at end
    where id = before_case.id returning * into saved;
  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, before_state, after_state)
  values (p_actor, p_actor, 'ADMIN', 'RMA_STATUS_UPDATED', 'rma', saved.id, jsonb_build_object('status', before_case.status),
    jsonb_build_object('status', saved.status, 'notes_changed', before_case.admin_notes is distinct from saved.admin_notes));
  return to_jsonb(saved);
end;
$$;

create function public.write_staff_catalog(p_entity text, p_operation text, p_id text, p_patch jsonb, p_stock jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor_id text := nullif(current_setting('app.staff_audit_actor', true), '')::jsonb->>'id';
  table_name text;
  editable text[];
  columns text;
  column_values text;
  before_row jsonb;
  after_row jsonb;
  changed text[];
begin
  case p_entity
    when 'product' then
      table_name := 'products';
      editable := array['sku','barcode','name','slug','brand','description','category_id','category_slug','retail_price',
        'sale_price','cost_price','images','specs','warranty_months','is_active','pc_builder_slot','created_at','variations'];
    when 'promotion' then
      table_name := 'promotions';
      editable := array['code','title','description','discount_type','discount_value','min_spend','max_discount','is_active',
        'start_date','end_date','starts_at','ends_at','usage_count','usage_limit','max_global_uses','max_uses_per_user',
        'total_discount_given','eligible_categories','eligible_product_ids','buy_x_get_y','created_at','updated_at'];
    when 'banner' then
      table_name := 'promotional_banners';
      editable := array['type','title','highlight','description','badge','badge_type','cta_text','cta_link','secondary_cta_text',
        'secondary_cta_link','image_url','hide_overlay','perk','bg_gradient','tag_color','is_active','display_order','created_at'];
    else raise exception using errcode = '22023', message = 'Unknown catalog entity.';
  end case;

  if actor_id is null or p_operation is null or p_operation not in ('create','update','delete')
    or jsonb_typeof(p_patch) is distinct from 'object'
    or exists (select 1 from jsonb_object_keys(p_patch) key where not (key = any(editable))) then
    raise exception using errcode = '22023', message = 'Invalid catalog change.';
  end if;

  if p_operation <> 'create' then
    execute format('select to_jsonb(t) from public.%I t where id = $1 for update', table_name) into before_row using p_id;
    if before_row is null then return null; end if;
  end if;

  if p_operation = 'delete' then
    execute format('delete from public.%I where id = $1', table_name) using p_id;
  else
    if p_entity = 'product' and (p_patch ? 'specs' or p_patch ? 'variations') then
      p_patch := (p_patch - 'specs' - 'variations') || jsonb_build_object('specs',
        coalesce(nullif(before_row->'specs', 'null'), '{}'::jsonb) ||
        coalesce(nullif(p_patch->'specs', 'null'), '{}'::jsonb) ||
        case when p_patch ? 'variations' then jsonb_build_object('variations', p_patch->'variations') else '{}'::jsonb end);
    end if;

    if p_operation = 'create' then p_patch := p_patch || jsonb_build_object('id', p_id); end if;
    select string_agg(format('%I', key), ', ' order by key),
           string_agg(format('patch.%I', key), ', ' order by key)
      into columns, column_values from jsonb_object_keys(p_patch) key;

    if p_operation = 'create' then
      execute format('insert into public.%1$I as t (%2$s) select %3$s from jsonb_populate_record(null::public.%1$I,$1) patch returning to_jsonb(t)',
        table_name, columns, column_values) into after_row using p_patch;
    elsif columns is null then
      return before_row;
    else
      select string_agg(format('%1$I = patch.%1$I', key), ', ' order by key)
        into column_values from jsonb_object_keys(p_patch) key;
      execute format('update public.%1$I as t set %2$s from jsonb_populate_record(null::public.%1$I,$1) patch where t.id = $2 returning to_jsonb(t)',
        table_name, column_values) into after_row using p_patch, p_id;
    end if;
  end if;

  if p_stock is not null and p_stock <> 'null'::jsonb then
    if p_entity <> 'product' or p_operation <> 'create' or p_stock->>'productId' is distinct from p_id then
      raise exception using errcode = '22023', message = 'Invalid initial stock.';
    end if;
    perform public.adjust_staff_inventory(p_stock, current_setting('app.staff_audit_actor')::jsonb);
  end if;

  select coalesce(array_agg(key order by key), '{}') into changed from jsonb_object_keys(p_patch) key
  where key <> 'updated_at' and (before_row->key) is distinct from (after_row->key);
  if p_operation <> 'update' or cardinality(changed) > 0 then
    insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, before_state, after_state, changed_fields)
    values (actor_id, actor_id, 'ADMIN', upper(p_entity || '_' || case p_operation when 'delete' then 'deleted' when 'create' then 'created' else 'updated' end),
      p_entity, p_id,
      case when p_operation = 'update' then (select jsonb_object_agg(key, value) from jsonb_each(before_row) where key = any(changed)) else before_row end,
      case when p_operation = 'update' then (select jsonb_object_agg(key, value) from jsonb_each(after_row) where key = any(changed)) else after_row end,
      case when p_operation = 'update' then changed else array[]::text[] end);
  end if;
  return coalesce(after_row, before_row);
end;
$$;

create function public.save_staff_homepage(p_input jsonb, p_defaults jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor_id text := nullif(current_setting('app.staff_audit_actor', true), '')::jsonb->>'id';
  previous public.storefront_settings;
  saved public.storefront_settings;
  changed text[];
begin
  insert into public.storefront_settings(id, modules, custom_pc_hero, featured_prebuilt_ids)
  values ('homepage', p_defaults->'modules', p_defaults->'customPcHero',
    array(select jsonb_array_elements_text(p_defaults->'featuredPrebuiltIds')))
  on conflict (id) do nothing;
  select * into previous from public.storefront_settings where id = 'homepage' for update;
  saved := previous;
  saved.modules := coalesce(p_input->'modules', previous.modules);
  saved.custom_pc_hero := previous.custom_pc_hero || coalesce(p_input->'customPcHero', '{}'::jsonb);
  if p_input ? 'featuredPrebuiltIds' then
    saved.featured_prebuilt_ids := array(select jsonb_array_elements_text(p_input->'featuredPrebuiltIds'));
  end if;
  changed := array_remove(array[
    case when saved.custom_pc_hero is distinct from previous.custom_pc_hero then 'customPcHero' end,
    case when saved.featured_prebuilt_ids is distinct from previous.featured_prebuilt_ids then 'featuredPrebuiltIds' end,
    case when saved.modules is distinct from previous.modules then 'modules' end
  ], null);
  if cardinality(changed) > 0 then
    update public.storefront_settings set modules = saved.modules, custom_pc_hero = saved.custom_pc_hero,
      featured_prebuilt_ids = saved.featured_prebuilt_ids, updated_at = now() where id = 'homepage';
    insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, before_state, after_state, changed_fields)
    values (actor_id, actor_id, 'ADMIN', 'HOMEPAGE_LAYOUT_UPDATED', 'storefront', 'homepage',
      jsonb_build_object('enabled_modules', jsonb_array_length(jsonb_path_query_array(previous.modules, '$[*] ? (@.enabled == true)')),
        'featured_systems', cardinality(previous.featured_prebuilt_ids)),
      jsonb_build_object('enabled_modules', jsonb_array_length(jsonb_path_query_array(saved.modules, '$[*] ? (@.enabled == true)')),
        'featured_systems', cardinality(saved.featured_prebuilt_ids)), changed);
  end if;
  return jsonb_build_object('modules', saved.modules, 'customPcHero', saved.custom_pc_hero, 'featuredPrebuiltIds', saved.featured_prebuilt_ids);
end;
$$;

create function public.run_staff_audit_command(p_command text, p_args jsonb, p_actor jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id text := p_actor->>'id';
  previous_actor text := current_setting('app.staff_audit_actor', true);
  result jsonb;
begin
  if nullif(actor_id, '') is null or nullif(p_actor->>'name', '') is null
    or coalesce(p_actor->>'role', '') not in ('SUPER_ADMIN','CATALOG_MANAGER','FULFILLMENT_OPERATOR','SUPPORT_AGENT') then
    raise exception using errcode = '22023', message = 'Invalid staff audit identity.';
  end if;
  perform set_config('app.staff_audit_actor', p_actor::text, true);
  case p_command
    when 'write_staff_catalog' then
      result := public.write_staff_catalog(p_args->>'p_entity', p_args->>'p_operation', p_args->>'p_id', p_args->'p_patch', p_args->'p_stock');
    when 'save_staff_homepage' then
      result := public.save_staff_homepage(p_args->'input', p_args->'defaults');
    when 'adjust_staff_inventory' then
      result := public.adjust_staff_inventory(p_args->'p_input', p_actor);
    when 'apply_staff_order_change' then
      result := public.apply_staff_order_change(p_args->>'p_order_id', p_args->'p_change', p_actor);
    when 'save_package_profile' then
      result := to_jsonb(public.save_package_profile(p_args->>'p_product_id', p_args->>'p_variant_id', p_args->>'p_kind', p_args->'p_profile', actor_id));
    when 'prepare_shipping_dispatch' then
      result := public.prepare_shipping_dispatch(p_args->>'p_order_id', p_args->'p_request', p_args->>'p_environment', actor_id);
    when 'prepare_parcel_dispatch' then
      result := public.prepare_parcel_dispatch(p_args->>'p_order_id', p_args->>'p_key', p_args->>'p_fingerprint', p_args->'p_items', p_args->'p_request', p_args->>'p_environment', actor_id);
    when 'prepare_refund' then
      result := public.prepare_refund(p_args->>'p_key', p_args->>'p_fingerprint', p_args->'p_input', p_args->>'p_environment', actor_id, p_args->'p_verified');
    when 'create_return_request' then
      result := public.create_return_request(p_args->>'p_order_id', p_args->>'p_reason', p_args->>'p_notes',
        array(select jsonb_array_elements_text(p_args->'p_photos')));
    when 'transition_return_request' then
      result := public.transition_return_request(p_args->>'p_rma_id', p_args->>'p_status', p_args->>'p_notes', actor_id);
    when 'receive_return_items' then
      result := public.receive_return_items(p_args->>'p_key', p_args->>'p_fingerprint', p_args->'p_input', actor_id);
    else raise exception using errcode = '22023', message = 'Unknown staff audit command.';
  end case;
  perform set_config('app.staff_audit_actor', coalesce(previous_actor, ''), true);
  return result;
end;
$$;

revoke all on function public.staff_audit_state(text,jsonb) from public, anon, authenticated;
grant execute on function public.staff_audit_state(text,jsonb) to service_role;
revoke all on function public.prepare_staff_audit_entry(), public.write_staff_catalog(text,text,text,jsonb,jsonb), public.save_staff_homepage(jsonb,jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.run_staff_audit_command(text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.run_staff_audit_command(text,jsonb,jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261119120000_transactional_staff_audit');
alter function public.application_schema_health() rename to application_catalog_schema_health;
revoke all on function public.application_catalog_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_catalog_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261119120000_transactional_staff_audit')
    and exists (select 1 from pg_trigger where tgrelid = 'public.admin_audit_logs'::regclass
      and tgname = 'prepare_staff_audit_entry' and tgenabled in ('O', 'A'))
    and has_function_privilege('service_role', 'public.run_staff_audit_command(text,jsonb,jsonb)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.run_staff_audit_command(text,jsonb,jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.run_staff_audit_command(text,jsonb,jsonb)', 'EXECUTE');
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
