begin;

create table public.return_decisions (
  id uuid primary key,
  rma_id text not null references public.return_requests(id),
  order_id text not null references public.orders(id),
  outcome text not null check (outcome in ('repair','replacement','refund','rejection')),
  reason text not null check (length(reason) between 1 and 2000 and reason ~ '[^[:space:]]'),
  bench_test_ids uuid[] not null check (cardinality(bench_test_ids) between 1 and 100),
  supersedes_id uuid references public.return_decisions(id),
  revision integer not null check (revision > 0),
  recorded_by text not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now(),
  unique (rma_id,revision)
);
create index return_decisions_order_idx on public.return_decisions(order_id,recorded_at desc,id);
alter table public.return_decisions enable row level security;
revoke all on public.return_decisions from public, anon, authenticated, service_role;
grant select on public.return_decisions to service_role;

alter function public.staff_audit_state(text,jsonb) rename to staff_audit_state_before_decisions;
create function public.staff_audit_state(p_entity text,p_state jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select public.staff_audit_state_before_decisions(p_entity,p_state) ||
    case when p_entity='rma'
      and jsonb_typeof(p_state->'decision_id')='string'
      and jsonb_typeof(p_state->'bench_test_count')='number'
      and p_state->>'decision_outcome' in ('repair','replacement','refund','rejection')
      then jsonb_build_object('decision_id',p_state->'decision_id','decision_outcome',p_state->'decision_outcome',
        'bench_test_count',p_state->'bench_test_count') else '{}'::jsonb end;
$$;
revoke all on function public.staff_audit_state(text,jsonb), public.staff_audit_state_before_decisions(text,jsonb)
  from public, anon, authenticated;
grant execute on function public.staff_audit_state(text,jsonb), public.staff_audit_state_before_decisions(text,jsonb) to service_role;

create function public.record_return_decision(p_id uuid,p_decision jsonb,p_actor jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id text := p_actor->>'id';
  actor_name text := p_actor->>'name';
  previous_actor text := current_setting('app.staff_audit_actor',true);
  rma public.return_requests%rowtype;
  current_decision public.return_decisions%rowtype;
  saved public.return_decisions%rowtype;
  chosen_outcome text := p_decision->>'outcome';
  explanation text := btrim(p_decision->>'reason');
  previous_id uuid;
  evidence uuid[];
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if p_actor->>'role' is distinct from 'SUPER_ADMIN'
    or nullif(actor_id,'') is null or nullif(actor_name,'') is null then
    raise exception using errcode='42501',message='Permission to record return decisions is required.';
  end if;
  if p_id is null or jsonb_typeof(p_decision) is distinct from 'object'
    or jsonb_typeof(p_decision->'rma_id') is distinct from 'string'
    or length(p_decision->>'rma_id') not between 1 and 150
    or jsonb_typeof(p_decision->'reason') is distinct from 'string'
    or length(explanation) not between 1 and 2000 or explanation !~ '[^[:space:]]'
    or coalesce(chosen_outcome,'') not in ('repair','replacement','refund','rejection')
    or jsonb_typeof(p_decision->'bench_test_ids') is distinct from 'array'
    or not (p_decision ? 'expected_decision_id') then
    raise exception using errcode='22023',message='Choose an outcome, enter a reason and select supporting bench tests.';
  end if;
  if p_decision->>'expected_decision_id' is not null then
    if (p_decision->>'expected_decision_id') !~* uuid_pattern then
      raise exception using errcode='22023',message='Invalid previous return decision.';
    end if;
    previous_id := (p_decision->>'expected_decision_id')::uuid;
  end if;
  if jsonb_array_length(p_decision->'bench_test_ids') not between 1 and 100 or exists (
    select 1 from jsonb_array_elements(p_decision->'bench_test_ids') x(value)
    where jsonb_typeof(x.value)<>'string' or (x.value #>> '{}') !~* uuid_pattern
  ) then
    raise exception using errcode='22023',message='Select supporting bench tests from this return case.';
  end if;
  select array_agg(distinct value::uuid order by value::uuid) into evidence
    from jsonb_array_elements_text(p_decision->'bench_test_ids') x(value);

  select * into rma from public.return_requests where id=p_decision->>'rma_id' for update;
  if not found then raise exception using errcode='PT404',message='Return case not found.'; end if;
  select * into saved from public.return_decisions where id=p_id;
  if found then
    if (saved.rma_id,saved.outcome,saved.reason,saved.bench_test_ids,saved.supersedes_id,saved.recorded_by)
      is distinct from (rma.id,chosen_outcome,explanation,evidence,previous_id,actor_id) then
      raise exception using errcode='PT409',message='This decision request conflicts with one already saved.';
    end if;
    return to_jsonb(saved);
  end if;
  if rma.status <> 'inspected' then
    raise exception using errcode='PT409',message='Record the decision after inspection and before closing this return case.';
  end if;
  select * into current_decision from public.return_decisions
    where rma_id=rma.id order by revision desc limit 1;
  if current_decision.id is distinct from previous_id then
    raise exception using errcode='PT409',message='The return decision has changed. Reload the case before recording a revision.';
  end if;
  if (select count(*) from public.return_bench_tests where rma_id=rma.id and order_id=rma.order_id and id=any(evidence))
    <> cardinality(evidence) then
    raise exception using errcode='PT409',message='Every supporting bench test must belong to this return case.';
  end if;

  insert into public.return_decisions(id,rma_id,order_id,outcome,reason,bench_test_ids,supersedes_id,revision,recorded_by,recorded_by_name)
    values(p_id,rma.id,rma.order_id,chosen_outcome,explanation,evidence,previous_id,coalesce(current_decision.revision,0)+1,actor_id,actor_name)
    on conflict (id) do nothing returning * into saved;
  if not found then raise exception using errcode='PT409',message='This decision request conflicts with one already saved.'; end if;

  perform set_config('app.staff_audit_actor',p_actor::text,true);
  insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,before_state,after_state,changed_fields)
    values(actor_id,actor_name,p_actor->>'role','RMA_DECISION_RECORDED','rma',rma.id,
      case when current_decision.id is not null then jsonb_build_object('decision_id',current_decision.id,
        'decision_outcome',current_decision.outcome,'bench_test_count',cardinality(current_decision.bench_test_ids)) end,
      jsonb_build_object('decision_id',saved.id,'decision_outcome',saved.outcome,'bench_test_count',cardinality(evidence)),
      array['decision_id','decision_outcome','bench_test_count']);
  perform set_config('app.staff_audit_actor',coalesce(previous_actor,''),true);
  return to_jsonb(saved);
end;
$$;
revoke all on function public.record_return_decision(uuid,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_return_decision(uuid,jsonb,jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261120150000_return_decisions');
alter function public.application_schema_health() rename to application_return_bench_schema_health;
revoke all on function public.application_return_bench_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path='' as $$
  select public.application_return_bench_schema_health()
    and exists (select 1 from public.application_schema_versions where version='20261120150000_return_decisions')
    and exists (select 1 from pg_class where oid='public.return_decisions'::regclass and relrowsecurity)
    and not exists (
      select 1 from (values ('anon'),('authenticated')) caller(role)
      where has_any_column_privilege(caller.role,'public.return_decisions','SELECT,INSERT,UPDATE')
        or has_table_privilege(caller.role,'public.return_decisions','DELETE')
        or has_function_privilege(caller.role,'public.record_return_decision(uuid,jsonb,jsonb)','EXECUTE')
    )
    and not has_any_column_privilege('service_role','public.return_decisions','INSERT,UPDATE')
    and not has_table_privilege('service_role','public.return_decisions','DELETE');
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
