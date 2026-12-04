begin;

alter function public.write_staff_catalog(text,text,text,jsonb,jsonb) rename to write_staff_catalog_base;

create function public.write_staff_catalog(p_entity text, p_operation text, p_id text, p_patch jsonb, p_stock jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  saved jsonb;
  entry jsonb;
  variant public.product_variants%rowtype;
  regular_price numeric;
  discount_price numeric;
  actor jsonb := nullif(current_setting('app.staff_audit_actor', true), '')::jsonb;
begin
  saved := public.write_staff_catalog_base(p_entity, p_operation, p_id, p_patch - 'variantPriceIds', p_stock);
  if saved is null or p_entity <> 'product' or p_operation <> 'update' or not (p_patch ? 'variations') then
    return saved;
  end if;
  if actor->>'role' not in ('SUPER_ADMIN', 'CATALOG_MANAGER') or
     jsonb_typeof(p_patch->'variations') is distinct from 'array' or
     (p_patch ? 'variantPriceIds' and jsonb_typeof(p_patch->'variantPriceIds') is distinct from 'array') then
    raise exception using errcode = '22023', message = 'Invalid variant pricing change.';
  end if;

  for entry in
    select value from jsonb_array_elements(p_patch->'variations')
    where not (p_patch ? 'variantPriceIds') or (p_patch->'variantPriceIds') ? (value->>'id')
    order by value->>'id'
  loop
    -- Legacy metadata can use a different ID. Match by SKU only within the same product.
    select v.* into variant from public.product_variants v
      where v.product_id = p_id and (v.id = entry->>'id' or v.sku = entry->>'sku')
      order by (v.id = entry->>'id') desc nulls last, v.id limit 1 for update;
    if not found then continue; end if;

    regular_price := (entry->>'price')::numeric;
    discount_price := (entry->>'salePrice')::numeric;
    if not (entry ? 'salePrice') and (entry->>'originalPrice')::numeric > regular_price then
      discount_price := regular_price;
      regular_price := (entry->>'originalPrice')::numeric;
    end if;
    if (variant.price, variant.sale_price) is distinct from (regular_price, discount_price) then
      update public.product_variants set price = regular_price, sale_price = discount_price, updated_at = now()
        where id = variant.id;
      insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id,
        before_state, after_state, changed_fields)
      values (actor->>'id', actor->>'name', actor->>'role', 'VARIANT_PRICE_UPDATED', 'product', p_id,
        jsonb_build_object('variant_id', variant.id, 'retail_price', variant.price, 'sale_price', variant.sale_price),
        jsonb_build_object('variant_id', variant.id, 'retail_price', regular_price, 'sale_price', discount_price),
        array_remove(array[
          case when variant.price is distinct from regular_price then 'retail_price' end,
          case when variant.sale_price is distinct from discount_price then 'sale_price' end
        ], null));
    end if;
  end loop;
  return saved;
end;
$$;
revoke all on function public.write_staff_catalog(text,text,text,jsonb,jsonb),
  public.write_staff_catalog_base(text,text,text,jsonb,jsonb) from public, anon, authenticated, service_role;

insert into public.application_schema_versions(version) values ('20261120100000_staff_variant_pricing');
alter function public.application_schema_health() rename to application_atomic_import_schema_health;
revoke all on function public.application_atomic_import_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_atomic_import_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261120100000_staff_variant_pricing')
    and not exists (
      select 1 from (values ('anon'), ('authenticated'), ('service_role')) caller(role)
      cross join (values ('write_staff_catalog'), ('write_staff_catalog_base')) routine(name)
      where has_function_privilege(caller.role, 'public.' || routine.name || '(text,text,text,jsonb,jsonb)', 'EXECUTE')
    );
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
