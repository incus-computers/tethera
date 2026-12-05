begin;

alter table public.orders add column if not exists pickup_ready_event_id uuid;

create or replace function public.set_pickup_ready_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status::text = 'ready_for_pickup' and new.paid_at is not null and new.fulfillment_type = 'click_and_collect' then
    if old.status::text = 'ready_for_pickup' and old.paid_at is not null and old.fulfillment_type = 'click_and_collect' then
      new.pickup_ready_event_id := old.pickup_ready_event_id;
    else
      new.pickup_ready_event_id := gen_random_uuid();
    end if;
  else
    new.pickup_ready_event_id := null;
  end if;
  return new;
end;
$$;
revoke all on function public.set_pickup_ready_event() from public, anon, authenticated, service_role;

drop trigger if exists set_pickup_ready_event on public.orders;
create trigger set_pickup_ready_event
  before update of status, paid_at, fulfillment_type, pickup_ready_event_id on public.orders
  for each row execute function public.set_pickup_ready_event();

create or replace function public.order_background_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pickup_payload jsonb;
begin
  if old.paid_at is null and new.paid_at is not null then
    perform public.enqueue_background_job('order_invoice', 'order:' || new.id || ':paid:email', jsonb_build_object('orderId',new.id));
    perform public.enqueue_background_job('whatsapp_notice', 'order:' || new.id || ':paid:whatsapp', jsonb_build_object('orderId',new.id,'status','payment_received'));
  end if;

  if new.pickup_ready_event_id is not null and new.pickup_ready_event_id is distinct from old.pickup_ready_event_id then
    pickup_payload := jsonb_build_object('orderId',new.id,'status','ready_for_pickup','pickupReadyEventId',new.pickup_ready_event_id);
    perform public.enqueue_background_job('order_notice', 'pickup-ready:' || new.pickup_ready_event_id::text || ':email', pickup_payload);
    perform public.enqueue_background_job('whatsapp_notice', 'pickup-ready:' || new.pickup_ready_event_id::text || ':whatsapp', pickup_payload);
  elsif not (old.paid_at is null and new.paid_at is not null) and old.status is distinct from new.status
    and new.status::text in ('cancelled','collected','on_delivery','partially_fulfilled','delivery_arrived','courier_failed','refunded','partially_refunded') then
    perform public.enqueue_background_job('order_notice', 'order:' || new.id || ':status:' || new.status::text || ':email', jsonb_build_object('orderId',new.id,'status',new.status));
    perform public.enqueue_background_job('whatsapp_notice', 'order:' || new.id || ':status:' || new.status::text || ':whatsapp', jsonb_build_object('orderId',new.id,'status',new.status));
  end if;
  return new;
end;
$$;
drop trigger if exists order_background_effects on public.orders;
create trigger order_background_effects after update of paid_at, status, fulfillment_type on public.orders
  for each row execute function public.order_background_effects();

create or replace function public.start_background_request(p_id text, p_token text, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare job public.background_jobs;
begin
  select * into job from public.background_jobs where id = p_id for update;
  if not found or job.status <> 'running' or job.lease_token is distinct from p_token or job.lease_until <= now() then
    raise exception using errcode = 'PT409', message = 'Worker lease lost';
  end if;
  if job.kind in ('order_notice','whatsapp_notice') and job.payload->>'status' = 'ready_for_pickup' then
    -- Serialize this check with readiness changes. The lock is released before the provider call.
    perform 1 from public.orders where id = job.payload->>'orderId'
      and status::text = 'ready_for_pickup' and paid_at is not null and fulfillment_type = 'click_and_collect'
      and pickup_ready_event_id::text is not distinct from job.payload->>'pickupReadyEventId' for share;
    if not found then raise exception using errcode = 'PT410', message = 'Pickup notification is no longer current'; end if;
  end if;
  if jsonb_typeof(p_request) <> 'object' or octet_length(p_request::text) > 250000 or (job.request is not null and job.request is distinct from p_request) then
    raise exception using errcode = 'PT409', message = 'Provider request changed';
  end if;
  update public.background_jobs set request = p_request, remote_started_at = coalesce(remote_started_at,now()), updated_at = now()
    where id = p_id returning * into job;
  return to_jsonb(job);
end;
$$;

insert into public.application_schema_versions(version)
values ('20261205090000_pickup_ready_notification_events') on conflict (version) do nothing;

commit;
