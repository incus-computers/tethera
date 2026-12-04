begin;

alter table public.products
  add constraint products_valid_idr_prices check (
    retail_price between 0 and 9999999999 and retail_price = trunc(retail_price)
    and (sale_price is null or (sale_price >= 0 and sale_price <= retail_price and sale_price = trunc(sale_price)))
    and (cost_price is null or (cost_price between 0 and 9999999999 and cost_price = trunc(cost_price)))
  ),
  add constraint products_valid_warranty check (warranty_months >= 0);

alter table public.product_variants
  add constraint product_variants_valid_idr_prices check (
    price between 0 and 9999999999 and price = trunc(price)
    and (sale_price is null or (sale_price >= 0 and sale_price <= price and sale_price = trunc(sale_price)))
  ),
  add constraint product_variants_nonnegative_stock check (stock_quantity >= 0 and reserved_quantity >= 0);

alter table public.store_inventory
  add constraint store_inventory_nonnegative_stock check (
    stock_on_hand >= 0 and stock_reserved >= 0 and (low_stock_threshold is null or low_stock_threshold >= 0)
  );

create function public.valid_buy_x_get_y(p_rule jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  quantity numeric;
  discount numeric;
begin
  if jsonb_typeof(p_rule) is distinct from 'object'
     or p_rule - array['buy_sku','buy_quantity','get_sku','get_discount_percent'] <> '{}'::jsonb
     or jsonb_typeof(p_rule->'buy_sku') is distinct from 'string'
     or jsonb_typeof(p_rule->'get_sku') is distinct from 'string'
     or not (length(btrim(p_rule->>'buy_sku')) between 1 and 160)
     or not (length(btrim(p_rule->>'get_sku')) between 1 and 160)
     or jsonb_typeof(p_rule->'buy_quantity') is distinct from 'number'
     or jsonb_typeof(p_rule->'get_discount_percent') is distinct from 'number' then
    return false;
  end if;
  quantity := (p_rule->>'buy_quantity')::numeric;
  discount := (p_rule->>'get_discount_percent')::numeric;
  return quantity between 1 and 2147483647 and quantity = trunc(quantity)
    and discount between 0 and 100 and discount = trunc(discount, 2);
end;
$$;
revoke all on function public.valid_buy_x_get_y(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.valid_buy_x_get_y(jsonb) to service_role;

alter table public.promotions
  add constraint promotions_valid_discount check (
    discount_value between 0 and 9999999999
    and case when discount_type = 'percentage' then discount_value <= 100
      else discount_value = trunc(discount_value) end
    and (min_spend is null or (min_spend between 0 and 9999999999 and min_spend = trunc(min_spend)))
    and (max_discount is null or (max_discount between 0 and 9999999999 and max_discount = trunc(max_discount)))
  ),
  add constraint promotions_valid_schedule check (
    (coalesce(starts_at, start_date) is null or isfinite(coalesce(starts_at, start_date)))
    and (coalesce(ends_at, end_date) is null or isfinite(coalesce(ends_at, end_date)))
    and (coalesce(starts_at, start_date) is null or coalesce(ends_at, end_date) is null
      or coalesce(starts_at, start_date) <= coalesce(ends_at, end_date))
  ),
  add constraint promotions_valid_usage check (
    (usage_limit is null or usage_limit >= 0)
    and (max_global_uses is null or max_global_uses >= 0)
    and (max_uses_per_user is null or max_uses_per_user >= 0)
    and (usage_count is null or usage_count >= 0)
    and total_discount_given between 0 and 99999999999999
    and total_discount_given = trunc(total_discount_given)
  ),
  add constraint promotions_valid_bundle_rule check (
    discount_type <> 'buy_x_get_y' or public.valid_buy_x_get_y(buy_x_get_y)
  );

create function public.guard_promotion_history()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.code is not distinct from old.code then return new; end if;
  end if;
  -- UPDATE/DELETE hold the same promotion row that checkout locks before reserving its claim.
  if old.usage_count > 0
     or exists (select 1 from public.promotion_claims where promotion_id = old.id)
     or exists (select 1 from public.orders where promo_code = old.code) then
    raise exception using errcode = 'PT409', message = 'This promotion has order history. Deactivate it to preserve existing claims.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_promotion_history() from public, anon, authenticated, service_role;
create trigger guard_promotion_history before update of code or delete on public.promotions
  for each row execute function public.guard_promotion_history();

insert into public.application_schema_versions(version) values ('20261119110000_catalog_promotion_validation');
alter function public.application_schema_health() rename to application_staff_orders_schema_health;
revoke all on function public.application_staff_orders_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_staff_orders_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261119110000_catalog_promotion_validation')
    and (select count(*) from pg_constraint where convalidated and connamespace = 'public'::regnamespace and (conrelid, conname::text) in (
      ('public.products'::regclass, 'products_valid_idr_prices'), ('public.products'::regclass, 'products_valid_warranty'),
      ('public.product_variants'::regclass, 'product_variants_valid_idr_prices'),
      ('public.product_variants'::regclass, 'product_variants_nonnegative_stock'),
      ('public.store_inventory'::regclass, 'store_inventory_nonnegative_stock'),
      ('public.promotions'::regclass, 'promotions_valid_discount'), ('public.promotions'::regclass, 'promotions_valid_schedule'),
      ('public.promotions'::regclass, 'promotions_valid_usage'), ('public.promotions'::regclass, 'promotions_valid_bundle_rule')
    )) = 9
    and exists (select 1 from pg_trigger where tgrelid = 'public.promotions'::regclass
      and tgname = 'guard_promotion_history' and tgenabled in ('O', 'A'));
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
