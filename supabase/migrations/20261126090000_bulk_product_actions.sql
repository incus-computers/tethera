begin;

create function public.bulk_staff_products(p_ids text[], p_action text, p_percentage numeric, p_actor jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  product public.products;
  patch jsonb;
  variants jsonb;
  saved jsonb;
  previous_actor text := current_setting('app.staff_audit_actor', true);
begin
  if nullif(p_actor->>'id', '') is null or nullif(p_actor->>'name', '') is null
    or coalesce(p_actor->>'role', '') not in ('SUPER_ADMIN', 'CATALOG_MANAGER')
    or coalesce(cardinality(p_ids), 0) not between 1 and 100
    or exists (select 1 from unnest(p_ids) id where id is null or length(id) not between 1 and 160)
    or (select count(distinct id) from unnest(p_ids) id) <> cardinality(p_ids)
    or p_action is null or p_action not in ('discount', 'deactivate', 'delete') then
    raise exception using errcode = '22023', message = 'Invalid bulk product action.';
  end if;
  if p_action = 'discount' and (p_percentage is null or p_percentage <= 0 or p_percentage >= 100
    or p_percentage <> round(p_percentage, 2)) then
    raise exception using errcode = '22023', message = 'Enter a valid discount percentage.';
  end if;
  -- Acquire parent and variant locks in the same order as other catalog writes.
  perform 1 from public.products where id = any(p_ids) order by id for update;
  if (select count(*) from public.products where id = any(p_ids)) <> cardinality(p_ids) then
    raise exception using errcode = 'PT404', message = 'A selected product no longer exists.';
  end if;
  perform set_config('app.staff_audit_actor', p_actor::text, true);
  for product in select * from public.products where id = any(p_ids) order by id loop
    if p_action = 'delete' then
      saved := public.write_staff_catalog('product', 'delete', product.id, '{}'::jsonb, null);
    else
      if p_action = 'deactivate' then
        patch := jsonb_build_object('is_active', false);
      else
        perform 1 from public.product_variants where product_id = product.id and is_active order by id for update;
        select jsonb_agg(jsonb_build_object(
          'id', v.id, 'sku', v.sku, 'name', v.name, 'price', v.price,
          'salePrice', round(v.price * (100 - p_percentage) / 100),
          'attributes', case when v.attributes is not null and v.attributes <> '{}'::jsonb then v.attributes
            else jsonb_build_object('Configuration', coalesce(v.attribute_value, v.name)) end,
          'revision', v.revision, 'barcode', v.barcode, 'image', v.image_url, 'isActive', true
        ) order by v.id) into variants from public.product_variants v where v.product_id = product.id and v.is_active;
        patch := jsonb_build_object('sale_price', round(product.retail_price * (100 - p_percentage) / 100));
        if variants is not null then patch := patch || jsonb_build_object('variations', variants); end if;
      end if;
      saved := public.write_staff_catalog('product', 'update', product.id, patch, null);
    end if;
    if saved is null then raise exception using errcode = 'PT404', message = 'A selected product no longer exists.'; end if;
  end loop;
  perform set_config('app.staff_audit_actor', coalesce(previous_actor, ''), true);
  return jsonb_build_object('count', cardinality(p_ids));
end;
$$;
revoke all on function public.bulk_staff_products(text[],text,numeric,jsonb) from public, anon, authenticated;
grant execute on function public.bulk_staff_products(text[],text,numeric,jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261126090000_bulk_product_actions');

alter function public.application_schema_health() rename to application_order_revert_schema_health;
revoke all on function public.application_order_revert_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_order_revert_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261126090000_bulk_product_actions')
    and has_function_privilege('service_role', 'public.bulk_staff_products(text[],text,numeric,jsonb)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.bulk_staff_products(text[],text,numeric,jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.bulk_staff_products(text[],text,numeric,jsonb)', 'EXECUTE');
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
