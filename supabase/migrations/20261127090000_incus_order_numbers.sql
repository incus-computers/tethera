begin;

create table public.order_number_counters (
  invoice_year integer primary key,
  last_number bigint not null check (last_number >= 0)
);
alter table public.order_number_counters enable row level security;
revoke all on public.order_number_counters from public, anon, authenticated, service_role;

insert into public.order_number_counters(invoice_year, last_number)
  select substring(order_number from 4 for 4)::integer, max(substring(order_number from 8)::bigint)
  from public.orders where order_number ~ '^INC[0-9]{4}[0-9]{4,}$'
  group by substring(order_number from 4 for 4)::integer;

create function public.assign_incus_order_number() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  numbering_year integer := extract(year from current_timestamp at time zone 'Asia/Jakarta')::integer;
  invoice_number bigint;
begin
  if nullif(new.order_number, '') is not null then
    -- Imported numbers advance the matching counter so future invoices stay unique.
    if new.order_number ~ '^INC[0-9]{4}[0-9]{4,}$' then
      insert into public.order_number_counters(invoice_year, last_number)
        values (substring(new.order_number from 4 for 4)::integer, substring(new.order_number from 8)::bigint)
        on conflict (invoice_year) do update set last_number = greatest(public.order_number_counters.last_number, excluded.last_number);
    end if;
    return new;
  end if;
  update public.order_number_counters c set last_number = c.last_number + 1
    where c.invoice_year = numbering_year returning last_number into invoice_number;
  if not found then
    insert into public.order_number_counters(invoice_year, last_number) values (numbering_year, 1)
      on conflict (invoice_year) do update set last_number = public.order_number_counters.last_number + 1
      returning last_number into invoice_number;
  end if;
  new.order_number := 'INC' || numbering_year::text || lpad(invoice_number::text, greatest(4, length(invoice_number::text)), '0');
  return new;
end;
$$;
revoke all on function public.assign_incus_order_number() from public, anon, authenticated, service_role;
create trigger assign_incus_order_number before insert on public.orders
  for each row execute function public.assign_incus_order_number();

insert into public.application_schema_versions(version) values ('20261127090000_incus_order_numbers');
alter function public.application_schema_health() rename to application_bulk_product_schema_health;
revoke all on function public.application_bulk_product_schema_health() from public, anon, authenticated, service_role;
create function public.application_schema_health() returns boolean language sql security definer set search_path = '' as $$
  select public.application_bulk_product_schema_health()
    and exists (select 1 from public.application_schema_versions where version = '20261127090000_incus_order_numbers')
    and exists (select 1 from pg_trigger where tgrelid = 'public.orders'::regclass and tgname = 'assign_incus_order_number' and tgenabled = 'O')
    and not has_table_privilege('anon', 'public.order_number_counters', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege('authenticated', 'public.order_number_counters', 'SELECT,INSERT,UPDATE,DELETE');
$$;
revoke all on function public.application_schema_health() from public, anon, authenticated;
grant execute on function public.application_schema_health() to service_role;

commit;
