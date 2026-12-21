-- Profit per product: what one unit costs the seller (buying/making it, packing and shipping it)
-- by SKU, and each marketplace's fee rate for the company. Server only.

create table public.product_costs (
  company_id uuid not null references public.companies (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  sku_key text not null check (char_length(sku_key) between 1 and 200),
  unit_cost numeric check (unit_cost >= 0 and unit_cost < 1000000000),
  ship_cost numeric check (ship_cost >= 0 and ship_cost < 1000000000),
  updated_at timestamptz not null default now(),
  primary key (company_id, sku_key)
);

create table public.marketplace_fee_rates (
  company_id uuid not null references public.companies (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel text not null check (char_length(channel) <= 40),
  pct numeric not null check (pct >= 0 and pct <= 100),
  per_order numeric not null default 0 check (per_order >= 0 and per_order < 1000),
  updated_at timestamptz not null default now(),
  primary key (company_id, channel)
);

alter table public.product_costs enable row level security;
alter table public.marketplace_fee_rates enable row level security;
revoke all on public.product_costs from anon, authenticated;
revoke all on public.marketplace_fee_rates from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.product_costs to mip_app;
    grant select, insert, update, delete on public.marketplace_fee_rates to mip_app;
  end if;
end $$;
