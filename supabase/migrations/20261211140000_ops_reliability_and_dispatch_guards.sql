begin;

-- A19: Exclude operator-parked terminal review rows and uncreated provider_id IS NULL rows
-- from automated Biteship polling so /api/internal/shipping/reconcile does not permanently 503.
create or replace function public.shipping_reconciliation_candidates(p_limit integer)
returns setof public.shipping_operations
language sql stable security invoker set search_path = '' as $$
  select shipment.*
  from public.shipping_operations shipment
  where shipment.state in ('creating', 'booked', 'review')
    and not (
      shipment.state = 'review'
      and shipment.shipment_status in ('cancelled', 'failed', 'rejected', 'returned')
    )
    and not (
      shipment.state = 'review'
      and nullif(shipment.provider_id, '') is null
    )
    and (
      shipment.state <> 'booked'
      or shipment.shipment_status is distinct from 'delivered'
      or nullif(shipment.provider_id, '') is null
      or not exists (
        select 1
        from public.fulfillments parcel
        where parcel.id = shipment.fulfillment_id
          and parcel.status = 'delivered'
          and parcel.package_snapshot->>'insurance_status' = 'confirmed'
          and parcel.package_snapshot->>'insurance_handoff' is null
          and jsonb_typeof(shipment.request->'courier_insurance') = 'number'
          and shipment.request->'courier_insurance' > '0'::jsonb
          and parcel.package_snapshot->'insurance_confirmed' = shipment.request->'courier_insurance'
      )
    )
  order by shipment.updated_at, shipment.id
  limit greatest(p_limit, 0);
$$;

revoke all on function public.shipping_reconciliation_candidates(integer) from public, anon, authenticated;
grant execute on function public.shipping_reconciliation_candidates(integer) to service_role;

-- A20: Per-order subtransaction isolation in expire_order_reservations + hold FDS-challenged payments.
create or replace function public.expire_order_reservations(p_limit integer default 100)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o record;
  r jsonb;
  results jsonb := '[]';
begin
  if p_limit < 1 or p_limit > 500 or p_limit is null then
    raise exception using errcode = '22023', message = 'Invalid batch size';
  end if;

  for o in
    select orders.id
    from public.orders orders
    where orders.paid_at is null
      and orders.status in ('pending_payment', 'order_received')
      and exists (
        select 1
        from public.inventory_reservations h
        where h.order_id = orders.id
          and h.status = 'reserved'
          and h.expires_at <= now()
      )
      and not exists (
        select 1
        from public.payment_attempts pa
        join public.payment_events pe on pe.attempt_id = pa.id
        where pa.order_id = orders.id
          and pa.state = 'pending'
          and pe.evidence->>'transaction_status' = 'capture'
          and pe.evidence->>'fraud_status' = 'challenge'
      )
    order by orders.id
    limit p_limit
    for update skip locked
  loop
    begin
      r := public.transition_order_inventory(o.id, 'expire', '', 'Reservation expired.', null);
      results := results || jsonb_build_array(r);
    exception when others then
      results := results || jsonb_build_array(jsonb_build_object(
        'success', false,
        'order_id', o.id,
        'error', sqlerrm,
        'code', sqlstate
      ));
    end;
  end loop;

  return results;
end;
$$;

revoke all on function public.expire_order_reservations(integer) from public, anon, authenticated;
grant execute on function public.expire_order_reservations(integer) to service_role;

-- A22: Enforce full settled payment_attempts invariant in prepare_shipping_dispatch for non-demo.
create or replace function public.prepare_shipping_dispatch(
  p_order_id text,
  p_request jsonb,
  p_environment text,
  p_actor text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'Order not found.');
  end if;
  if exists (select 1 from public.shipping_operations where order_id = p_order_id and request_key is not null) then
    return jsonb_build_object('success', false, 'error', 'Use the individual parcel operations to reconcile split shipments.');
  end if;
  if not exists (select 1 from public.shipping_operations where order_id = p_order_id) then
    if exists (select 1 from public.payment_attempts where order_id = p_order_id and state = 'review')
      or (
        p_environment <> 'demo'
        and not exists (
          select 1
          from public.payment_attempts
          where order_id = o.id
            and state = 'settled'
            and transaction_id = o.payment_reference
            and amount = o.total
            and environment = case when p_environment = 'test' then 'sandbox' else 'production' end
        )
      )
    then
      return jsonb_build_object('success', false, 'error', 'Payment requires reconciliation before shipping.');
    end if;
    if exists (select 1 from public.refund_operations where order_id = p_order_id)
      or exists (select 1 from public.return_receipts where order_id = p_order_id)
    then
      return jsonb_build_object('success', false, 'error', 'Refunded or returned goods need fulfillment review before any new shipment.');
    end if;
    if p_environment <> 'demo'
      and (
        p_request->'_packing'->>'confirmed' is distinct from 'true'
        or (p_request->>'courier_insurance')::numeric is distinct from (o.courier_info->'quote_insurance'->>'value')::numeric
        or p_request->>'courier_insurance' is null
      )
    then
      return jsonb_build_object('success', false, 'error', 'Confirm saved packing measurements and full-value insurance before dispatch.');
    end if;
  end if;
  return public.prepare_pre_refund_shipping_dispatch(p_order_id, p_request, p_environment, p_actor);
end;
$$;

revoke all on function public.prepare_shipping_dispatch(text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.prepare_shipping_dispatch(text, jsonb, text, text) to service_role;

insert into public.application_schema_versions(version)
values ('20261211140000_ops_reliability_and_dispatch_guards')
on conflict (version) do nothing;

commit;
