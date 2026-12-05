begin;

create index if not exists refunds_sales_report_idx
  on public.refunds (order_id, created_at) where status = 'completed' and currency = 'IDR';

create function public.read_staff_sales_report(p_product_ids text[], p_as_of timestamptz)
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

insert into public.application_schema_versions(version) values ('20261204110000_staff_sales_report');

commit;
