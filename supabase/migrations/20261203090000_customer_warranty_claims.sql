begin;

alter table public.return_requests
  add column warranty_order_item_id text references public.order_items(id),
  add column warranty_quantity integer check (warranty_quantity > 0),
  add column warranty_expires_at timestamptz,
  add constraint return_requests_warranty_details_check check (
    (warranty_order_item_id is null and warranty_quantity is null and warranty_expires_at is null) or
    (warranty_order_item_id is not null and warranty_quantity is not null and warranty_expires_at is not null and reason = 'warranty_claim')
  );

create unique index return_requests_active_warranty_item_idx
  on public.return_requests(warranty_order_item_id)
  where warranty_order_item_id is not null and status not in ('completed', 'rejected');

create or replace function public.create_return_request(p_order_id text,p_reason text,p_notes text,p_photos text[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  purchase public.orders;
  request public.return_requests;
  request_id text := gen_random_uuid()::text;
begin
  select * into purchase from public.orders where id=p_order_id for update;
  if not found or purchase.paid_at is null then
    raise exception using errcode='PT409', message='A paid order is required for a return';
  end if;
  if p_reason is null or length(trim(p_reason)) not between 1 and 255 or length(coalesce(p_notes,'')) > 2000 or cardinality(p_photos) > 10 then
    raise exception using errcode='22023', message='Invalid return details';
  end if;
  if lower(trim(p_reason)) = 'warranty_claim' then
    raise exception using errcode='PT409', message='Submit warranty claims through the Warranty section';
  end if;
  select * into request from public.return_requests
  where order_id=purchase.id and warranty_order_item_id is null and status not in ('rejected','completed')
  limit 1;
  if found then return to_jsonb(request); end if;
  insert into public.return_requests(id,rma_number,order_id,customer_id,customer_email,status,reason,customer_notes,photos)
  values(request_id,'RMA-'||request_id,purchase.id,purchase.customer_id,purchase.customer_email,'requested',trim(p_reason),p_notes,coalesce(p_photos,array[]::text[]))
  returning * into request;
  return to_jsonb(request);
end;
$$;

create function public.submit_warranty_claim(
  p_customer_id text, p_order_id text, p_order_item_id text, p_quantity integer, p_notes text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  purchase public.orders;
  item public.order_items;
  claim public.return_requests;
  months numeric;
  expires_at timestamptz;
  claim_id text := gen_random_uuid()::text;
  submitted_at timestamptz;
begin
  select * into purchase from public.orders where id=p_order_id and customer_id=p_customer_id for update;
  if not found then
    raise exception using errcode='PT404', message='Order item not found';
  end if;
  if purchase.paid_at is null or purchase.status in ('cancelled', 'refunded', 'rejected') then
    raise exception using errcode='PT409', message='A paid, eligible order is required for a warranty claim';
  end if;
  select * into item from public.order_items
  where id=p_order_item_id and order_id=purchase.id
    and (product_id is not null or checkout_metadata ? 'warrantyMonths');
  if not found then
    raise exception using errcode='PT404', message='Order item not found';
  end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > item.quantity or length(trim(coalesce(p_notes,''))) not between 5 and 2000 then
    raise exception using errcode='PT400', message='Enter a valid quantity and describe the problem';
  end if;

  if item.checkout_metadata ? 'warrantyMonths' then
    if jsonb_typeof(item.checkout_metadata->'warrantyMonths') = 'number' then
      months := (item.checkout_metadata->>'warrantyMonths')::numeric;
    end if;
  else
    select warranty_months into months from public.products where id=item.product_id;
  end if;
  if months is null or months < 1 or months > 10000 or months <> trunc(months) then
    raise exception using errcode='PT409', message='This item has no recorded warranty coverage';
  end if;

  expires_at := ((purchase.paid_at at time zone 'Asia/Jakarta') + make_interval(months => months::integer)) at time zone 'Asia/Jakarta';
  submitted_at := clock_timestamp();
  if expires_at <= submitted_at then
    raise exception using errcode='PT409', message='The warranty for this item has expired';
  end if;

  select * into claim from public.return_requests where warranty_order_item_id=item.id and status not in ('rejected','completed');
  if found then return to_jsonb(claim); end if;

  insert into public.return_requests(id,rma_number,order_id,customer_id,customer_email,status,reason,customer_notes,requested_at,
    warranty_order_item_id,warranty_quantity,warranty_expires_at)
  values(claim_id,'RMA-'||claim_id,purchase.id,purchase.customer_id,purchase.customer_email,'requested','warranty_claim',trim(p_notes),submitted_at,
    item.id,p_quantity,expires_at) returning * into claim;
  return to_jsonb(claim);
end;
$$;

revoke all on function public.submit_warranty_claim(text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.submit_warranty_claim(text,text,text,integer,text) to service_role;

commit;
