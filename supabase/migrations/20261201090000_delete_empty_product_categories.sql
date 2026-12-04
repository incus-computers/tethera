begin;

alter function public.staff_audit_state(text, jsonb) rename to staff_audit_state_before_categories;
create function public.staff_audit_state(p_entity text, p_state jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case when p_entity = 'category' and jsonb_typeof(p_state) = 'object' then coalesce((
    select jsonb_object_agg(key, value) from jsonb_each(p_state)
    where key in ('name', 'slug') and jsonb_typeof(value) = 'string'
  ), '{}'::jsonb) else public.staff_audit_state_before_categories(p_entity, p_state) end;
$$;
revoke all on function public.staff_audit_state(text, jsonb), public.staff_audit_state_before_categories(text, jsonb) from public, anon, authenticated;
grant execute on function public.staff_audit_state(text, jsonb), public.staff_audit_state_before_categories(text, jsonb) to service_role;

create function public.delete_staff_product_category(p_slug text, p_actor jsonb)
returns text
language plpgsql security invoker set search_path = ''
as $$
declare
  target public.categories%rowtype;
begin
  if nullif(p_actor->>'id', '') is null or nullif(p_actor->>'name', '') is null
     or coalesce(p_actor->>'role', '') not in ('SUPER_ADMIN', 'CATALOG_MANAGER') then
    raise exception using errcode = '42501', message = 'Catalog deletion permission required.';
  end if;

  -- This lock serializes deletion with assignments that reference the category ID.
  select * into target from public.categories where slug = p_slug for update;
  if not found then return 'missing'; end if;
  if target.sort_order is distinct from 100 or target.id <> 'cat-' || target.slug or target.pc_builder_slot is not null then
    return 'protected';
  end if;

  if exists (select 1 from public.products where category_id = target.id or category_slug = target.slug)
     or exists (select 1 from public.categories where parent_id = target.id) then
    return 'in_use';
  end if;

  delete from public.categories where id = target.id;
  insert into public.admin_audit_logs (actor_id, actor_name, role, action, entity_type, entity_id, before_state, request_id, ip_address)
  values (p_actor->>'id', p_actor->>'name', p_actor->>'role', 'CATEGORY_DELETED', 'category', target.id,
    jsonb_build_object('name', target.name, 'slug', target.slug), (p_actor->>'requestId')::uuid,
    case when p_actor->>'requestId' is not null then p_actor->>'ip' end);
  return 'deleted';
end;
$$;

revoke all on function public.delete_staff_product_category(text, jsonb) from public, anon, authenticated;
grant execute on function public.delete_staff_product_category(text, jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261201090000_delete_empty_product_categories');

commit;
