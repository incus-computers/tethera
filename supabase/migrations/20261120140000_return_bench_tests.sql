begin;

create table public.return_bench_tests (
  id uuid primary key,
  rma_id text not null references public.return_requests(id),
  order_id text not null references public.orders(id),
  order_item_id text not null references public.order_items(id),
  reported_fault text not null check (length(btrim(reported_fault)) between 1 and 1000),
  tests_performed text not null check (length(btrim(tests_performed)) between 1 and 2000),
  observations text not null check (length(btrim(observations)) between 1 and 3000),
  result text not null check (result in ('fault_confirmed','no_fault_found','inconclusive')),
  recorded_by text not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now()
);
create index return_bench_tests_order_idx on public.return_bench_tests(order_id,recorded_at,id);
alter table public.return_bench_tests enable row level security;
revoke all on public.return_bench_tests from public, anon, authenticated, service_role;
grant select on public.return_bench_tests to service_role;

create or replace function public.staff_audit_state(p_entity text, p_state jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select public.staff_audit_state_before_variants(p_entity,p_state) ||
    case when p_entity='product' and p_state ? 'variant_id' and jsonb_typeof(p_state->'revision') in ('string','null')
      then jsonb_build_object('revision',p_state->'revision') else '{}'::jsonb end ||
    case when p_entity='product' and jsonb_typeof(p_state->'serial_tracking_enabled')='boolean'
      then jsonb_build_object('serial_tracking_enabled',p_state->'serial_tracking_enabled') else '{}'::jsonb end ||
    case when p_entity='order' and jsonb_typeof(p_state->'serials_recorded')='number'
      then jsonb_build_object('serials_recorded',p_state->'serials_recorded') else '{}'::jsonb end ||
    case when p_entity='rma' and p_state->>'bench_result' in ('fault_confirmed','no_fault_found','inconclusive')
      and jsonb_typeof(p_state->'bench_test_id')='string' and jsonb_typeof(p_state->'order_item_id')='string'
      then jsonb_build_object('bench_test_id',p_state->'bench_test_id',
        'order_item_id',p_state->'order_item_id','bench_result',p_state->'bench_result') else '{}'::jsonb end;
$$;

create function public.record_return_bench_test(p_id uuid,p_test jsonb,p_actor jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id text := p_actor->>'id';
  actor_name text := p_actor->>'name';
  previous_actor text := current_setting('app.staff_audit_actor',true);
  rma public.return_requests%rowtype;
  saved public.return_bench_tests%rowtype;
  item_id text := p_test->>'order_item_id';
  fault text := btrim(p_test->>'reported_fault');
  tests text := btrim(p_test->>'tests_performed');
  findings text := btrim(p_test->>'observations');
  outcome text := p_test->>'result';
begin
  if coalesce(p_actor->>'role','') not in ('SUPER_ADMIN','FULFILLMENT_OPERATOR')
    or nullif(actor_id,'') is null or nullif(actor_name,'') is null then
    raise exception using errcode='42501',message='Return inspection permission required.';
  end if;
  if p_id is null or jsonb_typeof(p_test) is distinct from 'object'
    or exists (
      select 1 from (values ('rma_id'),('order_item_id'),('reported_fault'),('tests_performed'),('observations'),('result')) field(name)
      where jsonb_typeof(p_test->field.name) is distinct from 'string'
    )
    or coalesce(length(p_test->>'rma_id'),0) not between 1 and 150
    or coalesce(length(item_id),0) not between 1 and 150
    or coalesce(length(fault),0) not between 1 and 1000 or fault !~ '[^[:space:]]'
    or coalesce(length(tests),0) not between 1 and 2000 or tests !~ '[^[:space:]]'
    or coalesce(length(findings),0) not between 1 and 3000 or findings !~ '[^[:space:]]'
    or coalesce(outcome,'') not in ('fault_confirmed','no_fault_found','inconclusive') then
    raise exception using errcode='22023',message='Enter the item, reported fault, tests, observations and result.';
  end if;
  select * into rma from public.return_requests where id=p_test->>'rma_id' for update;
  if not found then raise exception using errcode='PT404',message='Return case not found.'; end if;
  select * into saved from public.return_bench_tests where id=p_id;
  if found then
    if (saved.rma_id,saved.order_item_id,saved.reported_fault,saved.tests_performed,saved.observations,saved.result,saved.recorded_by)
      is distinct from (rma.id,item_id,fault,tests,findings,outcome,actor_id) then
      raise exception using errcode='PT409',message='This bench test request conflicts with one already saved.';
    end if;
    return to_jsonb(saved);
  end if;
  if rma.status not in ('item_received','inspected') then
    raise exception using errcode='PT409',message='Bench tests can be recorded after the item is received and before the case is closed.';
  end if;
  if not exists (
    select 1 from public.order_items where id=item_id and order_id=rma.order_id and product_id is not null
  ) then raise exception using errcode='PT404',message='This item does not belong to the return order.'; end if;

  insert into public.return_bench_tests(id,rma_id,order_id,order_item_id,reported_fault,tests_performed,observations,result,recorded_by,recorded_by_name)
    values(p_id,rma.id,rma.order_id,item_id,fault,tests,findings,outcome,actor_id,actor_name)
    on conflict (id) do nothing returning * into saved;
  if not found then raise exception using errcode='PT409',message='This bench test request conflicts with one already saved.'; end if;

  perform set_config('app.staff_audit_actor',p_actor::text,true);
  insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,after_state,changed_fields)
    values(actor_id,actor_name,p_actor->>'role','RMA_BENCH_TEST_RECORDED','rma',rma.id,
      jsonb_build_object('bench_test_id',saved.id,'order_item_id',item_id,'bench_result',outcome),
      array['bench_test_id','order_item_id','bench_result']);
  perform set_config('app.staff_audit_actor',coalesce(previous_actor,''),true);
  return to_jsonb(saved);
end;
$$;
revoke all on function public.record_return_bench_test(uuid,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_return_bench_test(uuid,jsonb,jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261120140000_return_bench_tests');
alter function public.application_schema_health() rename to application_return_serial_schema_health;
revoke all on function public.application_return_serial_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path='' as $$
  select public.application_return_serial_schema_health()
    and exists (select 1 from public.application_schema_versions where version='20261120140000_return_bench_tests')
    and exists (select 1 from pg_class where oid='public.return_bench_tests'::regclass and relrowsecurity)
    and not exists (
      select 1 from (values ('anon'),('authenticated')) caller(role)
      where has_any_column_privilege(caller.role,'public.return_bench_tests','SELECT,INSERT,UPDATE')
        or has_table_privilege(caller.role,'public.return_bench_tests','DELETE')
        or has_function_privilege(caller.role,'public.record_return_bench_test(uuid,jsonb,jsonb)','EXECUTE')
    )
    and not has_any_column_privilege('service_role','public.return_bench_tests','INSERT,UPDATE')
    and not has_table_privilege('service_role','public.return_bench_tests','DELETE');
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
