begin;

create table public.return_receipt_serials (
  order_item_serial_id uuid primary key references public.order_item_serials(id),
  receipt_item_id text not null references public.return_receipt_items(id)
);
create index return_receipt_serials_receipt_item_idx on public.return_receipt_serials(receipt_item_id);
alter table public.return_receipt_serials enable row level security;
revoke all on public.return_receipt_serials from public, anon, authenticated, service_role;

alter function public.receive_return_items(text,text,jsonb,text) rename to receive_return_items_before_serials;
create function public.receive_return_items(p_key text,p_fingerprint text,p_input jsonb,p_actor text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
  receipt_input jsonb := p_input;
  saved_receipt_id text;
  original_order public.orders%rowtype;
  item public.return_receipt_items%rowtype;
  serial_numbers jsonb;
  tracked boolean;
  pickup_confirmed boolean;
  count_matched integer;
  count_linked integer;
  verified integer := 0;
  matched_ids uuid[];
begin
  if jsonb_typeof(p_input->'items')='array' then
    select jsonb_set(p_input,'{items}',coalesce(jsonb_agg(value-'serial_numbers' order by ordinal),'[]'::jsonb))
    into receipt_input from jsonb_array_elements(p_input->'items') with ordinality x(value,ordinal);
  end if;
  -- This command locks the order and owns receipt, stock and audit writes.
  -- An error in serial verification rolls back everything in that command.
  result := public.receive_return_items_before_serials(p_key,p_fingerprint,receipt_input,p_actor);
  saved_receipt_id := result->'receipt'->>'id';
  if (result->>'replayed')::boolean then
    select count(*) into verified from public.return_receipt_serials verified_unit
    join public.return_receipt_items receipt_item on receipt_item.id=verified_unit.receipt_item_id
    where receipt_item.receipt_id=saved_receipt_id;
    return result || jsonb_build_object('verifiedSerialCount',verified);
  end if;

  select * into original_order from public.orders where id=result->'receipt'->>'order_id';
  pickup_confirmed := original_order.fulfillment_type='click_and_collect'
    and (original_order.status='collected' or exists (
      select 1 from public.admin_audit_logs
      where entity_type='order' and entity_id=original_order.id and action='ORDER_PICKUP_CONFIRMED'
    ));
  for item in select * from public.return_receipt_items where receipt_id=saved_receipt_id
  loop
    select serial_tracking_required into tracked from public.order_items where id=item.order_item_id;
    select x.value->'serial_numbers' into serial_numbers
      from jsonb_array_elements(p_input->'items') x where x.value->>'order_item_id'=item.order_item_id;
    if not tracked then
      if serial_numbers is not null and serial_numbers is distinct from '[]'::jsonb then
        raise exception using errcode='22023',message='This order line does not require serial numbers.';
      end if;
      continue;
    end if;
    if jsonb_typeof(serial_numbers) is distinct from 'array' then
      raise exception using errcode='22023',message='Enter one serial number per returned unit.';
    end if;
    if jsonb_array_length(serial_numbers)<>item.quantity or exists (
      select 1 from jsonb_array_elements(serial_numbers) x where jsonb_typeof(x.value)<>'string'
        or (btrim(x.value #>> '{}') collate "C") !~ '^[ -~]{1,128}$'
    ) or (
      select count(distinct upper(btrim(x.value #>> '{}') collate "C")) from jsonb_array_elements(serial_numbers) x
    )<>item.quantity then
      raise exception using errcode='22023',message='Enter one valid, distinct serial number per returned unit.';
    end if;

    select count(*),array_agg(s.id) into count_matched,matched_ids
    from public.order_item_serials s
    left join public.fulfillment_items a on a.id=s.fulfillment_item_id and a.order_item_id=s.order_item_id
    left join public.fulfillments f on f.id=a.fulfillment_id and f.order_id=original_order.id
    where s.order_id=original_order.id and s.order_item_id=item.order_item_id
      and upper(s.serial_number collate "C") in (
        select upper(btrim(value) collate "C") from jsonb_array_elements_text(serial_numbers)
      )
      and (pickup_confirmed or (original_order.fulfillment_type='delivery'
        and (f.shipped_at is not null or f.status in ('shipped','in_transit','delivered'))));
    if count_matched<>item.quantity then
      raise exception using errcode='PT409',message='A serial number does not match a unit shipped or collected for this order line.';
    end if;
    insert into public.return_receipt_serials(order_item_serial_id,receipt_item_id)
      select id,item.id from unnest(matched_ids) id on conflict (order_item_serial_id) do nothing;
    get diagnostics count_linked=row_count;
    if count_linked<>item.quantity then
      raise exception using errcode='PT409',message='A serial number has already been recorded on a return for this order.';
    end if;
    verified := verified + count_linked;
  end loop;
  return result || jsonb_build_object('verifiedSerialCount',verified);
end;
$$;
revoke all on function public.receive_return_items_before_serials(text,text,jsonb,text),
  public.receive_return_items(text,text,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.receive_return_items(text,text,jsonb,text) to service_role;

insert into public.application_schema_versions(version) values ('20261120130000_return_serial_verification');
alter function public.application_schema_health() rename to application_order_serial_schema_health;
revoke all on function public.application_order_serial_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path='' as $$
  select public.application_order_serial_schema_health()
    and exists (select 1 from public.application_schema_versions where version='20261120130000_return_serial_verification')
    and exists (select 1 from pg_class where oid='public.return_receipt_serials'::regclass and relrowsecurity)
    and not exists (
      select 1 from (values ('anon'),('authenticated'),('service_role')) caller(role)
      where has_table_privilege(caller.role,'public.return_receipt_serials','SELECT,INSERT,UPDATE,DELETE')
        or has_any_column_privilege(caller.role,'public.return_receipt_serials','SELECT,INSERT,UPDATE')
        or has_function_privilege(caller.role,'public.receive_return_items_before_serials(text,text,jsonb,text)','EXECUTE')
    );
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
