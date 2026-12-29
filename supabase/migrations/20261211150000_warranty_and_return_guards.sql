begin;

-- A28: Gate warranty claims to fulfilled/received orders, deduct already-returned quantities,
-- and enforce item-level claim scope in receive_return_items_before_serials.
create or replace function public.submit_warranty_claim(
  p_customer_id text,
  p_order_id text,
  p_order_item_id text,
  p_quantity integer,
  p_notes text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  purchase public.orders;
  item public.order_items;
  claim public.return_requests;
  claim_id text := gen_random_uuid()::text;
  months numeric;
  returned_qty bigint;
  expires_at timestamptz;
  submitted_at timestamptz;
begin
  select * into purchase from public.orders where id = p_order_id and customer_id = p_customer_id for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Order item not found';
  end if;
  if purchase.paid_at is null
    or purchase.status not in ('delivered', 'delivery_arrived', 'collected', 'finished', 'completed')
  then
    raise exception using errcode = 'PT409', message = 'A paid, fulfilled order is required for a warranty claim';
  end if;

  select * into item from public.order_items
  where id = p_order_item_id and order_id = purchase.id
    and (product_id is not null or checkout_metadata ? 'warrantyMonths');
  if not found then
    raise exception using errcode = 'PT404', message = 'Order item not found';
  end if;

  select coalesce(sum(quantity), 0) into returned_qty
  from public.return_receipt_items
  where order_item_id = item.id;

  if p_quantity is null
    or p_quantity < 1
    or p_quantity > (item.quantity - returned_qty)
    or length(trim(coalesce(p_notes, ''))) not between 5 and 2000
  then
    raise exception using errcode = 'PT400', message = 'Enter a valid quantity and describe the problem';
  end if;

  if item.checkout_metadata ? 'warrantyMonths' then
    if jsonb_typeof(item.checkout_metadata->'warrantyMonths') = 'number' then
      months := (item.checkout_metadata->>'warrantyMonths')::numeric;
    end if;
  else
    select warranty_months into months from public.products where id = item.product_id;
  end if;
  if months is null or months < 1 or months > 10000 or months <> trunc(months) then
    raise exception using errcode = 'PT409', message = 'This item has no recorded warranty coverage';
  end if;

  expires_at := ((purchase.paid_at at time zone 'Asia/Jakarta') + make_interval(months => months::integer)) at time zone 'Asia/Jakarta';
  submitted_at := clock_timestamp();
  if expires_at <= submitted_at then
    raise exception using errcode = 'PT409', message = 'The warranty for this item has expired';
  end if;

  select * into claim from public.return_requests
  where warranty_order_item_id = item.id and status not in ('rejected', 'completed');
  if found then
    return to_jsonb(claim);
  end if;

  insert into public.return_requests(
    id, rma_number, order_id, customer_id, customer_email, status, reason, customer_notes,
    requested_at, warranty_order_item_id, warranty_quantity, warranty_expires_at
  )
  values (
    claim_id, 'RMA-' || claim_id, purchase.id, purchase.customer_id, purchase.customer_email,
    'requested', 'warranty_claim', trim(p_notes), submitted_at,
    item.id, p_quantity, expires_at
  )
  returning * into claim;
  return to_jsonb(claim);
end;
$$;

revoke all on function public.submit_warranty_claim(text, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.submit_warranty_claim(text, text, text, integer, text) to service_role;

create or replace function public.receive_return_items_before_serials(
  p_key text,
  p_fingerprint text,
  p_input jsonb,
  p_actor text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  return_case public.return_requests;
  original_order public.orders;
  receipt public.return_receipts;
  order_line public.order_items;
  returned_item jsonb;
  target_order text;
  previously_received bigint;
  returned_quantity numeric;
begin
  select order_id into target_order from public.return_requests where id = p_input->>'rma_id';
  select * into original_order from public.orders where id = target_order for update;
  select * into return_case from public.return_requests where id = p_input->>'rma_id' for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Return request not found.';
  end if;

  select * into receipt from public.return_receipts where request_key = p_key;
  if found then
    if receipt.rma_id <> return_case.id or receipt.fingerprint <> p_fingerprint then
      raise exception using errcode = 'PT409', message = 'Receipt key conflicts with previous request.';
    end if;
    return jsonb_build_object('receipt', to_jsonb(receipt), 'replayed', true);
  end if;

  if p_key !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or length(p_fingerprint) <> 64
    or jsonb_typeof(p_input->'items') is distinct from 'array'
    or jsonb_array_length(p_input->'items') not between 1 and 100
  then
    raise exception using errcode = '22023', message = 'Invalid receipt request.';
  end if;

  if (
    select count(distinct value->>'order_item_id')
    from jsonb_array_elements(p_input->'items')
  ) <> jsonb_array_length(p_input->'items') then
    raise exception using errcode = '22023', message = 'Use one returned quantity per order item.';
  end if;

  if original_order.paid_at is null or return_case.status <> 'inspected' then
    raise exception using errcode = 'PT409', message = 'Inspect this paid return before recording a receipt.';
  end if;

  insert into public.return_receipts(id, request_key, fingerprint, order_id, rma_id, actor)
  values (gen_random_uuid()::text, p_key, p_fingerprint, original_order.id, return_case.id, p_actor)
  on conflict (request_key) do nothing
  returning * into receipt;
  if not found then
    raise exception using errcode = 'PT409', message = 'Receipt key conflicts with previous request.';
  end if;

  for returned_item in select value from jsonb_array_elements(p_input->'items') loop
    select * into order_line from public.order_items
    where id = returned_item->>'order_item_id' and order_id = original_order.id;
    if not found or order_line.product_id is null or jsonb_typeof(returned_item->'quantity') is distinct from 'number' then
      raise exception using errcode = '22023', message = 'Invalid returned item.';
    end if;
    returned_quantity := (returned_item->>'quantity')::numeric;
    if returned_quantity <> trunc(returned_quantity) or returned_quantity not between 1 and 100 then
      raise exception using errcode = '22023', message = 'Invalid returned quantity.';
    end if;
    if return_case.warranty_order_item_id is not null then
      if order_line.id <> return_case.warranty_order_item_id then
        raise exception using errcode = 'PT409', message = 'Receipt item must match the claimed warranty order item.';
      end if;
      if return_case.warranty_quantity is not null and returned_quantity > return_case.warranty_quantity then
        raise exception using errcode = 'PT409', message = 'Returned quantity exceeds the claimed warranty quantity.';
      end if;
    end if;
    select coalesce(sum(quantity), 0) into previously_received
    from public.return_receipt_items
    where order_item_id = order_line.id;
    if previously_received + returned_quantity > order_line.quantity then
      raise exception using errcode = 'PT409', message = 'Return exceeds ordered quantity.';
    end if;
    insert into public.return_receipt_items(receipt_id, order_item_id, quantity)
    values (receipt.id, order_line.id, returned_quantity::integer);
  end loop;

  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, after_state)
  values (
    p_actor, p_actor, 'ADMIN', 'RETURN_RECEIVED', 'rma', return_case.id,
    jsonb_build_object('receipt_id', receipt.id, 'items_count', jsonb_array_length(p_input->'items'))
  );
  return jsonb_build_object('receipt', to_jsonb(receipt), 'replayed', false);
end;
$$;

revoke all on function public.receive_return_items_before_serials(text, text, jsonb, text) from public, anon, authenticated, service_role;

insert into public.application_schema_versions(version)
values ('20261211150000_warranty_and_return_guards')
on conflict (version) do nothing;

commit;
