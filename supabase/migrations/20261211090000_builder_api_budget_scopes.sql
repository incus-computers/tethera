begin;

create or replace function public.consume_api_budget(
  p_key text,
  p_scope text,
  p_limit integer,
  p_global_limit integer
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  bucket timestamptz := date_trunc('minute', clock_timestamp());
  g text;
  n text;
  c integer;
begin
  if p_key is null
    or p_key !~ '^[a-f0-9]{64}$'
    or p_scope is null
    or p_scope not in (
      'auth',
      'shipping',
      'invoice',
      'checkout',
      'webhooks',
      'internal',
      'build-read',
      'build-write',
      'bulk',
      'privacy',
      'read',
      'write'
    )
    or p_limit is null
    or p_limit not between 1 and 10000
    or p_global_limit is null
    or p_global_limit not between 1 and 10000
  then
    raise exception 'invalid_budget' using errcode = '22023';
  end if;

  g := 'global:' || p_scope || ':' || extract(epoch from bucket)::bigint::text;
  n := p_key || ':' || extract(epoch from bucket)::bigint::text;
  perform pg_advisory_xact_lock(hashtextextended(g, 0));

  insert into public.api_rate_budgets(key, attempts, expires_at)
  values (g, 1, bucket + interval '1 minute')
  on conflict (key) do update
    set attempts = least(public.api_rate_budgets.attempts + 1, p_global_limit + 1)
  returning attempts into c;
  if c > p_global_limit then
    return false;
  end if;

  insert into public.api_rate_budgets(key, attempts, expires_at)
  values (n, 1, bucket + interval '1 minute')
  on conflict (key) do update
    set attempts = least(public.api_rate_budgets.attempts + 1, p_limit + 1)
  returning attempts into c;
  return c <= p_limit;
end;
$$;

revoke all on function public.consume_api_budget(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_api_budget(text, text, integer, integer) to service_role;

insert into public.application_schema_versions(version)
values ('20261211090000_builder_api_budget_scopes')
on conflict (version) do nothing;

commit;
