begin;

-- Check new prices and publication changes. Leave historical zero prices in place
-- for staff to correct and allow unrelated edits and inventory reconciliation.
create function public.require_published_selling_price()
returns trigger language plpgsql set search_path = '' as $$
declare
  regular_price numeric := (to_jsonb(new)->>tg_argv[0])::numeric;
begin
  if tg_op = 'UPDATE' then
    if (regular_price, new.sale_price, new.is_active) is not distinct from
      ((to_jsonb(old)->>tg_argv[0])::numeric, old.sale_price, old.is_active) then
      return new;
    end if;
  end if;
  if new.is_active is true and coalesce(new.sale_price, regular_price) <= 0 then
    raise exception using errcode = 'PT422',
      message = format('Set a selling price above Rp 0 before publishing this %s.', tg_argv[1]);
  end if;
  return new;
end;
$$;

create trigger products_published_selling_price
  before insert or update of retail_price, sale_price, is_active on public.products
  for each row execute function public.require_published_selling_price('retail_price', 'product');

create trigger variants_published_selling_price
  before insert or update of price, sale_price, is_active on public.product_variants
  for each row execute function public.require_published_selling_price('price', 'variation');

revoke all on function public.require_published_selling_price() from public, anon, authenticated, service_role;

insert into public.application_schema_versions(version) values ('20261204100000_positive_catalog_prices');

commit;
