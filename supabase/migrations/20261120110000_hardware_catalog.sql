begin;

alter table public.product_variants
  add column attributes jsonb check (jsonb_typeof(attributes) = 'object'),
  add column revision text check (length(revision) between 1 and 80),
  add column barcode text check (barcode ~ '^([0-9]{8}|[0-9]{12,13})$');
revoke select (attributes,revision,barcode) on public.product_variants from public, anon, authenticated;

alter function public.staff_audit_state(text,jsonb) rename to staff_audit_state_before_variants;
create function public.staff_audit_state(p_entity text, p_state jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select public.staff_audit_state_before_variants(p_entity,p_state) ||
    case when p_entity = 'product' and p_state ? 'variant_id' and jsonb_typeof(p_state->'revision') in ('string','null')
      then jsonb_build_object('revision', p_state->'revision') else '{}'::jsonb end;
$$;
revoke all on function public.staff_audit_state_before_variants(text,jsonb), public.staff_audit_state(text,jsonb)
  from public, anon, authenticated;
grant execute on function public.staff_audit_state_before_variants(text,jsonb), public.staff_audit_state(text,jsonb) to service_role;

-- Keep existing IDs, prices, inventory and order references. Legacy product JSON
-- can still supply labels for an untouched row with no canonical attributes.
alter function public.write_staff_catalog(text,text,text,jsonb,jsonb) rename to write_staff_catalog_pricing;
create function public.write_staff_catalog(p_entity text, p_operation text, p_id text, p_patch jsonb, p_stock jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  saved jsonb;
  actor jsonb := nullif(current_setting('app.staff_audit_actor', true), '')::jsonb;
  entry jsonb;
  variant_id text;
  variant_sku text;
  variant_price numeric;
  variant_sale numeric;
  variant_active boolean;
  previous public.product_variants%rowtype;
  updated public.product_variants%rowtype;
  before_state jsonb;
  after_state jsonb;
  changes text[];
  legacy_variants jsonb;
begin
  if p_entity <> 'product' or p_operation = 'delete' or not (p_patch ?| array['variations','removedVariantIds']) then
    return public.write_staff_catalog_pricing(p_entity,p_operation,p_id,p_patch,p_stock);
  end if;
  if coalesce(actor->>'role','') not in ('SUPER_ADMIN','CATALOG_MANAGER') or
     jsonb_typeof(coalesce(p_patch->'variations','[]')) is distinct from 'array' or
     jsonb_typeof(coalesce(p_patch->'removedVariantIds','[]')) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid variant change.';
  end if;

  -- The existing catalog command locks the parent row before variant writes.
  saved := public.write_staff_catalog_pricing(p_entity,p_operation,p_id,
    p_patch - 'variations' - 'removedVariantIds' - 'variantPriceIds',p_stock);
  if saved is null then return null; end if;
  if jsonb_array_length(coalesce(p_patch->'variations','[]')) > 0
    and not exists (select 1 from public.product_variants where product_id = p_id and is_active) then
    perform 1 from public.store_inventory where product_id = p_id order by id for update;
    if exists (select 1 from public.store_inventory where product_id = p_id and (stock_on_hand > 0 or stock_reserved > 0)) then
      raise exception using errcode = 'PT409', message = 'Adjust parent stock to zero before adding the first variant.';
    end if;
  end if;

  for entry in select value from jsonb_array_elements(coalesce(p_patch->'variations','[]')) order by value->>'id'
  loop
    variant_id := entry->>'id';
    variant_sku := entry->>'sku';
    if variant_id is null or variant_id !~ '^[^:,]{1,100}$' or
      coalesce(length(variant_sku),0) not between 1 and 160 or
      jsonb_typeof(entry->'attributes') is distinct from 'object' or entry->'attributes' = '{}'::jsonb or
      exists (select 1 from jsonb_each(entry->'attributes') attr where jsonb_typeof(attr.value) <> 'string') or
      not (entry ? 'name') or not (entry ? 'price') then
      raise exception using errcode = '22023', message = 'Each variant needs a SKU, name, price and attributes.';
    end if;
    if exists (select 1 from public.product_variants v where v.product_id <> p_id and (v.id = variant_id or v.sku = variant_sku)) then
      raise exception using errcode = '23505', message = 'Variant ID or SKU is already in use.';
    end if;
    select v.* into previous from public.product_variants v where v.product_id = p_id
      and (v.id = variant_id or v.sku = variant_sku)
      order by (v.id = variant_id) desc, v.id limit 1 for update;
    variant_price := (entry->>'price')::numeric;
    variant_sale := (entry->>'salePrice')::numeric;
    if not (entry ? 'salePrice') and (entry->>'originalPrice')::numeric > variant_price then
      variant_sale := variant_price;
      variant_price := (entry->>'originalPrice')::numeric;
    end if;
    if previous.id is not null and p_patch ? 'variantPriceIds' and not ((p_patch->'variantPriceIds') ? variant_id) then
      variant_price := previous.price;
      variant_sale := previous.sale_price;
    end if;
    variant_active := coalesce((entry->>'isActive')::boolean,previous.is_active,true);
    if variant_price is null or variant_price < 0 or variant_sale < 0 or variant_sale > variant_price then
      raise exception using errcode = '22023', message = 'Invalid variant price.';
    end if;
    if not variant_active and (previous.stock_quantity > 0 or previous.reserved_quantity > 0) then
      raise exception using errcode = 'PT409', message = 'Adjust variant stock to zero before retiring it.';
    end if;
    if previous.id is null then
      insert into public.product_variants(id,product_id,sku,name,attribute_type,attribute_value,attributes,revision,barcode,price,sale_price,image_url,is_active)
      values(variant_id,p_id,variant_sku,entry->>'name','Configuration',entry->>'name',entry->'attributes',
        entry->>'revision',entry->>'barcode',variant_price,variant_sale,entry->>'image',variant_active)
      returning * into updated;
    else
      update public.product_variants set sku=variant_sku,name=entry->>'name',
        attributes=entry->'attributes',price=variant_price,sale_price=variant_sale,image_url=entry->>'image',is_active=variant_active,
        revision=case when entry ? 'revision' then entry->>'revision' else previous.revision end,
        barcode=case when entry ? 'barcode' then entry->>'barcode' else previous.barcode end,
        updated_at=now() where id=previous.id returning * into updated;
    end if;
    before_state := to_jsonb(previous) - 'updated_at';
    after_state := to_jsonb(updated) - 'updated_at';
    select array_agg(key order by key) into changes from jsonb_object_keys(after_state) key
      where (before_state->key) is distinct from (after_state->key);
    if cardinality(changes) > 0 then
      insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,before_state,after_state,changed_fields)
      values(actor->>'id',actor->>'name',actor->>'role',case when previous.id is null then 'VARIANT_CREATED'
        when previous.is_active and not updated.is_active then 'VARIANT_RETIRED'
        when changes <@ array['price','sale_price'] then 'VARIANT_PRICE_UPDATED' else 'VARIANT_UPDATED' end,
        'product',p_id,
        case when previous.id is null then null else before_state || jsonb_build_object('variant_id',previous.id,'retail_price',previous.price) end,
        after_state || jsonb_build_object('variant_id',updated.id,'retail_price',updated.price),
        array_replace(changes,'price','retail_price'));
    end if;
  end loop;
  if jsonb_typeof(saved->'specs'->'variations') = 'array' and jsonb_array_length(coalesce(p_patch->'removedVariantIds','[]')) > 0 then
    select coalesce(jsonb_agg(value order by ordinal),'[]') into legacy_variants
      from jsonb_array_elements(saved->'specs'->'variations') with ordinality old(value,ordinal)
      where not ((p_patch->'removedVariantIds') ? (value->>'id'));
    if legacy_variants is distinct from saved->'specs'->'variations' then
      saved := public.write_staff_catalog_pricing('product','update',p_id,
        jsonb_build_object('specs',jsonb_build_object('variations',legacy_variants)),null);
    end if;
  end if;

  for variant_id in select value from jsonb_array_elements_text(coalesce(p_patch->'removedVariantIds','[]')) order by value
  loop
    select * into previous from public.product_variants where id=variant_id and product_id=p_id for update;
    if not found then continue; end if;
    if previous.stock_quantity > 0 or previous.reserved_quantity > 0 then
      raise exception using errcode = 'PT409', message = 'Adjust variant stock to zero before retiring it.';
    end if;
    if previous.is_active then
      update public.product_variants set is_active=false,updated_at=now() where id=variant_id;
      insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,before_state,after_state,changed_fields)
      values(actor->>'id',actor->>'name',actor->>'role','VARIANT_RETIRED','product',p_id,
        jsonb_build_object('variant_id',variant_id,'is_active',true),jsonb_build_object('variant_id',variant_id,'is_active',false),array['is_active']);
    end if;
  end loop;
  return saved;
end;
$$;
revoke all on function public.write_staff_catalog(text,text,text,jsonb,jsonb),
  public.write_staff_catalog_pricing(text,text,text,jsonb,jsonb) from public, anon, authenticated, service_role;

insert into public.application_schema_versions(version) values ('20261120110000_hardware_catalog');
alter function public.application_schema_health() rename to application_variant_pricing_schema_health;
revoke all on function public.application_variant_pricing_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_variant_pricing_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261120110000_hardware_catalog')
    and not exists (
      select 1 from (values ('anon'), ('authenticated')) caller(role)
      cross join (values ('attributes'), ('revision'), ('barcode')) field(name)
      where has_column_privilege(caller.role, 'public.product_variants', field.name, 'SELECT')
    )
    and not exists (
      select 1 from (values ('anon'), ('authenticated'), ('service_role')) caller(role)
      cross join (values ('write_staff_catalog'), ('write_staff_catalog_pricing')) routine(name)
      where has_function_privilege(caller.role, 'public.' || routine.name || '(text,text,text,jsonb,jsonb)', 'EXECUTE')
    );
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
