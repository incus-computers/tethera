begin;

alter table public.fulfillments add column if not exists package_snapshot jsonb;

create or replace function public.shipment_insurance_handoff(p_status text, p_picked_up boolean, p_requested numeric, p_confirmed numeric)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_requested > 0 and p_requested = p_confirmed then null
    when p_picked_up or p_status = 'returned' then 'pickup_review'
    when p_status in ('failed', 'cancelled', 'rejected') then null
    else 'hold'
  end;
$$;

create or replace function public.refresh_shipping_order_progress(p_order_id text, p_courier_info jsonb)
returns public.orders language plpgsql set search_path = '' as $$
declare
  current_order public.orders;
  next_status text;
  courier jsonb;
  handoff text;
  all_delivered boolean;
  all_shipped boolean;
begin
  select * into strict current_order from public.orders where id = p_order_id for update;
  select case
      when bool_or(f.package_snapshot->>'insurance_handoff' = 'pickup_review') then 'pickup_review'
      when bool_or(f.package_snapshot->>'insurance_handoff' = 'hold') then 'hold'
    end into handoff
    from public.fulfillments f where f.order_id = p_order_id;
  courier := coalesce(p_courier_info, current_order.courier_info, '{}'::jsonb) - 'insurance_handoff';
  if handoff is not null then courier := courier || jsonb_build_object('insurance_handoff', handoff); end if;

  next_status := current_order.status;
  if current_order.paid_at is not null and current_order.status not in
    ('cancelled','refunded','partially_refunded','finished','collected','completed','delivered') then
    select bool_and(delivered >= quantity), bool_and(shipped >= quantity)
      into all_delivered, all_shipped
      from (
        select line.quantity,
          coalesce(sum(a.quantity) filter (where f.status = 'delivered'), 0) as delivered,
          coalesce(sum(a.quantity) filter (where f.status in ('shipped','in_transit','delivered')), 0) as shipped
        from public.order_items line
        left join public.fulfillment_items a on a.order_item_id = line.id
        left join public.fulfillments f on f.id = a.fulfillment_id and f.order_id = p_order_id
        where line.order_id = p_order_id and line.product_id is not null
        group by line.id, line.quantity
      ) quantities;
    next_status := case
      when handoff is not null then 'finding_courier'
      when all_delivered then 'delivery_arrived'
      when exists (select 1 from public.fulfillments where order_id = p_order_id and status in ('failed','cancelled')) then 'courier_failed'
      when all_shipped then 'on_delivery'
      when exists (select 1 from public.fulfillments where order_id = p_order_id and status in ('shipped','in_transit','delivered')) then 'partially_fulfilled'
      else 'finding_courier'
    end;
  end if;
  if (current_order.status, current_order.courier_info) is distinct from (next_status, courier) then
    update public.orders set status = next_status, courier_info = courier, updated_at = now()
      where id = p_order_id returning * into current_order;
  end if;
  return current_order;
end;
$$;

create or replace function public.apply_shipping_evidence(p_operation_id text, p_evidence jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  shipment public.shipping_operations;
  current_order public.orders;
  parcel public.fulfillments;
  order_id_value text;
  provider_status text := p_evidence->>'status';
  provider_id_value text := p_evidence->>'provider_id';
  carrier_cost_value numeric := (p_evidence->>'carrier_cost')::numeric;
  evidence_rank integer;
  evidence_key text;
  requested numeric;
  confirmed numeric;
  handoff text;
  carrier_terminal boolean;
  blocked_order boolean;
  courier jsonb;
begin
  select order_id into order_id_value from public.shipping_operations where id = p_operation_id;
  select * into current_order from public.orders where id = order_id_value for update;
  select * into shipment from public.shipping_operations where id = p_operation_id for update;
  if not found or p_evidence->>'reference_id' is distinct from shipment.reference_id
    or coalesce(length(provider_id_value), 0) not between 1 and 100
    or (shipment.provider_id is not null and shipment.provider_id <> provider_id_value) then
    raise exception using errcode = '22023', message = 'Shipment identity mismatch';
  end if;

  evidence_rank := case provider_status when 'confirmed' then 0 when 'scheduled' then 0
    when 'allocated' then 1 when 'picking_up' then 2 when 'picked' then 3 when 'in_transit' then 4
    when 'dropping_off' then 5 when 'delivered' then 6 when 'cancelled' then 7
    when 'rejected' then 7 when 'failed' then 7 when 'returned' then 7 end;
  if evidence_rank is null or carrier_cost_value < 0 or carrier_cost_value <> trunc(carrier_cost_value) then
    raise exception using errcode = '22023', message = 'Invalid shipping evidence';
  end if;
  evidence_key := encode(sha256(convert_to(p_evidence::text, 'UTF8')), 'hex');
  insert into public.shipping_events(operation_id, event_key, evidence)
    values (shipment.id, evidence_key, p_evidence) on conflict do nothing;
  if not found then
    return jsonb_build_object('success', true, 'replayed', true, 'operation', to_jsonb(shipment), 'order', to_jsonb(current_order));
  end if;
  if carrier_cost_value is not null then
    insert into public.shipping_carrier_costs(operation_id, carrier_cost) values (shipment.id, carrier_cost_value) on conflict do nothing;
  end if;

  -- Retain reordered events for review. Only the current carrier stage may change coverage.
  carrier_terminal := coalesce(shipment.shipment_status in ('delivered','failed','rejected','cancelled','returned'), false);
  if evidence_rank < shipment.progress or (carrier_terminal and provider_status <> shipment.shipment_status) then
    return jsonb_build_object('success', true, 'replayed', false, 'operation', to_jsonb(shipment), 'order', to_jsonb(current_order));
  end if;
  blocked_order := current_order.paid_at is null or current_order.status in
    ('cancelled','refunded','partially_refunded','collected','finished','completed','delivered');
  if blocked_order and not carrier_terminal then
    update public.shipping_operations set state = 'review', provider_id = provider_id_value, evidence = p_evidence, updated_at = now()
      where id = shipment.id returning * into shipment;
    return jsonb_build_object('success', true, 'review', true, 'operation', to_jsonb(shipment), 'order', to_jsonb(current_order));
  end if;

  select * into strict parcel from public.fulfillments where id = shipment.fulfillment_id for update;
  requested := (shipment.request->>'courier_insurance')::numeric;
  confirmed := coalesce((p_evidence->>'insured_value')::numeric, (parcel.package_snapshot->>'insurance_confirmed')::numeric);
  handoff := public.shipment_insurance_handoff(provider_status,
    parcel.shipped_at is not null or parcel.status in ('shipped','in_transit','delivered') or evidence_rank between 3 and 6,
    requested, confirmed);

  update public.shipping_operations set provider_id = provider_id_value, shipment_status = provider_status,
    evidence = p_evidence, progress = evidence_rank, updated_at = now(),
    state = case when evidence_rank = 7 or handoff is not null or blocked_order then 'review' else 'booked' end
    where id = shipment.id returning * into shipment;
  update public.fulfillments set waybill_id = coalesce(p_evidence->>'waybill_id', waybill_id),
    tracking_url = coalesce(p_evidence->>'tracking_url', tracking_url),
    status = case when evidence_rank = 6 then 'delivered' when evidence_rank = 7 then 'failed' when evidence_rank >= 3 then 'shipped' else 'processing' end,
    shipped_at = case when evidence_rank between 3 and 6 then coalesce(shipped_at, now()) else shipped_at end,
    delivered_at = case when evidence_rank = 6 then coalesce(delivered_at, now()) else delivered_at end,
    package_snapshot = coalesce(package_snapshot, '{}'::jsonb) || jsonb_build_object(
      'insurance_requested', requested, 'insurance_confirmed', confirmed,
      'insurance_fee', coalesce((p_evidence->>'insurance_fee')::numeric, (package_snapshot->>'insurance_fee')::numeric),
      'insurance_status', case when requested > 0 and requested = confirmed then 'confirmed' else 'review' end,
      'insurance_handoff', handoff,
      'insurance_incident_at', coalesce(package_snapshot->>'insurance_incident_at', case when handoff = 'pickup_review' then now()::text end)
    ), updated_at = now()
    where id = parcel.id returning * into parcel;

  courier := coalesce(current_order.courier_info, '{}'::jsonb)
    || jsonb_build_object('provider', 'biteship', 'biteship_order_id', provider_id_value, 'status', provider_status)
    || jsonb_strip_nulls(p_evidence - 'provider_id' - 'reference_id' - 'carrier_cost');
  if handoff is null and parcel.shipped_at is not null then
    courier := courier || jsonb_build_object('dispatched_at', coalesce(courier->>'dispatched_at', parcel.shipped_at::text));
  end if;
  current_order := public.refresh_shipping_order_progress(order_id_value, courier);
  return jsonb_build_object('success', true, 'replayed', false, 'operation', to_jsonb(shipment), 'order', to_jsonb(current_order));
end;
$$;

revoke all on function public.shipment_insurance_handoff(text,boolean,numeric,numeric),
  public.refresh_shipping_order_progress(text,jsonb) from public,anon,authenticated,service_role;

-- Recover confirmation from existing carrier evidence if the package snapshot is missing.
-- Bookings without proof of full coverage stay on hold or in pickup review.
with booking_evidence as (
  select f.id, coalesce(s.shipment_status, f.status) as carrier_status,
    f.shipped_at is not null or f.status in ('shipped','in_transit','delivered') as picked_up,
    (s.request->>'courier_insurance')::numeric as requested,
    coalesce((f.package_snapshot->>'insurance_confirmed')::numeric, (s.evidence->>'insured_value')::numeric) as confirmed,
    coalesce((f.package_snapshot->>'insurance_fee')::numeric, (s.evidence->>'insurance_fee')::numeric) as fee
  from public.shipping_operations s join public.fulfillments f on f.id = s.fulfillment_id
), booking_handoffs as (
  select *, public.shipment_insurance_handoff(carrier_status, picked_up, requested, confirmed) as handoff
  from booking_evidence
)
update public.fulfillments f set package_snapshot = coalesce(f.package_snapshot, '{}'::jsonb) || jsonb_build_object(
  'insurance_requested', b.requested, 'insurance_confirmed', b.confirmed, 'insurance_fee', b.fee,
  'insurance_status', case when b.requested > 0 and b.requested = b.confirmed then 'confirmed' else 'review' end,
  'insurance_handoff', b.handoff,
  'insurance_incident_at', coalesce(f.package_snapshot->>'insurance_incident_at', case when b.handoff = 'pickup_review' then now()::text end)
) from booking_handoffs b where f.id = b.id and (b.handoff is not null or f.package_snapshot->>'insurance_status' is null);

update public.shipping_operations s set state = 'review'
  from public.fulfillments f where f.id = s.fulfillment_id and f.package_snapshot->>'insurance_handoff' is not null;

do $$
declare affected text;
begin
  for affected in select distinct order_id from public.fulfillments where package_snapshot->>'insurance_handoff' is not null loop
    perform public.refresh_shipping_order_progress(affected, null);
  end loop;
end;
$$;

insert into public.application_schema_versions(version) values ('20261204120000_shipping_insurance_handoff') on conflict (version) do nothing;

commit;
