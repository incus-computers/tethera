begin;

alter table public.return_receipt_items
  drop constraint return_receipt_items_disposition_check,
  add constraint return_receipt_items_disposition_check check (disposition in ('restock','quarantine','recorded')),
  alter column disposition set default 'recorded';

-- The serial-verification wrapper still owns the transaction. Only the receipt and audit are written here.
create or replace function public.receive_return_items_before_serials(p_key text,p_fingerprint text,p_input jsonb,p_actor text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  return_case public.return_requests%rowtype;
  original_order public.orders%rowtype;
  receipt public.return_receipts%rowtype;
  order_line public.order_items%rowtype;
  returned_item jsonb;
  order_id_for_case text;
  returned_quantity numeric;
  previously_received bigint;
begin
  select order_id into order_id_for_case from public.return_requests where id=p_input->>'rma_id';
  select * into original_order from public.orders where id=order_id_for_case for update;
  select * into return_case from public.return_requests where id=p_input->>'rma_id' for update;
  if not found then raise exception using errcode='PT404',message='Return request not found.'; end if;

  select * into receipt from public.return_receipts where request_key=p_key;
  if found then
    if receipt.rma_id<>return_case.id or receipt.fingerprint is distinct from p_fingerprint then
      raise exception using errcode='PT409',message='Receipt key conflicts with previous request.';
    end if;
    return jsonb_build_object('receipt',to_jsonb(receipt),'replayed',true);
  end if;

  if p_key is null or p_key !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or length(p_fingerprint) is distinct from 64 or jsonb_typeof(p_input->'items') is distinct from 'array' then
    raise exception using errcode='22023',message='Invalid receipt request.';
  end if;
  if jsonb_array_length(p_input->'items') not between 1 and 100 or (
    select count(distinct item->>'order_item_id') from jsonb_array_elements(p_input->'items') as entries(item)
  )<>jsonb_array_length(p_input->'items') then
    raise exception using errcode='22023',message='Use one returned quantity per order item.';
  end if;
  if original_order.paid_at is null or return_case.status<>'inspected' then
    raise exception using errcode='PT409',message='Inspect this paid return before recording a receipt.';
  end if;

  insert into public.return_receipts(id,request_key,fingerprint,order_id,rma_id,actor)
    values(gen_random_uuid()::text,p_key,p_fingerprint,original_order.id,return_case.id,p_actor)
    on conflict (request_key) do nothing returning * into receipt;
  if not found then raise exception using errcode='PT409',message='Receipt key conflicts with previous request.'; end if;

  for returned_item in select value from jsonb_array_elements(p_input->'items') loop
    select * into order_line from public.order_items where id=returned_item->>'order_item_id' and order_id=original_order.id;
    if not found or order_line.product_id is null or jsonb_typeof(returned_item->'quantity') is distinct from 'number' then
      raise exception using errcode='22023',message='Invalid returned item.';
    end if;
    returned_quantity := (returned_item->>'quantity')::numeric;
    if returned_quantity<>trunc(returned_quantity) or returned_quantity not between 1 and 100 then
      raise exception using errcode='22023',message='Invalid returned quantity.';
    end if;
    select coalesce(sum(quantity),0) into previously_received from public.return_receipt_items where order_item_id=order_line.id;
    if previously_received+returned_quantity>order_line.quantity then
      raise exception using errcode='PT409',message='Return exceeds ordered quantity.';
    end if;
    insert into public.return_receipt_items(receipt_id,order_item_id,quantity)
      values(receipt.id,order_line.id,returned_quantity::integer);
  end loop;

  insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,after_state)
    values(p_actor,p_actor,'ADMIN','RETURN_RECEIVED','rma',return_case.id,
      jsonb_build_object('receipt_id',receipt.id,'items_count',jsonb_array_length(p_input->'items')));
  return jsonb_build_object('receipt',to_jsonb(receipt),'replayed',false);
end;
$$;
revoke all on function public.receive_return_items_before_serials(text,text,jsonb,text) from public, anon, authenticated, service_role;

insert into public.application_schema_versions(version) values ('20261120160000_return_receipts_without_stock');
alter function public.application_schema_health() rename to application_return_decision_schema_health;
revoke all on function public.application_return_decision_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path='' as $$
  select public.application_return_decision_schema_health()
    and exists (select 1 from public.application_schema_versions where version='20261120160000_return_receipts_without_stock')
    and exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='return_receipt_items' and column_name='disposition'
        and column_default='''recorded''::text'
    );
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
