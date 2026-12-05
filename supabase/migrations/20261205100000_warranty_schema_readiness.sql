begin;

do $$
begin
  if to_regprocedure('public.application_pre_warranty_schema_health()') is null then
    alter function public.application_schema_health() rename to application_pre_warranty_schema_health;
  end if;
end;
$$;
revoke all on function public.application_pre_warranty_schema_health() from public, anon, authenticated, service_role;

create or replace function public.application_schema_health() returns boolean
language sql security definer set search_path = '' as $$
  select public.application_pre_warranty_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261205100000_warranty_schema_readiness')
    and not exists (
      select 1
      from (values ('warranty_order_item_id', 'text'::regtype), ('warranty_quantity', 'integer'::regtype),
        ('warranty_expires_at', 'timestamp with time zone'::regtype)) required(column_name, column_type)
      where not exists (
        select 1 from pg_attribute attribute
        where attribute.attrelid = to_regclass('public.return_requests') and attribute.attname = required.column_name
          and attribute.atttypid = required.column_type and attribute.attnum > 0 and not attribute.attisdropped
          and has_column_privilege('service_role', attribute.attrelid, attribute.attnum, 'SELECT')
          and not has_column_privilege('anon', attribute.attrelid, attribute.attnum, 'SELECT')
          and not has_column_privilege('authenticated', attribute.attrelid, attribute.attnum, 'SELECT')
      )
    )
    and not exists (
      select 1 from (values
        (to_regprocedure('public.submit_warranty_claim(text,text,text,integer,text)')),
        (to_regprocedure('public.read_customer_warranty_items(text,integer,integer)'))
      ) required(routine)
      where routine is null
        or not has_function_privilege('service_role', routine, 'EXECUTE')
        or has_function_privilege('anon', routine, 'EXECUTE')
        or has_function_privilege('authenticated', routine, 'EXECUTE')
    );
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

insert into public.application_schema_versions(version)
values ('20261205100000_warranty_schema_readiness') on conflict (version) do nothing;

commit;
