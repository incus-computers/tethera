begin;

alter function public.apply_staff_order_change(text,jsonb,jsonb) rename to apply_staff_order_change_before_revert;
revoke all on function public.apply_staff_order_change_before_revert(text,jsonb,jsonb) from public,anon,authenticated,service_role;

create function public.apply_staff_order_change(p_order_id text,p_change jsonb,p_actor jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  original public.orders%rowtype;
  updated public.orders%rowtype;
  last_change public.admin_audit_logs%rowtype;
  previous_status text;
  allowed_target text;
begin
  if not (p_change ? 'revert') then
    return public.apply_staff_order_change_before_revert(p_order_id,p_change,p_actor);
  end if;
  if p_actor->>'role' is distinct from 'SUPER_ADMIN' or coalesce(p_actor->>'id','')='' then
    raise exception using errcode='42501',message='Only Super Admins can revert workflow advances.';
  end if;
  if p_change->'revert' is distinct from 'true'::jsonb or jsonb_typeof(p_change->'expectedStatus') is distinct from 'string'
    or p_change-array['revert','expectedStatus']<>'{}'::jsonb then
    raise exception using errcode='22023',message='Supply the current status to revert the last advance.';
  end if;
  select * into original from public.orders where id=p_order_id for update;
  if not found then raise exception using errcode='PT404',message='Order not found.'; end if;
  if original.status is distinct from p_change->>'expectedStatus' then
    raise exception using errcode='PT409',message='The order has changed. Refresh it before continuing.';
  end if;
  if original.paid_at is null or original.status not in ('finding_stock','testing_bench','ready_for_pickup','ready_for_dispatch')
    or exists(select 1 from public.payment_attempts where order_id=p_order_id and state<>'settled')
    or exists(select 1 from public.shipping_operations where order_id=p_order_id)
    or exists(select 1 from public.fulfillments where order_id=p_order_id)
    or exists(select 1 from public.refund_operations where order_id=p_order_id and state<>'completed')
    or exists(select 1 from public.return_requests where order_id=p_order_id and status not in ('rejected','completed')) then
    raise exception using errcode='PT409',message='This order has no reversible fulfillment advance. Review payment, shipping and returns.';
  end if;
  select * into last_change from public.admin_audit_logs where entity_type='order' and entity_id=p_order_id
    and action in ('ORDER_STATUS_CHANGED','ORDER_STATUS_REVERTED','ORDER_PICKUP_CONFIRMED') order by created_at desc,id desc limit 1;
  previous_status := last_change.before_state->>'status';
  allowed_target := case
    when previous_status in ('order_accepted','payment_received','processing') then 'finding_stock'
    when previous_status in ('assembly_in_progress','assembling') then 'testing_bench'
    when previous_status in ('finding_stock','testing_bench','quality_check','packed') then
      case when original.fulfillment_type='delivery' then 'ready_for_dispatch' else 'ready_for_pickup' end
  end;
  if last_change.action is distinct from 'ORDER_STATUS_CHANGED' or last_change.after_state->>'status' is distinct from original.status
    or allowed_target is distinct from original.status then
    raise exception using errcode='PT409',message='There is no recorded workflow advance to revert for this status.';
  end if;
  update public.orders set status=previous_status,updated_at=now() where id=p_order_id returning * into updated;
  insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,before_state,after_state)
    values(p_actor->>'id',p_actor->>'name',p_actor->>'role','ORDER_STATUS_REVERTED','order',p_order_id,
      jsonb_build_object('status',original.status),jsonb_build_object('status',updated.status));
  return jsonb_build_object('success',true,'order',to_jsonb(updated)-'pickup_code');
end;
$$;
revoke all on function public.apply_staff_order_change(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.apply_staff_order_change(text,jsonb,jsonb) to service_role;

insert into public.application_schema_versions(version) values ('20261123090000_revert_order_advance');
alter function public.application_schema_health() rename to application_pickup_notice_schema_health;
revoke all on function public.application_pickup_notice_schema_health() from public,anon,authenticated,service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path='' as $$
  select public.application_pickup_notice_schema_health()
    and exists(select 1 from public.application_schema_versions where version='20261123090000_revert_order_advance')
    and not has_function_privilege('service_role','public.apply_staff_order_change_before_revert(text,jsonb,jsonb)','EXECUTE');
$$;
revoke all on function public.application_schema_health() from public,anon,authenticated;
grant execute on function public.application_schema_health() to service_role;
commit;
