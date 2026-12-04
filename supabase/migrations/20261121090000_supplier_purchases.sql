begin;

create table public.purchase_suppliers (
  id uuid primary key,
  name text not null check (length(btrim(name)) between 1 and 140),
  contact text check (length(contact)<=240),
  revision integer not null default 1 check (revision>0)
);
create unique index purchase_suppliers_name_idx on public.purchase_suppliers(lower(name));

create table public.supplier_purchase_orders (
  id uuid primary key,
  supplier_id uuid not null references public.purchase_suppliers(id),
  supplier_name text not null,
  reference text check (length(reference)<=140),
  ordered_units integer not null check (ordered_units between 1 and 500000),
  received_units integer not null default 0 check (received_units between 0 and ordered_units),
  created_at timestamptz not null default now()
);
create index supplier_purchase_orders_date_idx on public.supplier_purchase_orders(created_at desc,id);

create table public.supplier_purchase_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.supplier_purchase_orders(id),
  product_id text not null references public.products(id),
  variant_id text references public.product_variants(id),
  sku text not null,
  name text not null,
  quantity integer not null check (quantity between 1 and 10000),
  received_quantity integer not null default 0 check (received_quantity between 0 and quantity),
  unit_cost bigint not null check (unit_cost between 0 and 9999999999),
  unique (order_id,sku)
);

create table public.supplier_purchase_receipts (
  id uuid primary key,
  order_id uuid not null references public.supplier_purchase_orders(id),
  reference text check (length(reference)<=140),
  recorded_by text not null,
  recorded_at timestamptz not null default now()
);
create index supplier_purchase_receipts_order_idx on public.supplier_purchase_receipts(order_id,recorded_at desc,id);

create table public.supplier_purchase_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.supplier_purchase_receipts(id),
  line_id uuid not null references public.supplier_purchase_lines(id),
  product_id text not null references public.products(id),
  variant_id text references public.product_variants(id),
  quantity integer not null check (quantity between 1 and 10000),
  unit_cost bigint not null check (unit_cost between 0 and 9999999999),
  freight_and_fees bigint not null check (freight_and_fees between 0 and 9999999999),
  recorded_at timestamptz not null,
  unique (receipt_id,line_id)
);
create index supplier_purchase_receipt_cost_idx on public.supplier_purchase_receipt_lines(product_id,variant_id,recorded_at desc,id desc);
create index purchase_product_sku_idx on public.products(upper(btrim(sku))) where is_active;
create index purchase_variant_sku_idx on public.product_variants(upper(btrim(sku))) where is_active;

create table public.supplier_purchase_requests (
  id uuid primary key,
  actor_id text not null,
  input jsonb not null,
  entity_id uuid
);

do $$
declare table_name text;
begin
  foreach table_name in array array['purchase_suppliers','supplier_purchase_orders','supplier_purchase_lines',
    'supplier_purchase_receipts','supplier_purchase_receipt_lines','supplier_purchase_requests'] loop
    execute format('alter table public.%I enable row level security',table_name);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role',table_name);
    if table_name<>'supplier_purchase_requests' then
      execute format('grant select on public.%I to service_role',table_name);
    end if;
  end loop;
end;
$$;

alter function public.staff_audit_state(text,jsonb) rename to staff_audit_state_before_purchasing;
create function public.staff_audit_state(p_entity text,p_state jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select public.staff_audit_state_before_purchasing(p_entity,p_state) ||
    case when p_entity='purchasing' then coalesce((select jsonb_object_agg(key,value)
      from jsonb_each(case when jsonb_typeof(p_state)='object' then p_state else '{}'::jsonb end)
      where key in ('supplier_id','order_id','receipt_id','revision','ordered_units','received_units')
        and jsonb_typeof(value) in ('string','number')), '{}'::jsonb) else '{}'::jsonb end;
$$;
revoke all on function public.staff_audit_state(text,jsonb),public.staff_audit_state_before_purchasing(text,jsonb) from public,anon,authenticated;
grant execute on function public.staff_audit_state(text,jsonb),public.staff_audit_state_before_purchasing(text,jsonb) to service_role;

create function public.apply_supplier_purchase(p_id uuid,p_input jsonb,p_actor jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor_id text := p_actor->>'id';
  action text := p_input->>'action';
  prior_actor text := current_setting('app.staff_audit_actor',true);
  request_row public.supplier_purchase_requests%rowtype;
  supplier public.purchase_suppliers%rowtype;
  purchase public.supplier_purchase_orders%rowtype;
  purchase_line public.supplier_purchase_lines%rowtype;
  item jsonb;
  item_count integer;
  units integer := 0;
  item_quantity numeric;
  item_unit_cost numeric;
  fees numeric;
  purchase_sku text;
  product_id_for_sku text;
  variant_id_for_sku text;
  name_for_sku text;
  match_error text;
  event_action text;
  event_state jsonb;
  previous_state jsonb;
  target_id uuid := p_id;
  line_time timestamptz;
begin
  if coalesce(p_actor->>'role','') not in ('SUPER_ADMIN','CATALOG_MANAGER')
    or nullif(actor_id,'') is null or nullif(p_actor->>'name','') is null then
    raise exception using errcode='42501',message='Purchasing permission is required.';
  end if;
  if p_id is null or coalesce(action,'') not in ('create_supplier','update_supplier','create_order','receive') then
    raise exception using errcode='22023',message='Choose a purchasing action.';
  end if;
  insert into public.supplier_purchase_requests(id,actor_id,input) values(p_id,actor_id,p_input) on conflict (id) do nothing;
  if not found then
    select * into request_row from public.supplier_purchase_requests where id=p_id;
    if request_row.actor_id is distinct from actor_id or request_row.input is distinct from p_input then
      raise exception using errcode='PT409',message='This request key was used for different purchase details.';
    end if;
    return request_row.entity_id;
  end if;

  if action in ('create_supplier','update_supplier') then
    if coalesce(length(btrim(p_input->>'name')),0) not between 1 and 140 then
      raise exception using errcode='22023',message='Enter a supplier name.';
    end if;
    if action='create_supplier' then
      insert into public.purchase_suppliers(id,name,contact)
        values(p_id,btrim(p_input->>'name'),nullif(btrim(p_input->>'contact'),'')) returning * into supplier;
      event_action := 'SUPPLIER_CREATED';
    else
      target_id := (p_input->>'supplierId')::uuid;
      select * into supplier from public.purchase_suppliers where id=target_id for update;
      if not found then raise exception using errcode='PT404',message='Supplier not found.'; end if;
      if supplier.revision is distinct from (p_input->>'expectedRevision')::integer then
        raise exception using errcode='PT409',message='Supplier details changed. Reload before saving.';
      end if;
      previous_state := jsonb_build_object('supplier_id',supplier.id,'revision',supplier.revision);
      update public.purchase_suppliers set name=btrim(p_input->>'name'),contact=nullif(btrim(p_input->>'contact'),''),revision=revision+1
        where id=target_id returning * into supplier;
      event_action := 'SUPPLIER_UPDATED';
    end if;
    event_state := jsonb_build_object('supplier_id',supplier.id,'revision',supplier.revision);
  else
    if jsonb_typeof(p_input->'items') is distinct from 'array' then
      raise exception using errcode='22023',message='Select items for this purchase.';
    end if;
    item_count := jsonb_array_length(p_input->'items');
    if item_count not between 1 and 50 then raise exception using errcode='22023',message='Enter between 1 and 50 purchase lines.'; end if;

    if action='create_order' then
      select * into supplier from public.purchase_suppliers where id=(p_input->>'supplierId')::uuid for share;
      if not found then raise exception using errcode='PT404',message='Supplier not found.'; end if;
      insert into public.supplier_purchase_orders(id,supplier_id,supplier_name,reference,ordered_units)
        values(p_id,supplier.id,supplier.name,nullif(btrim(p_input->>'reference'),''),1);
      event_action := 'PURCHASE_ORDER_CREATED';
    else
      select * into purchase from public.supplier_purchase_orders where id=(p_input->>'orderId')::uuid for update;
      if not found then raise exception using errcode='PT404',message='Purchase order not found.'; end if;
      line_time := clock_timestamp();
      insert into public.supplier_purchase_receipts(id,order_id,reference,recorded_by,recorded_at)
        values(p_id,purchase.id,nullif(btrim(p_input->>'reference'),''),p_actor->>'name',line_time);
      event_action := 'PURCHASE_RECEIPT_RECORDED';
      previous_state := jsonb_build_object('order_id',purchase.id,'received_units',purchase.received_units);
    end if;

    for item in select value from jsonb_array_elements(p_input->'items') loop
      item_quantity := (item->>'quantity')::numeric;
      item_unit_cost := (item->>'unitCost')::numeric;
      fees := coalesce((item->>'freightAndFees')::numeric,0);
      if item_quantity is null or item_quantity<>trunc(item_quantity) or item_quantity not between 1 and 10000
        or (item_unit_cost is not null and (item_unit_cost<>trunc(item_unit_cost) or item_unit_cost not between 0 and 9999999999))
        or fees<>trunc(fees) or fees not between 0 and 9999999999 then
        raise exception using errcode='22023',message='Enter whole quantities and rupiah amounts within range.';
      end if;
      units := units+item_quantity::integer;

      if action='create_order' then
        purchase_sku := upper(btrim(item->>'sku'));
        if coalesce(length(purchase_sku),0) not between 1 and 140 or item_unit_cost is null then
          raise exception using errcode='22023',message='Enter a catalog SKU and unit cost for each line.';
        end if;
        select min(m.product_id),min(m.variant_id),min(m.item_name),
          case when count(*)=0 then 'Unknown active SKU: '||purchase_sku
            when count(*)>1 then 'More than one catalog item matches SKU: '||purchase_sku end
        into product_id_for_sku,variant_id_for_sku,name_for_sku,match_error
        from (
          select p.id as product_id,v.id as variant_id,p.name||' · '||v.name as item_name
          from public.product_variants v join public.products p on p.id=v.product_id
          where v.is_active and p.is_active and upper(btrim(v.sku))=purchase_sku
          union all
          select p.id,null,p.name from public.products p where p.is_active and upper(btrim(p.sku))=purchase_sku
            and not exists (select 1 from public.product_variants v where v.product_id=p.id and v.is_active)
        ) m;
        if match_error is not null then raise exception using errcode='22023',message=match_error; end if;
        insert into public.supplier_purchase_lines(order_id,product_id,variant_id,sku,name,quantity,unit_cost)
          values(p_id,product_id_for_sku,variant_id_for_sku,purchase_sku,name_for_sku,item_quantity::integer,item_unit_cost::bigint);
      else
        select * into purchase_line from public.supplier_purchase_lines where id=(item->>'lineId')::uuid and order_id=purchase.id;
        if not found then raise exception using errcode='22023',message='This item belongs to another purchase order.'; end if;
        if purchase_line.received_quantity+item_quantity>purchase_line.quantity then
          raise exception using errcode='PT409',message='Delivery exceeds outstanding units for '||purchase_line.sku||'.';
        end if;
        insert into public.supplier_purchase_receipt_lines(receipt_id,line_id,product_id,variant_id,quantity,unit_cost,freight_and_fees,recorded_at)
          values(p_id,purchase_line.id,purchase_line.product_id,purchase_line.variant_id,item_quantity::integer,
            coalesce(item_unit_cost::bigint,purchase_line.unit_cost),fees::bigint,line_time);
        update public.supplier_purchase_lines set received_quantity=received_quantity+item_quantity::integer where id=purchase_line.id;
      end if;
    end loop;
    if action='create_order' then
      update public.supplier_purchase_orders set ordered_units=units where id=p_id;
      event_state := jsonb_build_object('order_id',p_id,'supplier_id',supplier.id,'ordered_units',units,'received_units',0);
    else
      update public.supplier_purchase_orders set received_units=received_units+units where id=purchase.id;
      event_state := jsonb_build_object('order_id',purchase.id,'receipt_id',p_id,'received_units',purchase.received_units+units);
      target_id := purchase.id;
    end if;
  end if;

  perform set_config('app.staff_audit_actor',p_actor::text,true);
  insert into public.admin_audit_logs(actor_id,actor_name,role,action,entity_type,entity_id,before_state,after_state)
    values(actor_id,p_actor->>'name',p_actor->>'role',event_action,'purchasing',target_id::text,previous_state,event_state);
  perform set_config('app.staff_audit_actor',coalesce(prior_actor,''),true);
  update public.supplier_purchase_requests set entity_id=target_id where id=p_id;
  return target_id;
end;
$$;

create function public.read_latest_purchase_costs(p_product_id text)
returns table(sku text,supplier text,recorded_at timestamptz,landed_unit_cost numeric,selling_price numeric)
language sql stable set search_path='' as $$
  select distinct on (rl.variant_id) coalesce(v.sku,p.sku),po.supplier_name,rl.recorded_at,
    round((rl.quantity::numeric*rl.unit_cost+rl.freight_and_fees)/rl.quantity,2),
    case when rl.variant_id is null then coalesce(p.sale_price,p.retail_price)
      else coalesce(v.sale_price,v.price) end
  from public.supplier_purchase_receipt_lines rl
  join public.supplier_purchase_lines pl on pl.id=rl.line_id
  join public.supplier_purchase_orders po on po.id=pl.order_id
  join public.products p on p.id=rl.product_id
  left join public.product_variants v on v.id=rl.variant_id
  where rl.product_id=p_product_id
  order by rl.variant_id,rl.recorded_at desc,rl.id desc;
$$;

revoke all on function public.apply_supplier_purchase(uuid,jsonb,jsonb),public.read_latest_purchase_costs(text) from public,anon,authenticated,service_role;
grant execute on function public.apply_supplier_purchase(uuid,jsonb,jsonb),public.read_latest_purchase_costs(text) to service_role;

insert into public.application_schema_versions(version) values ('20261121090000_supplier_purchases');
alter function public.application_schema_health() rename to application_return_receipt_schema_health;
revoke all on function public.application_return_receipt_schema_health() from public,anon,authenticated,service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path='' as $$
  select public.application_return_receipt_schema_health()
    and exists (select 1 from public.application_schema_versions where version='20261121090000_supplier_purchases')
    and not exists (
      select 1 from (values ('anon'),('authenticated'),('service_role')) caller(role)
      cross join (values ('purchase_suppliers'),('supplier_purchase_orders'),('supplier_purchase_lines'),
        ('supplier_purchase_receipts'),('supplier_purchase_receipt_lines'),('supplier_purchase_requests')) tables(name)
      where not (select relrowsecurity from pg_class where oid=to_regclass('public.'||tables.name))
        or has_any_column_privilege(caller.role,'public.'||tables.name,'INSERT,UPDATE')
        or has_table_privilege(caller.role,'public.'||tables.name,'DELETE')
        or ((caller.role<>'service_role' or tables.name='supplier_purchase_requests')
          and has_any_column_privilege(caller.role,'public.'||tables.name,'SELECT'))
    )
    and not exists (select 1 from (values ('anon'),('authenticated')) caller(role)
      where has_function_privilege(caller.role,'public.apply_supplier_purchase(uuid,jsonb,jsonb)','EXECUTE')
        or has_function_privilege(caller.role,'public.read_latest_purchase_costs(text)','EXECUTE'));
$$;
revoke all on function public.application_schema_health() from public,anon,authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
