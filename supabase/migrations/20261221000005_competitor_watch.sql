-- Competitor prices and positions: search words watched on eBay / Amazon, and a daily snapshot of
-- where the seller's own listing stands and what the others charge. Server only.

create table public.competitor_watches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  product_id uuid references public.catalog_products (id) on delete set null,
  channel text not null check (channel in ('ebay', 'amazon')),
  query text not null check (char_length(query) between 2 and 200),
  own_ref text check (char_length(own_ref) <= 200),
  pending_task text check (char_length(pending_task) <= 100),
  last_checked_at timestamptz,
  error text check (char_length(error) <= 500),
  created_at timestamptz not null default now()
);
create index competitor_watches_company on public.competitor_watches (company_id);

create table public.competitor_snapshots (
  id uuid primary key default gen_random_uuid(),
  watch_id uuid not null references public.competitor_watches (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  taken_at timestamptz not null default now(),
  position integer,
  own_price numeric,
  min_price numeric,
  median_price numeric,
  currency text check (currency ~ '^[A-Z]{3}$'),
  results jsonb not null default '[]'::jsonb
);
create index competitor_snapshots_watch on public.competitor_snapshots (watch_id, taken_at desc);

alter table public.competitor_watches enable row level security;
alter table public.competitor_snapshots enable row level security;
revoke all on public.competitor_watches from anon, authenticated;
revoke all on public.competitor_snapshots from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.competitor_watches to mip_app;
    grant select, insert, update, delete on public.competitor_snapshots to mip_app;
  end if;
end $$;
