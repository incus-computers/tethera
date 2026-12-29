begin;

-- A50: Audited server-side privacy erasure RPC that scrubs non-retained customer PII
-- while preserving legally required order, tax, and financial records.
create or replace function public.execute_privacy_erasure(
  p_request_id text,
  p_actor text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  req public.privacy_requests;
  prof public.customer_profiles;
  redacted_email text;
begin
  if p_actor is null or length(trim(p_actor)) not between 1 and 200 then
    raise exception 'invalid_actor' using errcode = '22023';
  end if;

  select * into req from public.privacy_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_missing' using errcode = 'P0001';
  end if;
  if req.kind <> 'erasure' or req.status not in ('in_review', 'completed') then
    raise exception 'invalid_erasure_state' using errcode = 'P0001';
  end if;

  select * into prof from public.customer_profiles where id = req.customer_id for update;
  if not found then
    raise exception 'customer_missing' using errcode = 'P0001';
  end if;

  redacted_email := 'erased-' || substr(encode(sha256(convert_to(prof.id, 'UTF8')), 'hex'), 1, 16) || '@erased.invalid';

  update public.customer_profiles
  set email = redacted_email,
      full_name = 'Erased Customer',
      phone = '',
      address_line1 = '',
      address_line2 = null,
      subdistrict = '',
      city = '',
      province = '',
      postal_code = '',
      delivery_notes = null,
      marketing_opt_in = false,
      whatsapp_updates = false,
      updated_at = now()
  where id = prof.id;

  if prof.user_id is not null then
    delete from public.auth_sessions where user_id = prof.user_id;
    delete from public.customer_wishlist where user_id = prof.user_id;
    delete from public.custom_builds where user_id = prof.user_id;
    delete from public.carts where user_id = prof.user_id;
  end if;
  delete from public.stock_notifications where email = prof.email;

  if req.status = 'in_review' then
    update public.privacy_requests
    set status = 'completed',
        response_notes = coalesce(nullif(response_notes, ''), 'Account PII scrubbed; statutory order and tax records retained.'),
        internal_evidence = coalesce(nullif(internal_evidence, ''), 'execute_privacy_erasure executed'),
        decided_by = p_actor,
        updated_at = now()
    where id = req.id
    returning * into req;

    insert into public.privacy_request_events(request_id, actor_id, status, evidence)
    values (req.id, p_actor, 'completed', 'execute_privacy_erasure executed');
  end if;

  insert into public.admin_audit_logs(actor_id, actor_name, role, action, entity_type, entity_id, after_state)
  values (
    p_actor, p_actor, 'SUPER_ADMIN', 'PRIVACY_ERASURE_EXECUTED', 'privacy_request', req.id,
    jsonb_build_object('customer_id', prof.id, 'status', req.status)
  );

  return jsonb_build_object('success', true, 'requestId', req.id, 'customerId', prof.id, 'status', req.status);
end;
$$;

revoke all on function public.execute_privacy_erasure(text, text) from public, anon, authenticated;
grant execute on function public.execute_privacy_erasure(text, text) to service_role;

insert into public.application_schema_versions(version)
values ('20261211160000_privacy_erasure_rpc')
on conflict (version) do nothing;

commit;
