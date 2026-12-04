begin;

create or replace function public.order_background_effects() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.paid_at is null and new.paid_at is not null then
  perform public.enqueue_background_job('order_invoice','order:'||new.id||':paid:email',jsonb_build_object('orderId',new.id));
  perform public.enqueue_background_job('whatsapp_notice','order:'||new.id||':paid:whatsapp',jsonb_build_object('orderId',new.id,'status','payment_received'));
 end if;
 if new.status::text='ready_for_pickup' and new.paid_at is not null and new.fulfillment_type='click_and_collect' and old.status is distinct from new.status then
  perform public.enqueue_background_job('order_notice','order:'||new.id||':status:ready_for_pickup:email',jsonb_build_object('orderId',new.id,'status','ready_for_pickup'));
  perform public.enqueue_background_job('whatsapp_notice','order:'||new.id||':status:ready_for_pickup:whatsapp',jsonb_build_object('orderId',new.id,'status','ready_for_pickup'));
 elsif not (old.paid_at is null and new.paid_at is not null) and old.status is distinct from new.status and new.status::text in ('cancelled','collected','on_delivery','partially_fulfilled','delivery_arrived','courier_failed','refunded','partially_refunded') then
  perform public.enqueue_background_job('order_notice','order:'||new.id||':status:'||new.status::text||':email',jsonb_build_object('orderId',new.id,'status',new.status));
  perform public.enqueue_background_job('whatsapp_notice','order:'||new.id||':status:'||new.status::text||':whatsapp',jsonb_build_object('orderId',new.id,'status',new.status));
 end if;return new;
end;$$;

insert into public.application_schema_versions(version) values ('20261122090000_pickup_ready_notifications');
alter function public.application_schema_health() rename to application_purchasing_schema_health;
revoke all on function public.application_purchasing_schema_health() from public,anon,authenticated,service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path='' as $$
 select public.application_purchasing_schema_health()
 and exists (select 1 from public.application_schema_versions where version='20261122090000_pickup_ready_notifications')
 and exists (select 1 from pg_trigger where tgrelid='public.orders'::regclass and tgname='order_background_effects' and tgenabled='O');
$$;
revoke all on function public.application_schema_health() from public,anon,authenticated;
grant execute on function public.application_schema_health() to service_role;
commit;
