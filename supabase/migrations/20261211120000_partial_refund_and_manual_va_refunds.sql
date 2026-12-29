begin;

alter table public.orders
  add column if not exists refund_status text default 'none'
  check (refund_status is null or refund_status in ('none', 'partially_refunded', 'refunded'));

-- Backfill refund_status for any existing refunded / partially_refunded orders.
update public.orders
set refund_status = case
  when status = 'refunded' then 'refunded'
  when status = 'partially_refunded' then 'partially_refunded'
  else refund_status
end
where status in ('refunded', 'partially_refunded');

create or replace function public.apply_refund_evidence(
  p_operation_id text,
  p_evidence jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r public.refund_operations;
  a public.payment_attempts;
  o public.orders;
  f public.refunds;
  v_order text;
  v_refund jsonb := p_evidence->'refund';
  v_total numeric;
  v_confirmed boolean;
  v_key text;
  v_full boolean;
begin
  select order_id into v_order from public.refund_operations where id = p_operation_id;
  select * into o from public.orders where id = v_order for update;
  select * into r from public.refund_operations where id = p_operation_id for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Refund operation not found';
  end if;
  if r.environment <> 'demo' then
    select * into a from public.payment_attempts where id = r.attempt_id;
    if p_evidence->>'order_id' is distinct from a.provider_order_id
      or p_evidence->>'transaction_id' is distinct from a.transaction_id
      or p_evidence->>'merchant_id' is distinct from a.merchant_id
      or p_evidence->>'currency' is distinct from 'IDR'
      or (p_evidence->>'gross_amount')::numeric is distinct from a.amount
    then
      raise exception using errcode = 'PT409', message = 'Refund payment evidence mismatch';
    end if;
  end if;
  if v_refund is not null and v_refund <> 'null'::jsonb
    and (
      v_refund->>'key' is distinct from r.request_key
      or (v_refund->>'amount')::numeric is distinct from r.amount
      or coalesce(length(v_refund->>'id'), 0) not between 1 and 200
    )
  then
    raise exception using errcode = 'PT409', message = 'Refund identity or amount mismatch';
  end if;

  v_key := encode(sha256(convert_to(p_evidence::text, 'UTF8')), 'hex');
  insert into public.refund_events(operation_id, event_key, evidence)
  values (r.id, v_key, p_evidence)
  on conflict do nothing;

  if r.state = 'completed' then
    select * into f from public.refunds where operation_id = r.id;
    return jsonb_build_object(
      'operation', to_jsonb(r),
      'refund', to_jsonb(f),
      'orderStatus', o.status,
      'refundStatus', o.refund_status,
      'replayed', true
    );
  end if;

  v_confirmed := coalesce(v_refund->>'method' = 'online' or length(v_refund->>'bank_confirmed_at') > 0, false);
  if not v_confirmed then
    update public.refund_operations
    set state = case when v_refund is null or v_refund = 'null'::jsonb then 'review' else 'pending' end,
        evidence = p_evidence,
        updated_at = now()
    where id = r.id
    returning * into r;
    return jsonb_build_object(
      'operation', to_jsonb(r),
      'orderStatus', o.status,
      'refundStatus', o.refund_status,
      'pending', true
    );
  end if;

  select coalesce(sum(amount), 0) into v_total
  from public.refunds
  where order_id = o.id and status = 'completed';

  if v_total + r.amount > o.total or (p_evidence->>'refund_total')::numeric is distinct from v_total + r.amount then
    raise exception using errcode = 'PT409', message = 'Cumulative refund needs reconciliation';
  end if;

  insert into public.refunds(
    id, refund_number, order_id, return_request_id, amount, currency,
    gateway_refund_id, restock_inventory, reason, processed_by, status, operation_id
  )
  values (
    r.id, 'REF-' || r.id, o.id, r.return_request_id, r.amount, 'IDR',
    v_refund->>'id', false, r.reason, r.actor, 'completed', r.id
  )
  returning * into f;

  update public.refund_operations
  set state = 'completed',
      provider_refund_id = v_refund->>'id',
      evidence = p_evidence,
      updated_at = now()
  where id = r.id
  returning * into r;

  -- Decouple partial refunds from physical fulfillment status so remaining paid items
  -- can still be picked, dispatched, delivered, or collected.
  v_full := (v_total + r.amount = o.total);
  update public.orders
  set refund_status = case when v_full then 'refunded' else 'partially_refunded' end,
      status = case when v_full then 'refunded' else status end,
      updated_at = now()
  where id = o.id
  returning * into o;

  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, after_state)
  values (
    r.actor, r.actor, 'ADMIN', 'REFUND_CONFIRMED', 'refund', r.id,
    jsonb_build_object('amount', r.amount, 'order_id', o.id, 'order_status', o.status, 'refund_status', o.refund_status)
  );

  return jsonb_build_object(
    'operation', to_jsonb(r),
    'refund', to_jsonb(f),
    'orderStatus', o.status,
    'refundStatus', o.refund_status,
    'pending', false
  );
end;
$$;

-- Keep reconciled partial refunds out of payment_attempts.state = 'review' so remaining
-- paid items are not blocked in staff fulfillment or payment reconciliation.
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
  v_has_reconciled_partial boolean;
  v_order_id text;
  v_state text;
  v_pin_tx boolean := true;
begin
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
  v_has_reconciled_partial := v_status = 'partial_refund'
    and a.state = 'settled'
    and exists (
      select 1 from public.refund_operations ro
      where ro.order_id = a.order_id and ro.state = 'completed'
    );
  v_state := a.state;

  if v_chargeback or v_post_capture_reversal then
    v_state := 'review';
  elsif v_status = 'refund' then
    v_state := 'review';
  elsif v_status = 'partial_refund' then
    v_state := case when v_has_reconciled_partial then 'settled' else 'review' end;
  elsif v_settle then
    if a.state = 'cancelled' then
      v_state := 'review';
    else
      r := public.transition_order_inventory(a.order_id, 'settle', v_tx, '', a.amount);
      v_state := case when (r->>'success')::boolean then 'settled' else 'review' end;
    end if;
  elsif v_retriable_fail then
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

-- Audited SUPER_ADMIN manual refund RPC for Virtual Account / Bank Transfer orders.
create or replace function public.record_manual_refund(
  p_key text,
  p_fingerprint text,
  p_input jsonb,
  p_environment text,
  p_actor text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  r public.refund_operations;
  f public.refunds;
  v_total numeric;
  v_amount numeric := (p_input->>'amount')::numeric;
  v_ref text := trim(coalesce(p_input->>'transfer_reference', ''));
  v_bank text := trim(coalesce(p_input->>'bank_name', ''));
  v_reason text := trim(coalesce(p_input->>'reason', ''));
  v_id text := gen_random_uuid()::text;
  v_provider_ref text;
  v_evidence jsonb;
  v_full boolean;
begin
  if p_key !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or p_environment not in ('demo', 'sandbox', 'production')
    or length(p_fingerprint) <> 64
    or v_amount is null or v_amount <= 0 or v_amount <> trunc(v_amount)
    or length(v_reason) not between 1 and 255
    or length(v_ref) not between 3 and 120
    or length(v_bank) > 80
  then
    raise exception using errcode = '22023', message = 'Invalid manual refund request';
  end if;

  select * into o from public.orders where id = p_input->>'order_id' for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Order not found';
  end if;

  select * into r from public.refund_operations where request_key = p_key;
  if found then
    if r.order_id <> o.id or r.fingerprint <> p_fingerprint or r.environment <> p_environment then
      raise exception using errcode = 'PT409', message = 'Refund key conflicts with the existing request';
    end if;
    select * into f from public.refunds where operation_id = r.id;
    return jsonb_build_object(
      'operation', to_jsonb(r),
      'refund', to_jsonb(f),
      'orderStatus', o.status,
      'refundStatus', o.refund_status,
      'replayed', true,
      'pending', false
    );
  end if;

  if o.paid_at is null or o.status = 'cancelled' then
    raise exception using errcode = 'PT409', message = 'Paid order required';
  end if;
  if p_input->>'return_request_id' is not null
    and not exists (
      select 1 from public.return_requests
      where id = p_input->>'return_request_id'
        and order_id = o.id
        and status not in ('requested', 'rejected')
    )
  then
    raise exception using errcode = 'PT409', message = 'Approved return must belong to this order';
  end if;
  if exists (select 1 from public.refund_operations where order_id = o.id and state <> 'completed') then
    raise exception using errcode = 'PT409', message = 'Reconcile the unresolved refund first';
  end if;

  select coalesce(sum(amount), 0) into v_total
  from public.refunds
  where order_id = o.id and status = 'completed';

  if v_total + v_amount > o.total then
    raise exception using errcode = 'PT409', message = 'Refund exceeds remaining paid amount';
  end if;

  v_provider_ref := 'MANUAL-' || v_ref;
  v_evidence := jsonb_build_object(
    'manual', true,
    'method', 'bank_transfer',
    'transfer_reference', v_ref,
    'bank_name', nullif(v_bank, ''),
    'account_number', nullif(btrim(coalesce(p_input->>'account_number', '')), ''),
    'account_holder', nullif(btrim(coalesce(p_input->>'account_holder', '')), ''),
    'transferred_at', nullif(btrim(coalesce(p_input->>'transferred_at', '')), ''),
    'proof_image_url', nullif(btrim(coalesce(p_input->>'proof_image_url', '')), ''),
    'operator_notes', nullif(btrim(coalesce(p_input->>'operator_notes', '')), ''),
    'refund_total', v_total + v_amount,
    'recorded_by', p_actor,
    'recorded_at', now()
  );

  insert into public.refund_operations(
    id, order_id, attempt_id, request_key, fingerprint, amount, reason,
    return_request_id, actor, environment, state, provider_refund_id, evidence
  )
  values (
    v_id, o.id, null, p_key, p_fingerprint, v_amount, v_reason,
    p_input->>'return_request_id', p_actor, p_environment, 'completed', v_provider_ref, v_evidence
  )
  returning * into r;

  insert into public.refund_events(operation_id, event_key, evidence)
  values (r.id, encode(sha256(convert_to(v_evidence::text, 'UTF8')), 'hex'), v_evidence)
  on conflict do nothing;

  insert into public.refunds(
    id, refund_number, order_id, return_request_id, amount, currency,
    gateway_refund_id, restock_inventory, reason, processed_by, status, operation_id
  )
  values (
    r.id, 'REF-' || r.id, o.id, r.return_request_id, r.amount, 'IDR',
    v_provider_ref, false, r.reason, r.actor, 'completed', r.id
  )
  returning * into f;

  v_full := (v_total + v_amount = o.total);
  update public.orders
  set refund_status = case when v_full then 'refunded' else 'partially_refunded' end,
      status = case when v_full then 'refunded' else status end,
      updated_at = now()
  where id = o.id
  returning * into o;

  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, after_state)
  values (
    p_actor, p_actor, 'SUPER_ADMIN', 'MANUAL_REFUND_RECORDED', 'refund', r.id,
    jsonb_build_object(
      'order_id', o.id,
      'amount', r.amount,
      'transfer_reference', v_ref,
      'bank_name', nullif(v_bank, ''),
      'account_number', nullif(btrim(coalesce(p_input->>'account_number', '')), ''),
      'account_holder', nullif(btrim(coalesce(p_input->>'account_holder', '')), ''),
      'transferred_at', nullif(btrim(coalesce(p_input->>'transferred_at', '')), ''),
      'proof_image_url', nullif(btrim(coalesce(p_input->>'proof_image_url', '')), ''),
      'operator_notes', nullif(btrim(coalesce(p_input->>'operator_notes', '')), ''),
      'order_status', o.status,
      'refund_status', o.refund_status
    )
  );

  return jsonb_build_object(
    'operation', to_jsonb(r),
    'refund', to_jsonb(f),
    'orderStatus', o.status,
    'refundStatus', o.refund_status,
    'replayed', false,
    'pending', false
  );
end;
$$;

revoke all on function
  public.apply_refund_evidence(text, jsonb),
  public.apply_midtrans_evidence(text, jsonb),
  public.record_manual_refund(text, text, jsonb, text, text)
from public, anon, authenticated;

grant execute on function
  public.apply_refund_evidence(text, jsonb),
  public.apply_midtrans_evidence(text, jsonb),
  public.record_manual_refund(text, text, jsonb, text, text)
to service_role;

insert into public.application_schema_versions(version)
values ('20261211120000_partial_refund_and_manual_va_refunds')
on conflict (version) do nothing;

commit;
