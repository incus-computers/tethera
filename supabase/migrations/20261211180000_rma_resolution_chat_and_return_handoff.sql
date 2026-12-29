begin;

-- Resolution path & customer return handoff tracking on return_requests
alter table public.return_requests
  add column if not exists resolution_type text
    check (resolution_type is null or resolution_type in ('return_required', 'refund_only')),
  add column if not exists return_handoff_method text
    check (return_handoff_method is null or return_handoff_method in ('in_person', 'courier')),
  add column if not exists return_courier text,
  add column if not exists return_tracking_number text,
  add column if not exists return_handoff_selected_at timestamptz;

-- Two-way claim conversation thread between customer and staff
create table if not exists public.return_claim_messages (
  id text primary key,
  rma_id text not null references public.return_requests(id) on delete cascade,
  order_id text not null references public.orders(id) on delete cascade,
  sender_role text not null check (sender_role in ('customer', 'staff')),
  sender_name text not null check (length(btrim(sender_name)) between 1 and 160),
  message text not null check (length(btrim(message)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists return_claim_messages_rma_created_idx
  on public.return_claim_messages (rma_id, created_at asc);

alter table public.return_claim_messages enable row level security;
revoke all on public.return_claim_messages from public, anon, authenticated;
grant select, insert on public.return_claim_messages to service_role;

insert into public.application_schema_versions(version)
values ('20261211180000_rma_resolution_chat_and_return_handoff')
on conflict (version) do nothing;

commit;
