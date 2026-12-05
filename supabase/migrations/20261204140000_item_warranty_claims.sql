begin;

create index if not exists return_requests_warranty_item_history_idx
  on public.return_requests(warranty_order_item_id, requested_at desc, id)
  where warranty_order_item_id is not null;

create or replace function public.read_customer_warranty_items(p_customer_id text, p_page integer, p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if nullif(p_customer_id, '') is null or p_page is null or p_page not between 1 and 10000
    or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'Choose a valid warranty page.';
  end if;

  return (
    with eligible as (
      select item.id, purchase.id as order_id, purchase.order_number, purchase.paid_at,
        item.product_id, item.product_title_snapshot, item.sku_snapshot, item.variant_title_snapshot,
        item.quantity, item.checkout_metadata ? 'warrantyMonths' as has_warranty_snapshot,
        item.checkout_metadata->'warrantyMonths' as warranty_months
      from public.orders purchase
      join public.order_items item on item.order_id = purchase.id
      where purchase.customer_id = p_customer_id and purchase.paid_at is not null
        and purchase.status not in ('cancelled', 'refunded', 'rejected')
        and (item.product_id is not null or item.checkout_metadata ? 'warrantyMonths')
    ), selected as (
      select * from eligible order by paid_at desc, order_id, id offset ((p_page - 1) * p_limit) limit p_limit
    )
    select jsonb_build_object('total', (select count(*) from eligible), 'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', item.id, 'orderId', item.order_id, 'orderNumber', item.order_number, 'paidAt', item.paid_at,
        'name', coalesce(nullif(item.product_title_snapshot, ''), nullif(product.name, ''), nullif(item.sku_snapshot, ''), 'Order item'),
        'variant', item.variant_title_snapshot, 'quantity', item.quantity,
        'warrantyMonths', case when item.has_warranty_snapshot then item.warranty_months
          else to_jsonb(product.warranty_months) end,
        'claims', coalesce((
          select jsonb_agg(jsonb_build_object(
            'reference', claim.rma_number, 'status', claim.status, 'requestedAt', claim.requested_at,
            'quantity', coalesce(claim.warranty_quantity, 1)
          ) order by claim.requested_at desc nulls last, claim.id)
          from public.return_requests claim
          where claim.warranty_order_item_id = item.id and claim.order_id = item.order_id and claim.customer_id = p_customer_id
        ), '[]'::jsonb)
      ) order by item.paid_at desc, item.order_id, item.id)
      from selected item left join public.products product on product.id = item.product_id
    ), '[]'::jsonb))
  );
end;
$$;

create or replace function public.require_warranty_claim_item_evidence()
returns trigger language plpgsql set search_path = '' as $$
declare claimed_item text;
begin
  select warranty_order_item_id into claimed_item from public.return_requests where id = new.rma_id;
  if claimed_item is null then return new; end if;

  if tg_table_name = 'return_bench_tests' then
    if new.order_item_id is distinct from claimed_item then
      raise exception using errcode = 'PT409', message = 'Record the bench test for the item named in this warranty claim.';
    end if;
  elsif exists (
    select 1 from unnest(new.bench_test_ids) evidence(id)
    where not exists (
      select 1 from public.return_bench_tests test where test.id = evidence.id
        and test.rma_id = new.rma_id and test.order_id = new.order_id and test.order_item_id = claimed_item
    )
  ) then
    raise exception using errcode = 'PT409', message = 'Select supporting bench tests for the item named in this warranty claim.';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_warranty_claim_item on public.return_bench_tests;
create trigger enforce_warranty_claim_item before insert on public.return_bench_tests
  for each row execute function public.require_warranty_claim_item_evidence();
drop trigger if exists enforce_warranty_claim_item on public.return_decisions;
create trigger enforce_warranty_claim_item before insert on public.return_decisions
  for each row execute function public.require_warranty_claim_item_evidence();

revoke all on function public.read_customer_warranty_items(text,integer,integer), public.require_warranty_claim_item_evidence()
  from public, anon, authenticated, service_role;
grant execute on function public.read_customer_warranty_items(text,integer,integer) to service_role;

insert into public.application_schema_versions(version)
values ('20261204140000_item_warranty_claims') on conflict (version) do nothing;

commit;
