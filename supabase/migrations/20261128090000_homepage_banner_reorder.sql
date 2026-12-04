begin;

create function public.reorder_staff_banners(p_previous_ids text[], p_ordered_ids text[], p_actor jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  current_ids text[];
  banner_id text;
  position integer;
  previous_actor text := current_setting('app.staff_audit_actor', true);
begin
  if nullif(p_actor->>'id', '') is null or nullif(p_actor->>'name', '') is null
    or coalesce(p_actor->>'role', '') <> 'SUPER_ADMIN'
    or coalesce(cardinality(p_ordered_ids), 0) not between 1 and 1000
    or (select count(distinct id) from unnest(p_ordered_ids) as ids(id)) <> cardinality(p_ordered_ids)
    or cardinality(p_previous_ids) is distinct from cardinality(p_ordered_ids)
    or not (p_ordered_ids @> p_previous_ids) then
    raise exception using errcode = '22023', message = 'Invalid banner order.';
  end if;

  lock table public.promotional_banners in share row exclusive mode;
  select array_agg(id order by display_order, id collate "C") into current_ids
    from public.promotional_banners;
  if current_ids is distinct from p_previous_ids then
    raise exception using errcode = 'PT409', message = 'Banner order changed.';
  end if;

  perform set_config('app.staff_audit_actor', p_actor::text, true);
  for banner_id, position in
    select ids.id, ids.ordinality::integer
      from unnest(p_ordered_ids) with ordinality as ids(id, ordinality)
      join public.promotional_banners banner on banner.id = ids.id
      where banner.display_order is distinct from ids.ordinality::integer
  loop
    perform public.write_staff_catalog('banner', 'update', banner_id, jsonb_build_object('display_order', position), null);
  end loop;
  perform set_config('app.staff_audit_actor', coalesce(previous_actor, ''), true);
end;
$$;

revoke all on function public.reorder_staff_banners(text[], text[], jsonb) from public, anon, authenticated;
grant execute on function public.reorder_staff_banners(text[], text[], jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261128090000_homepage_banner_reorder');

commit;
