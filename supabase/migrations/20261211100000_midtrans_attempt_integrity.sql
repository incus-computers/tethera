begin;

create or replace function public.prepare_midtrans_attempt(
  p_order_id text,
  p_environment text,
  p_merchant_id text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  a public.payment_attempts;
  v_id text := gen_random_uuid()::text;
begin
  if p_environment not in ('sandbox', 'production')
    or p_merchant_id is null
    or length(p_merchant_id) not between 1 and 100
  then
    raise exception using errcode = '22023', message = 'Invalid gateway configuration';
  end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'Order not found.');
  end if;

  select * into a from public.payment_attempts where order_id = o.id for update;
  if found then
    if o.status = 'cancelled'
      and o.paid_at is null
      and a.state in ('creating', 'pending')
      and a.transaction_id is null
      and a.expires_at <= now()
    then
      update public.payment_attempts
      set state = 'cancelled', updated_at = now()
      where id = a.id
      returning * into a;
      return jsonb_build_object('success', false, 'error', 'Order has no active payment reservation.', 'attempt', to_jsonb(a));
    end if;
    return jsonb_build_object('success', true, 'may_create', false, 'attempt', to_jsonb(a));
  end if;

  if o.paid_at is not null
    or o.status not in ('pending_payment', 'order_received')
    or not exists (select 1 from public.inventory_reservations where order_id = o.id and status = 'reserved')
    or exists (
      select 1
      from public.inventory_reservations
      where order_id = o.id
        and (status <> 'reserved' or expires_at <= now() + interval '2 minutes')
    )
  then
    return jsonb_build_object('success', false, 'error', 'Order has no active payment reservation.');
  end if;

  insert into public.payment_attempts(
    id, order_id, provider_order_id, amount, merchant_id, environment, expires_at
  )
  values (
    v_id,
    o.id,
    'PAY-' || v_id,
    o.total,
    p_merchant_id,
    p_environment,
    (select min(expires_at) from public.inventory_reservations where order_id = o.id and status = 'reserved')
  )
  returning * into a;

  return jsonb_build_object('success', true, 'may_create', true, 'attempt', to_jsonb(a));
end;
$$;

create or replace function public.close_abandoned_midtrans_attempt(
  p_attempt_id text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  a public.payment_attempts;
  v_order_id text;
  r jsonb;
begin
  select order_id into v_order_id from public.payment_attempts where id = p_attempt_id;
  if not found then
    raise exception using errcode = '22023', message = 'Unknown payment attempt';
  end if;

  select * into o from public.orders where id = v_order_id for update;
  select * into a from public.payment_attempts where id = p_attempt_id for update;

  if a.state not in ('creating', 'pending') or a.transaction_id is not null then
    return jsonb_build_object('state', a.state, 'closed', false);
  end if;

  if o.paid_at is not null then
    return jsonb_build_object('state', a.state, 'closed', false);
  end if;

  if o.status <> 'cancelled' and a.expires_at > now() then
    return jsonb_build_object('state', a.state, 'closed', false);
  end if;

  if o.status <> 'cancelled' then
    r := public.transition_order_inventory(
      a.order_id,
      'cancel',
      '',
      'Abandoned payment session expired.',
      a.amount
    );
    if not coalesce((r->>'success')::boolean, false) then
      return jsonb_build_object('state', a.state, 'closed', false);
    end if;
  end if;

  update public.payment_attempts
  set state = 'cancelled', updated_at = now()
  where id = a.id;

  return jsonb_build_object('state', 'cancelled', 'closed', true);
end;
$$;

create or replace function public.apply_midtrans_evidence(
  p_attempt_id text,
  p_evidence jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.payment_attempts;
  r jsonb;
  v_key text;
  v_status text := p_evidence->>'transaction_status';
  v_fraud text := coalesce(p_evidence->>'fraud_status', '');
  v_tx text := p_evidence->>'transaction_id';
  v_settle boolean;
  v_cancel boolean;
  v_retriable_fail boolean;
  v_post_capture_reversal boolean;
  v_chargeback boolean;
  v_order_id text;
  v_state text;
  v_pin_tx boolean := true;
begin
  -- Order before attempt matches preparation lock order and the inventory worker.
  select order_id into v_order_id from public.payment_attempts where id = p_attempt_id;
  perform 1 from public.orders where id = v_order_id for update;
  select * into a from public.payment_attempts where id = p_attempt_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'Unknown payment attempt';
  end if;

  if p_evidence->>'order_id' is distinct from a.provider_order_id
    or p_evidence->>'merchant_id' is distinct from a.merchant_id
    or p_evidence->>'currency' is distinct from 'IDR'
    or (p_evidence->>'gross_amount')::numeric is distinct from a.amount
    or coalesce(length(v_tx), 0) not between 1 and 200
    or v_status is null
    or v_status not in (
      'pending', 'authorize', 'capture', 'settlement',
      'cancel', 'deny', 'expire', 'failure',
      'refund', 'partial_refund', 'chargeback', 'partial_chargeback'
    )
  then
    raise exception using errcode = '22023', message = 'Payment evidence mismatch';
  end if;

  v_settle := (v_status = 'settlement' and coalesce(p_evidence->>'fraud_status', 'accept') = 'accept')
    or (v_status = 'capture' and p_evidence->>'fraud_status' = 'accept');

  -- Allow a late settled transaction on a cancelled attempt to surface in review rather than
  -- throwing 22023 and losing visibility into captured funds.
  if a.transaction_id is not null and a.transaction_id is distinct from v_tx then
    if not (a.state = 'cancelled' and v_settle) then
      raise exception using errcode = '22023', message = 'Payment evidence mismatch';
    end if;
  end if;

  v_key := v_tx || ':' || v_status || ':' || v_fraud;
  if exists (select 1 from public.payment_events where attempt_id = a.id and event_key = v_key) then
    return jsonb_build_object('state', a.state, 'replayed', true);
  end if;

  v_chargeback := v_status in ('chargeback', 'partial_chargeback');
  v_post_capture_reversal := a.state = 'settled'
    and (v_status in ('cancel', 'deny', 'failure') or (v_status = 'capture' and v_fraud = 'deny'));
  v_retriable_fail := (v_status in ('deny', 'failure') or (v_status = 'capture' and v_fraud = 'deny'))
    and a.state in ('creating', 'pending')
    and a.expires_at > now();
  v_cancel := v_status in ('cancel', 'expire')
    or ((v_status in ('deny', 'failure') or (v_status = 'capture' and v_fraud = 'deny')) and not v_retriable_fail);
  v_state := a.state;

  if v_chargeback or v_post_capture_reversal then
    v_state := 'review';
  elsif v_status in ('refund', 'partial_refund') then
    v_state := 'review';
  elsif v_settle then
    if a.state = 'cancelled' then
      v_state := 'review';
    else
      r := public.transition_order_inventory(a.order_id, 'settle', v_tx, '', a.amount);
      v_state := case when (r->>'success')::boolean then 'settled' else 'review' end;
    end if;
  elsif v_retriable_fail then
    -- Keep Snap session open while stock reservation is live so buyer can retry another card/channel.
    v_state := 'pending';
    v_pin_tx := false;
  elsif v_cancel and a.state not in ('settled', 'review') then
    r := public.transition_order_inventory(a.order_id, 'cancel', '', 'Provider cancelled or expired payment.', a.amount);
    v_state := case when (r->>'success')::boolean then 'cancelled' else 'review' end;
  elsif a.state = 'creating' then
    v_state := 'pending';
  end if;

  update public.payment_attempts
  set
    state = v_state,
    transaction_id = case when v_pin_tx then v_tx else a.transaction_id end,
    updated_at = now()
  where id = a.id;

  insert into public.payment_events(attempt_id, event_key, evidence, outcome)
  values (a.id, v_key, p_evidence, jsonb_build_object('state', v_state, 'inventory', r));

  if v_state in ('settled', 'review') then
    insert into public.payment_outbox(id, attempt_id, order_id, kind)
    values (
      a.id || ':' || v_state,
      a.id,
      a.order_id,
      case when v_state = 'settled' then 'payment_settled' else 'payment_review' end
    )
    on conflict do nothing;
  end if;

  return jsonb_build_object('state', v_state, 'replayed', false);
end;
$$;

revoke all on function
  public.prepare_midtrans_attempt(text, text, text),
  public.close_abandoned_midtrans_attempt(text),
  public.apply_midtrans_evidence(text, jsonb)
from public, anon, authenticated;

grant execute on function
  public.prepare_midtrans_attempt(text, text, text),
  public.close_abandoned_midtrans_attempt(text),
  public.apply_midtrans_evidence(text, jsonb)
to service_role;

insert into public.application_schema_versions(version)
values ('20261211100000_midtrans_attempt_integrity')
on conflict (version) do nothing;

commit;
