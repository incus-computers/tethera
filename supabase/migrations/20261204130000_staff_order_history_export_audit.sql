begin;

do $$
begin
  if to_regprocedure('public.staff_audit_state_before_order_exports(text,jsonb)') is null then
    alter function public.staff_audit_state(text,jsonb) rename to staff_audit_state_before_order_exports;
  end if;
end;
$$;

create or replace function public.staff_audit_state(p_entity text, p_state jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case
    when p_entity is distinct from 'order_history_export' then public.staff_audit_state_before_order_exports(p_entity, p_state)
    when jsonb_typeof(p_state) is distinct from 'object' then null
    else coalesce((
      select jsonb_object_agg(key, value) from jsonb_each(p_state)
      where key in ('period', 'from', 'to', 'start_at', 'end_before', 'scope', 'batch', 'row_count')
        and jsonb_typeof(value) in ('string', 'number', 'boolean', 'null')
    ), '{}'::jsonb) || case when jsonb_typeof(p_state->'order_ids') = 'array' then
      case when jsonb_array_length(p_state->'order_ids') <= 500 and not exists (
        select 1 from jsonb_array_elements(p_state->'order_ids') as ids(value)
        where jsonb_typeof(value) <> 'string' or value = '""'::jsonb
      ) then jsonb_build_object('order_ids', p_state->'order_ids') else '{}'::jsonb end
    else '{}'::jsonb end
  end;
$$;

revoke all on function public.staff_audit_state(text,jsonb), public.staff_audit_state_before_order_exports(text,jsonb)
  from public, anon, authenticated;
grant execute on function public.staff_audit_state(text,jsonb), public.staff_audit_state_before_order_exports(text,jsonb)
  to service_role;

insert into public.application_schema_versions(version)
values ('20261204130000_staff_order_history_export_audit') on conflict (version) do nothing;

commit;
