-- Product feed for catalog ads: one secret link per company that Meta Commerce Manager, Google
-- Merchant Center (and TikTok, Pinterest) fetch on a schedule. The link only shows public
-- product data (title, price, photos). Server only.

create table public.product_feeds (
  company_id uuid primary key references public.companies (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{32,64}$'),
  created_at timestamptz not null default now(),
  last_fetched_at timestamptz
);

alter table public.product_feeds enable row level security;
revoke all on public.product_feeds from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.product_feeds to mip_app;
  end if;
end $$;
