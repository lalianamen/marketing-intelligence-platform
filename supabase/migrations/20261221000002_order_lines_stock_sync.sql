-- Orders from every store and marketplace, line by line, and one shared stock (owner, 2026-12-21:
-- "sold on one marketplace → the quantity changes on all of them").
--
--   store_order_lines : each order line the store/marketplace connectors load (SKU, units, money,
--                       status). Never the buyer's name, address, email or phone. Used for the
--                       shared stock now and for the one list of all orders next.
--   catalog_products.stock_from : orders placed after this moment take units off the catalog stock.
--                       Set when the stock is typed in by hand, so older orders are not counted twice.
--   catalog_listings.synced_at / sync_error : the last time stock and price were sent to the
--                       marketplace, and why the last try failed.
-- Server only (RLS on, no policies).

create table public.store_order_lines (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  connection_id uuid not null references public.company_connections (id) on delete cascade,
  channel text not null check (char_length(channel) <= 40),
  order_id text not null check (char_length(order_id) between 1 and 200),
  sku text not null check (char_length(sku) <= 200),
  title text not null default '' check (char_length(title) <= 300),
  units numeric not null default 0,
  sales numeric not null default 0,
  refunds numeric not null default 0,
  currency text check (currency ~ '^[A-Z]{3}$'),
  ordered_at timestamptz not null,
  status text check (char_length(status) <= 60),
  cancelled boolean not null default false,
  tracking text check (char_length(tracking) <= 200),
  -- Units taken off the catalog stock for this line (0 = none); given back when it is cancelled.
  stock_taken numeric not null default 0,
  first_seen timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (connection_id, order_id, sku)
);
create index store_order_lines_company on public.store_order_lines (company_id, ordered_at desc);
create index store_order_lines_sku on public.store_order_lines (company_id, lower(sku));

alter table public.catalog_products add column stock_from timestamptz not null default now();
alter table public.catalog_listings add column synced_at timestamptz;
alter table public.catalog_listings add column sync_error text check (char_length(sync_error) <= 1000);

alter table public.store_order_lines enable row level security;
revoke all on public.store_order_lines from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.store_order_lines to mip_app;
  end if;
end $$;
