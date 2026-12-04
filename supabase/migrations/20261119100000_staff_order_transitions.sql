begin;

create function public.ensure_ready_pickup_code()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.fulfillment_type = 'click_and_collect' and new.paid_at is not null
     and new.status = 'ready_for_pickup' and coalesce(new.pickup_code, '') !~ '^[0-9]{4}$' then
    new.pickup_code := (1000 + (('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint % 9000))::text;
  end if;
  return new;
end;
$$;
revoke all on function public.ensure_ready_pickup_code() from public, anon, authenticated, service_role;
create trigger ensure_ready_pickup_code before insert or update of status, paid_at on public.orders
  for each row execute function public.ensure_ready_pickup_code();

-- Issue an owner-visible code for historical paid pickups that are already ready.
update public.orders set status = status
  where fulfillment_type = 'click_and_collect' and paid_at is not null
    and status = 'ready_for_pickup' and coalesce(pickup_code, '') !~ '^[0-9]{4}$';

create function public.apply_staff_order_change(p_order_id text, p_change jsonb, p_actor jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  before_order public.orders;
  after_order public.orders;
  target text := p_change->>'nextStatus';
  expected text := p_change->>'expectedStatus';
  handoff text := p_change->>'pickupCode';
  payment_state text;
  allowed_target text;
  cancellation jsonb;
  action text;
begin
  if jsonb_typeof(p_change) is distinct from 'object'
     or coalesce(p_actor->>'id', '') = ''
     or (p_change ? 'notes' and (jsonb_typeof(p_change->'notes') not in ('string','null') or length(p_change->>'notes') > 10000))
     or (target is null and not (p_change ? 'notes'))
     or (target is not null and coalesce(expected, '') = '')
     or (target = 'collected' and (jsonb_typeof(p_change->'pickupCode') is distinct from 'string' or coalesce(handoff, '') !~ '^[0-9]{4}$'))
     or (handoff is not null and target is distinct from 'collected')
     or (target is not null and target <> 'cancelled' and p_change ? 'notes')
     or (p_change - array['nextStatus','expectedStatus','notes','pickupCode'] <> '{}'::jsonb) then
    raise exception using errcode = '22023', message = 'Invalid staff order change.';
  end if;

  -- Match payment, refund, shipment and inventory lock ordering.
  select * into before_order from public.orders where id = p_order_id for update;
  if not found then raise exception using errcode = 'PT404', message = 'Order not found.'; end if;
  if target is null then
    if before_order.notes is not distinct from (p_change->>'notes') then
      return jsonb_build_object('success', true, 'order', to_jsonb(before_order) - 'pickup_code');
    end if;
    update public.orders set notes = p_change->>'notes', updated_at = now()
      where id = p_order_id returning * into after_order;
    action := 'ORDER_UPDATED';
  else
    if before_order.status is distinct from expected then
      raise exception using errcode = 'PT409', message = 'The order has changed. Refresh it before continuing.';
    end if;
    select state into payment_state from public.payment_attempts where order_id = p_order_id for update;
    if target = 'cancelled' then
      if before_order.paid_at is not null or before_order.status not in ('pending_payment','order_received') then
        raise exception using errcode = 'PT409', message = 'Only unpaid orders awaiting payment can be cancelled here.';
      end if;
      if payment_state is not null and payment_state <> 'cancelled' then
        raise exception using errcode = 'PT409', message = 'Midtrans has an active payment attempt. Wait for payment reconciliation.';
      end if;
      cancellation := public.transition_order_inventory(p_order_id, 'cancel', '', coalesce(nullif(p_change->>'notes', ''), 'Cancelled by staff.'), null);
      if not coalesce((cancellation->>'success')::boolean, false) then
        raise exception using errcode = 'PT409', message = 'Cancellation requires an active, consistent inventory reservation.';
      end if;
      select * into strict after_order from public.orders where id = p_order_id;
      action := 'ORDER_STATUS_CHANGED';
    else
      if before_order.paid_at is null or (payment_state is not null and payment_state <> 'settled') then
        raise exception using errcode = 'PT409', message = 'Verified payment is required before fulfillment.';
      end if;
      if exists (select 1 from public.refund_operations where order_id = p_order_id and state <> 'completed')
         or exists (select 1 from public.return_requests where order_id = p_order_id and status not in ('rejected','completed')) then
        raise exception using errcode = 'PT409', message = 'Resolve the outstanding refund or return before changing fulfillment.';
      end if;
      if exists (select 1 from public.shipping_operations where order_id = p_order_id)
         or exists (select 1 from public.fulfillments where order_id = p_order_id) then
        raise exception using errcode = 'PT409', message = 'Use the shipment workflow for this order.';
      end if;
      allowed_target := case
        when before_order.status in ('order_accepted','payment_received','processing') then 'finding_stock'
        when before_order.status in ('assembly_in_progress','assembling') then 'testing_bench'
        when before_order.status in ('finding_stock','testing_bench','quality_check','packed')
          then case when before_order.fulfillment_type = 'delivery' then 'ready_for_dispatch' else 'ready_for_pickup' end
        when before_order.status = 'ready_for_pickup' and before_order.fulfillment_type = 'click_and_collect' then 'collected'
      end;
      if target is distinct from allowed_target then
        raise exception using errcode = 'PT409', message = 'This status change is unavailable. Use the next fulfillment action or the payment, refund, or shipment workflow.';
      end if;
      if target = 'collected' then
        if coalesce(before_order.pickup_code, '') !~ '^[0-9]{4}$' then
          raise exception using errcode = 'PT409', message = 'This order has no valid pickup code. Contact a manager.';
        end if;
        -- Return a safe error to commit the attempt counter even when verification fails.
        if not public.consume_auth_rate_limit(encode(sha256(convert_to('staff-pickup:' || p_order_id, 'UTF8')), 'hex'), 5) then
          return jsonb_build_object('success', false, 'status', 429, 'error', 'Too many pickup attempts. Try again later.');
        end if;
        if handoff is distinct from before_order.pickup_code then
          return jsonb_build_object('success', false, 'status', 403, 'error', 'The pickup code does not match this order.');
        end if;
      end if;
      update public.orders set status = target, updated_at = now()
        where id = p_order_id returning * into after_order;
      action := case when target = 'collected' then 'ORDER_PICKUP_CONFIRMED' else 'ORDER_STATUS_CHANGED' end;
    end if;
  end if;

  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, before_state, after_state, ip_address, user_agent)
    values(p_actor->>'id', p_actor->>'name', p_actor->>'role', action, 'order', p_order_id,
      jsonb_build_object('status', before_order.status, 'notes', before_order.notes),
      jsonb_build_object('status', after_order.status, 'notes', after_order.notes), p_actor->>'ip', p_actor->>'userAgent');
  return jsonb_build_object('success', true, 'order', to_jsonb(after_order) - 'pickup_code');
end;
$$;
revoke all on function public.apply_staff_order_change(text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.apply_staff_order_change(text,jsonb,jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261119100000_staff_order_transitions');
alter function public.application_schema_health() rename to application_staff_inventory_schema_health;
revoke all on function public.application_staff_inventory_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_staff_inventory_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261119100000_staff_order_transitions')
    and exists (select 1 from pg_trigger where tgrelid = 'public.orders'::regclass
      and tgname = 'ensure_ready_pickup_code' and tgenabled in ('O','A'))
    and not has_function_privilege('anon', 'public.apply_staff_order_change(text,jsonb,jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.apply_staff_order_change(text,jsonb,jsonb)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.apply_staff_order_change(text,jsonb,jsonb)', 'EXECUTE');
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
