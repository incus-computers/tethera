begin;

alter table public.products add column serial_tracking_enabled boolean not null default false;
alter table public.order_items add column serial_tracking_required boolean not null default false;

create table public.order_item_serials (
  id uuid primary key default gen_random_uuid(),
  order_id text not null,
  order_item_id text not null references public.order_items(id) on delete cascade,
  product_key text not null,
  unit_position integer not null check (unit_position > 0),
  serial_number text not null check (serial_number = btrim(serial_number) and serial_number collate "C" ~ '^[ -~]{1,128}$'),
  fulfillment_item_id text references public.fulfillment_items(id) on delete set null,
  unique (order_item_id, unit_position)
);
create unique index order_item_serials_order_product_number
  on public.order_item_serials(order_id, product_key, upper(serial_number collate "C"));
create index order_item_serials_fulfillment_item_idx on public.order_item_serials(fulfillment_item_id);
alter table public.order_item_serials enable row level security;
revoke all on public.order_item_serials from public, anon, authenticated, service_role;
grant select on public.order_item_serials to service_role;
revoke select (serial_tracking_enabled) on public.products from public, anon, authenticated;
revoke select (serial_tracking_required) on public.order_items from public, anon, authenticated;

create function public.snapshot_order_serial_tracking()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op='UPDATE' then
    new.serial_tracking_required := old.serial_tracking_required;
    return new;
  end if;
  select coalesce((select serial_tracking_enabled from public.products where id = new.product_id),false)
    into new.serial_tracking_required;
  return new;
end;
$$;
create trigger order_item_serial_tracking_snapshot before insert or update of serial_tracking_required on public.order_items
  for each row execute function public.snapshot_order_serial_tracking();

alter function public.write_staff_catalog(text,text,text,jsonb,jsonb) rename to write_staff_catalog_before_serials;
create function public.write_staff_catalog(p_entity text, p_operation text, p_id text, p_patch jsonb, p_stock jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  saved jsonb;
  actor jsonb := nullif(current_setting('app.staff_audit_actor',true),'')::jsonb;
  previous boolean;
  enabled boolean;
begin
  if p_entity <> 'product' or p_operation not in ('create','update') or not (p_patch ? 'serial_tracking_enabled') then
    return public.write_staff_catalog_before_serials(p_entity,p_operation,p_id,p_patch,p_stock);
  end if;
  if jsonb_typeof(p_patch->'serial_tracking_enabled') is distinct from 'boolean'
    or coalesce(actor->>'role','') not in ('SUPER_ADMIN','CATALOG_MANAGER') then
    raise exception using errcode='22023',message='Choose whether to enable serial number tracking.';
  end if;
  saved := public.write_staff_catalog_before_serials(p_entity,p_operation,p_id,p_patch-'serial_tracking_enabled',p_stock);
  if saved is null then return null; end if;
  previous := (saved->>'serial_tracking_enabled')::boolean;
  enabled := (p_patch->>'serial_tracking_enabled')::boolean;
  if previous is distinct from enabled then
    update public.products p set serial_tracking_enabled=enabled where p.id=p_id returning to_jsonb(p) into saved;
    insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,before_state,after_state,changed_fields)
    values(actor->>'id',actor->>'name',actor->>'role','PRODUCT_SERIAL_TRACKING_UPDATED','product',p_id,
      jsonb_build_object('serial_tracking_enabled',previous),jsonb_build_object('serial_tracking_enabled',enabled),array['serial_tracking_enabled']);
  end if;
  return saved;
end;
$$;

create or replace function public.staff_audit_state(p_entity text, p_state jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select public.staff_audit_state_before_variants(p_entity,p_state) ||
    case when p_entity='product' and p_state ? 'variant_id' and jsonb_typeof(p_state->'revision') in ('string','null')
      then jsonb_build_object('revision',p_state->'revision') else '{}'::jsonb end ||
    case when p_entity='product' and jsonb_typeof(p_state->'serial_tracking_enabled')='boolean'
      then jsonb_build_object('serial_tracking_enabled',p_state->'serial_tracking_enabled') else '{}'::jsonb end ||
    case when p_entity='order' and jsonb_typeof(p_state->'serials_recorded')='number'
      then jsonb_build_object('serials_recorded',p_state->'serials_recorded') else '{}'::jsonb end;
$$;

create function public.record_order_line_serials(p_order_id text, p_line_id text, p_serials jsonb, p_expected jsonb, p_actor jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target public.orders%rowtype;
  line public.order_items%rowtype;
  pending jsonb;
  assigned integer;
  position_offset integer;
  scope text;
begin
  if coalesce(p_actor->>'role','') not in ('SUPER_ADMIN','FULFILLMENT_OPERATOR') or nullif(p_actor->>'id','') is null then
    raise exception using errcode='42501',message='Fulfillment permission required.';
  end if;
  perform set_config('app.staff_audit_actor',p_actor::text,true);
  select * into target from public.orders where id=p_order_id for update;
  if not found then raise exception using errcode='PT404',message='Order not found.'; end if;
  select * into line from public.order_items where id=p_line_id and order_id=target.id;
  if not found or not line.serial_tracking_required then
    raise exception using errcode='PT404',message='Tracked order line not found.';
  end if;
  if not (target.paid_at is not null and target.status not in ('collected','finished','cancelled','refunded')) then
    raise exception using errcode='PT409',message='Serial numbers can only be edited on an open, paid order.';
  end if;
  if jsonb_typeof(p_serials) is distinct from 'array' or jsonb_typeof(p_expected) is distinct from 'array' then
    raise exception using errcode='22023',message='Enter one serial number per unit.';
  end if;
  if greatest(jsonb_array_length(p_serials),jsonb_array_length(p_expected)) > 100 or exists (
    select 1 from jsonb_array_elements(p_serials) value
    where jsonb_typeof(value) <> 'string' or value #>> '{}' is distinct from btrim(value #>> '{}') or
      (value #>> '{}') collate "C" !~ '^[ -~]{1,128}$'
  ) then raise exception using errcode='22023',message='Enter one valid serial number per unit, up to 128 characters each.'; end if;

  select coalesce(jsonb_agg(serial_number order by unit_position) filter (where fulfillment_item_id is null),'[]'),
    count(*) filter (where fulfillment_item_id is not null),
    coalesce(max(unit_position) filter (where fulfillment_item_id is not null),0)
    into pending,assigned,position_offset from public.order_item_serials where order_item_id=line.id;
  if p_expected is distinct from pending then
    raise exception using errcode='PT409',message='Serial numbers have changed. Reload the order before saving.';
  end if;
  if p_serials = pending then return true; end if;
  if jsonb_array_length(p_serials)+assigned > line.quantity then
    raise exception using errcode='PT409',message='The serial count exceeds the remaining ordered quantity.';
  end if;
  scope := coalesce(line.product_id,(select product_key from public.order_item_serials where order_item_id=line.id limit 1),line.sku_snapshot,line.id);
  delete from public.order_item_serials where order_item_id=line.id and fulfillment_item_id is null;
  insert into public.order_item_serials(order_id,order_item_id,product_key,unit_position,serial_number)
    select target.id,line.id,scope,position_offset+ordinal,value
    from jsonb_array_elements_text(p_serials) with ordinality scan(value,ordinal);
  insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,before_state,after_state,changed_fields)
    values(p_actor->>'id',p_actor->>'name',p_actor->>'role','ORDER_SERIALS_RECORDED','order',target.id,
      jsonb_build_object('serials_recorded',jsonb_array_length(pending)+assigned),
      jsonb_build_object('serials_recorded',jsonb_array_length(p_serials)+assigned),array['serials_recorded']);
  return true;
exception when unique_violation then
  raise exception using errcode='PT409',message='A serial number is already recorded for this product on this order.';
end;
$$;

create function public.assign_fulfillment_serials()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  line public.order_items%rowtype;
  assigned integer;
begin
  select * into line from public.order_items where id=new.order_item_id;
  if not found or not line.serial_tracking_required then return new; end if;
  if not exists (select 1 from public.fulfillments where id=new.fulfillment_id and order_id=line.order_id) then
    raise exception using errcode='PT409',message='The tracked line does not belong to this shipment.';
  end if;
  perform 1 from public.orders where id=line.order_id for update;
  update public.order_item_serials set fulfillment_item_id=new.id where id in (
    select id from public.order_item_serials where order_item_id=line.id and fulfillment_item_id is null
    order by unit_position limit new.quantity
  );
  get diagnostics assigned = row_count;
  if assigned <> new.quantity then
    raise exception using errcode='PT409',message='Record one serial number per tracked unit on the order before booking this shipment.';
  end if;
  return new;
end;
$$;
create trigger assign_order_serials after insert on public.fulfillment_items
  for each row execute function public.assign_fulfillment_serials();

create function public.check_pickup_serials()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status='collected' and old.status is distinct from new.status and new.fulfillment_type='click_and_collect'
    and exists (
      select 1 from public.order_items l where l.order_id=new.id and l.serial_tracking_required
      and l.quantity <> (select count(*) from public.order_item_serials s where s.order_item_id=l.id)
    ) then raise exception using errcode='PT409',message='Record every tracked unit serial number on the order before confirming pickup.'; end if;
  return new;
end;
$$;
create trigger check_order_pickup_serials before update of status on public.orders
  for each row execute function public.check_pickup_serials();

revoke all on function public.write_staff_catalog(text,text,text,jsonb,jsonb),
  public.write_staff_catalog_before_serials(text,text,text,jsonb,jsonb), public.snapshot_order_serial_tracking(),
  public.assign_fulfillment_serials(), public.check_pickup_serials(),
  public.record_order_line_serials(text,text,jsonb,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_order_line_serials(text,text,jsonb,jsonb,jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261120120000_order_serial_tracking');
alter function public.application_schema_health() rename to application_hardware_catalog_schema_health;
revoke all on function public.application_hardware_catalog_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_hardware_catalog_schema_health()
    and exists (select 1 from public.application_schema_versions where version='20261120120000_order_serial_tracking')
    and exists (select 1 from pg_class where oid='public.order_item_serials'::regclass and relrowsecurity)
    and not exists (
      select 1 from (values
        ('public.order_items'::regclass,'order_item_serial_tracking_snapshot'),
        ('public.fulfillment_items'::regclass,'assign_order_serials'),
        ('public.orders'::regclass,'check_order_pickup_serials')
      ) required(relation,name)
      where not exists (select 1 from pg_trigger where tgrelid=required.relation and tgname=required.name and tgenabled in ('O','A'))
    )
    and not exists (
      select 1 from (values ('anon'),('authenticated')) caller(role)
      where has_any_column_privilege(caller.role,'public.order_item_serials','SELECT')
        or has_function_privilege(caller.role,'public.record_order_line_serials(text,text,jsonb,jsonb,jsonb)','EXECUTE')
    )
    and not has_table_privilege('service_role','public.order_item_serials','INSERT,UPDATE,DELETE');
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
