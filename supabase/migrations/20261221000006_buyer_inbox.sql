-- Buyer inbox: reviews, feedback and buyer messages from the connected stores in one place, with
-- the seller's reply (sent where the marketplace allows it) and an AI draft. Server only.

create table public.buyer_inbox (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  connection_id uuid not null references public.company_connections (id) on delete cascade,
  channel text not null check (char_length(channel) <= 40),
  kind text not null check (kind in ('review', 'feedback', 'message')),
  external_id text not null check (char_length(external_id) between 1 and 200),
  product_ref text check (char_length(product_ref) <= 200),
  product_title text check (char_length(product_title) <= 300),
  author text check (char_length(author) <= 200),
  rating numeric,
  body text not null default '' check (char_length(body) <= 10000),
  posted_at timestamptz not null,
  needs_reply boolean not null default false,
  reply text check (char_length(reply) <= 5000),
  replied_at timestamptz,
  draft text check (char_length(draft) <= 5000),
  meta jsonb not null default '{}'::jsonb,
  first_seen timestamptz not null default now(),
  unique (connection_id, kind, external_id)
);
create index buyer_inbox_company on public.buyer_inbox (company_id, posted_at desc);

create table public.buyer_inbox_sync (
  connection_id uuid primary key references public.company_connections (id) on delete cascade,
  last_at timestamptz,
  error text check (char_length(error) <= 500)
);

alter table public.buyer_inbox enable row level security;
alter table public.buyer_inbox_sync enable row level security;
revoke all on public.buyer_inbox from anon, authenticated;
revoke all on public.buyer_inbox_sync from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.buyer_inbox to mip_app;
    grant select, insert, update, delete on public.buyer_inbox_sync to mip_app;
  end if;
end $$;
