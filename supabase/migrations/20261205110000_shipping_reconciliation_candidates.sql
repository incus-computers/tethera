begin;

create or replace function public.shipping_reconciliation_candidates(p_limit integer)
returns setof public.shipping_operations
language sql stable security invoker set search_path = '' as $$
  select shipment.*
  from public.shipping_operations shipment
  where shipment.state in ('creating', 'booked', 'review')
    and (
      shipment.state <> 'booked'
      or shipment.shipment_status is distinct from 'delivered'
      or nullif(shipment.provider_id, '') is null
      or not exists (
        select 1
        from public.fulfillments parcel
        where parcel.id = shipment.fulfillment_id
          and parcel.status = 'delivered'
          and parcel.package_snapshot->>'insurance_status' = 'confirmed'
          and parcel.package_snapshot->>'insurance_handoff' is null
          and jsonb_typeof(shipment.request->'courier_insurance') = 'number'
          and shipment.request->'courier_insurance' > '0'::jsonb
          and parcel.package_snapshot->'insurance_confirmed' = shipment.request->'courier_insurance'
      )
    )
  order by shipment.updated_at, shipment.id
  limit greatest(p_limit, 0);
$$;

revoke all on function public.shipping_reconciliation_candidates(integer) from public, anon, authenticated;
grant execute on function public.shipping_reconciliation_candidates(integer) to service_role;

insert into public.application_schema_versions(version)
values ('20261205110000_shipping_reconciliation_candidates') on conflict (version) do nothing;

commit;
