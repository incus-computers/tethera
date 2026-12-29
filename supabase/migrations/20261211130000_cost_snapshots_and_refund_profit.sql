begin;

alter table public.product_variants
  add column if not exists cost_price numeric(12,2)
  check (cost_price is null or (cost_price >= 0 and cost_price = trunc(cost_price)));

revoke select (cost_price), update (cost_price) on public.product_variants from public, anon, authenticated;

create or replace function public.protect_financial_line()
returns trigger language plpgsql set search_path = '' as $$
declare
  key text;
begin
  if exists (select 1 from public.orders where id = old.order_id and financial_snapshot is not null) then
    if tg_op = 'DELETE' then
      raise exception using errcode = 'PT409', message = 'Committed financial lines are immutable';
    end if;
    foreach key in array array[
      'order_id',
      'product_id',
      'variant_id',
      'quantity',
      'unit_price',
      'unit_cost_snapshot',
      'discount_snapshot',
      'gross_total_snapshot',
      'tax_amount_snapshot',
      'tax_rate_snapshot'
    ] loop
      if to_jsonb(new)->key is distinct from to_jsonb(old)->key then
        raise exception using errcode = 'PT409', message = 'Committed financial lines are immutable';
      end if;
    end loop;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.protect_financial_line() from public, anon, authenticated, service_role;

create or replace function public.read_staff_sales_report(p_product_ids text[], p_as_of timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with bounds as (
    select (p_as_of at time zone 'Asia/Jakarta')::date - 13 as first_day
  ), settled as (
    select o.id, o.order_number, o.paid_at, o.customer_name, o.status, o.subtotal, o.total, o.discount_amount,
      case when (o.paid_at at time zone 'Asia/Jakarta')::date < b.first_day then ''
        else to_char(o.paid_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') end as day
    from public.orders o cross join bounds b
    where o.paid_at <= p_as_of
  ), lines as (
    select i.id, i.product_id, i.order_id, i.quantity, i.unit_price, s.day,
      i.unit_price * i.quantity as original_amount,
      coalesce(i.gross_total_snapshot,
        case when coalesce(s.discount_amount, 0) = 0 then i.unit_price * i.quantity end) as merchandise,
      i.tax_amount_snapshot as tax, i.unit_cost_snapshot * i.quantity as cost
    from settled s join public.order_items i on i.order_id = s.id
    where i.product_id is not null or i.variant_id is not null or i.checkout_metadata ? 'warrantyMonths'
  ), order_lines as (
    select l.order_id, sum(l.original_amount) as subtotal, sum(l.quantity) as units,
      sum(l.merchandise) as merchandise, sum(l.merchandise - l.tax) as net_merchandise, sum(l.cost) as cost,
      bool_or(l.merchandise is null) as missing_merchandise,
      bool_or(l.merchandise is null or l.tax is null or l.cost is null) as missing_profit
    from lines l group by l.order_id
  ), product_order_share as (
    select l.order_id, l.product_id, sum(l.merchandise) as product_merchandise
    from lines l
    where l.product_id = any(p_product_ids)
    group by l.order_id, l.product_id
  ), facts as (
    select s.day, null::text as product_id, s.total as paid, 0::numeric as refunded, 1 as orders,
      coalesce(l.units, 0) as units, coalesce(l.merchandise, 0) as merchandise,
      coalesce(l.net_merchandise, 0) as net_merchandise, coalesce(l.cost, 0) as cost,
      coalesce(l.missing_merchandise, false) as missing_merchandise,
      coalesce(l.missing_profit, false) or s.subtotal is distinct from coalesce(l.subtotal, 0) as missing_profit
    from settled s left join order_lines l on l.order_id = s.id
    union all
    select case when (r.created_at at time zone 'Asia/Jakarta')::date < b.first_day then ''
        else to_char(r.created_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') end,
      null, 0, r.amount, 0, 0, 0, 0, 0, false, false
    from public.refunds r join settled s on s.id = r.order_id cross join bounds b
    where r.status = 'completed' and r.currency = 'IDR' and r.created_at <= p_as_of
    union all
    select l.day, l.product_id, 0, 0, 0, l.quantity, coalesce(l.merchandise, 0),
      coalesce(l.merchandise - l.tax, 0), coalesce(l.cost, 0),
      l.merchandise is null, l.merchandise is null or l.tax is null or l.cost is null
    from lines l where l.product_id = any(p_product_ids)
    union all
    select case when (r.created_at at time zone 'Asia/Jakarta')::date < b.first_day then ''
        else to_char(r.created_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD') end,
      ps.product_id, 0,
      round(r.amount * ps.product_merchandise / nullif(ol.merchandise, 0)),
      0, 0, 0, 0, 0, false, false
    from public.refunds r
    join settled s on s.id = r.order_id
    join order_lines ol on ol.order_id = s.id
    join product_order_share ps on ps.order_id = s.id
    cross join bounds b
    where r.status = 'completed' and r.currency = 'IDR' and r.created_at <= p_as_of
      and coalesce(ol.merchandise, 0) > 0
  ), buckets as (
    select day, product_id, sum(paid) as paid, sum(refunded) as refunded, sum(orders) as orders,
      sum(units) as units, sum(merchandise) as merchandise, sum(net_merchandise) as net_merchandise, sum(cost) as cost,
      bool_or(missing_merchandise) as missing_merchandise, bool_or(missing_profit) as missing_profit
    from facts group by day, product_id
  ), recent as (
    select l.*, s.order_number, s.customer_name, s.paid_at, s.status,
      row_number() over (partition by l.product_id order by s.paid_at desc, s.id, l.id) as position
    from lines l join settled s on s.id = l.order_id
    where l.product_id = any(p_product_ids)
  )
  select jsonb_build_object(
    'buckets', coalesce((select jsonb_agg(jsonb_build_object(
      'day', day, 'productId', product_id, 'paid', paid, 'refunded', refunded, 'orders', orders,
      'units', units, 'merchandise', merchandise, 'netMerchandise', net_merchandise, 'cost', cost,
      'missingMerchandise', missing_merchandise, 'missingProfit', missing_profit
    )) from buckets), '[]'::jsonb),
    'recentLines', coalesce((select jsonb_agg(jsonb_build_object(
      'productId', product_id,
      'item', jsonb_build_object('id', id, 'quantity', quantity, 'unit_price', unit_price),
      'order', jsonb_build_object('id', order_id, 'order_number', order_number, 'paid_at', paid_at,
        'customer_name', customer_name, 'status', status),
      'revenue', merchandise, 'profit', merchandise - tax - cost
    ) order by paid_at desc, order_id, id) from recent where position <= 10), '[]'::jsonb)
  );
$$;

revoke all on function public.read_staff_sales_report(text[], timestamptz) from public, anon, authenticated;
grant execute on function public.read_staff_sales_report(text[], timestamptz) to service_role;

insert into public.application_schema_versions(version)
values ('20261211130000_cost_snapshots_and_refund_profit')
on conflict (version) do nothing;

commit;
