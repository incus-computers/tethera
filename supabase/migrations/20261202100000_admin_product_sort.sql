begin;

-- Sort each run of digits by its length and value without casting arbitrary SKUs to numbers.
create function public.admin_product_sku_key(p_sku text)
returns text[] language sql immutable strict set search_path = '' as $$
  select coalesce(array_agg(case when part[1] ~ '^[0-9]' then
    '0' || lpad(length(digits)::text, 8, '0') || digits else '1' || part[1] end
    order by position), array[]::text[])
  from regexp_matches(lower(p_sku), '[0-9]+|[^0-9]+', 'g') with ordinality as tokens(part, position)
  cross join lateral (select coalesce(nullif(ltrim(part[1], '0'), ''), '0') digits) normalized;
$$;
revoke all on function public.admin_product_sku_key(text) from public, anon, authenticated, service_role;

create or replace function public.read_admin_product_page(p_filters jsonb, p_page integer, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  search_term text := coalesce(p_filters->>'search', '');
  sort_mode text := coalesce(nullif(p_filters->>'sort', ''), 'date-desc');
  requested_category text := coalesce(p_filters->>'category', '');
  stock_mode text := coalesce(p_filters->>'stock', '');
  category_aliases text[];
  result jsonb;
begin
  if jsonb_typeof(p_filters) is distinct from 'object' or octet_length(p_filters::text) > 4096
    or p_page is null or p_page not between 1 and 10000 or p_limit is null or p_limit not between 1 and 100
    or length(search_term) > 120 or length(requested_category) > 80
    or sort_mode not in ('date-desc', 'date-asc', 'total-desc', 'total-asc', 'sku-asc', 'sku-desc', 'name-asc', 'name-desc')
    or stock_mode not in ('', 'low', 'out') then
    raise exception using errcode = '22023', message = 'Invalid product filters';
  end if;
  select array(select value from jsonb_array_elements_text(coalesce(p_filters->'categoryAliases', '[]'))) into category_aliases;

  with candidate as (
    select p.id, p.created_at, p.retail_price, p.name, p.sku, p.brand,
      coalesce(nullif(lower(btrim(p.category_slug)), ''), linked.slug, 'components') category
    from public.products p left join public.categories linked on linked.id = p.category_id
  ), scoped as (
    select c.id, c.created_at, c.retail_price,
      case when sort_mode in ('sku-asc', 'sku-desc') then public.admin_product_sku_key(c.sku) end sku_key,
      case when sort_mode in ('name-asc', 'name-desc') then lower(c.name) end name_key,
      case when stock_mode <> '' then public.collection_stock(c.id) end available
    from candidate c
    where (requested_category = '' or c.category = requested_category
      or (c.category = any(category_aliases) and not exists (select 1 from public.categories registered where registered.slug = c.category)))
      and (search_term = '' or c.name ilike public.collection_search(search_term)
        or c.sku ilike public.collection_search(search_term) or c.brand ilike public.collection_search(search_term))
  ), matched as materialized (
    select * from scoped where stock_mode = '' or (stock_mode = 'low' and available between 1 and 4)
      or (stock_mode = 'out' and available = 0)
  ), counts as (
    select count(*) total, greatest(1, ceil(count(*)::numeric / p_limit)::integer) pages from matched
  ), paged as (
    select m.id, m.available, row_number() over (order by
      case when sort_mode = 'total-asc' then m.retail_price end asc nulls last,
      case when sort_mode = 'total-desc' then m.retail_price end desc nulls last,
      case when sort_mode = 'date-asc' then m.created_at end asc nulls last,
      case when sort_mode = 'date-desc' then m.created_at end desc nulls last,
      case when sort_mode = 'sku-asc' then m.sku_key end collate "C" asc,
      case when sort_mode = 'sku-desc' then m.sku_key end collate "C" desc,
      case when sort_mode = 'name-asc' then m.name_key end collate "C" asc,
      case when sort_mode = 'name-desc' then m.name_key end collate "C" desc,
      m.id) position
    from matched m order by position limit p_limit offset ((select least(p_page, pages) from counts) - 1) * p_limit
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object(
      'category_slug', coalesce(nullif(lower(btrim(p.category_slug)), ''), linked.slug, 'components'),
      'stock_available', coalesce(paged.available, public.collection_stock(p.id)),
      'stock_on_hand', coalesce(i.stock_on_hand, 0), 'stock_reserved', coalesce(i.stock_reserved, 0)
    ) order by paged.position)
    from paged join public.products p on p.id = paged.id left join public.categories linked on linked.id = p.category_id
    left join public.store_inventory i on i.product_id = p.id and i.store_id = '00000000-0000-0000-0000-000000000001'), '[]'::jsonb),
    'pagination', jsonb_build_object('page', least(p_page, pages), 'limit', p_limit, 'total', total, 'totalPages', pages),
    'stats', jsonb_build_object('categorySlugs', coalesce((select jsonb_agg(category order by category)
      from (select distinct category from candidate) options), '[]'::jsonb))
  ) into result from counts;
  return result;
end;
$$;

revoke all on function public.read_admin_product_page(jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.read_admin_product_page(jsonb, integer, integer) to service_role;
insert into public.application_schema_versions(version) values ('20261202100000_admin_product_sort');

commit;
