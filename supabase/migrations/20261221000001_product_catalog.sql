-- Product catalog and publishing to marketplaces (owner, 2026-12-21: "I have a product, I choose a
-- marketplace, set it up separately; the marketplace knows which fields to take; everything is
-- configurable").
--
--   catalog_products : the company's own products (added by hand, from a CSV, or taken from a
--                      connected store). Common fields + free attributes (color, size, material…).
--                      Pictures are Media library files (studio_media) and/or public image links.
--   catalog_listings : one product on one marketplace connection (eBay, Etsy, Shopify, WooCommerce…):
--                      the marketplace's own settings and fields (category, item specifics,
--                      price/quantity of its own, policies), status, link and error. Publishing
--                      runs in the background and keeps its progress in `state`.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.catalog_products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  sku text not null check (char_length(sku) between 1 and 100),
  title text not null check (char_length(title) between 1 and 300),
  description text not null default '' check (char_length(description) <= 20000),
  brand text not null default '' check (char_length(brand) <= 100),
  condition text not null default 'new' check (condition in ('new', 'used', 'refurbished')),
  price numeric check (price >= 0 and price <= 10000000),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  quantity integer not null default 0 check (quantity >= 0 and quantity <= 1000000),
  gtin text not null default '' check (gtin ~ '^([0-9]{8}|[0-9]{12,14})?$'),
  mpn text not null default '' check (char_length(mpn) <= 100),
  weight_lb numeric check (weight_lb >= 0 and weight_lb <= 10000),
  dimensions_in jsonb not null default '{}'::jsonb,
  media_ids uuid[] not null default '{}' check (cardinality(media_ids) <= 24),
  image_urls text[] not null default '{}' check (cardinality(image_urls) <= 24),
  -- Free fields: {"Color": "Red", "Size": "M", "Material": "Cotton"}.
  attributes jsonb not null default '{}'::jsonb check (jsonb_typeof(attributes) = 'object'),
  source text not null default 'manual' check (source in ('manual', 'csv', 'store')),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, sku)
);
create index catalog_products_company on public.catalog_products (company_id, updated_at desc);

create table public.catalog_listings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  product_id uuid not null references public.catalog_products (id) on delete cascade,
  connection_id uuid not null references public.company_connections (id) on delete cascade,
  channel text not null check (channel in ('ebay', 'etsy', 'shopify', 'woocommerce', 'google_merchant_center', 'amazon_seller', 'walmart_seller', 'mirakl')),
  -- The marketplace's own fields and settings (category, item specifics, price/quantity of its own…).
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  status text not null default 'draft' check (status in ('draft', 'publishing', 'published', 'failed', 'ended')),
  state jsonb not null default '{}'::jsonb,
  next_attempt_at timestamptz,
  lease_until timestamptz,
  attempts integer not null default 0,
  external_id text check (char_length(external_id) <= 200),
  external_url text check (char_length(external_url) <= 500),
  error text check (char_length(error) <= 1000),
  published_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, connection_id)
);
create index catalog_listings_company on public.catalog_listings (company_id, updated_at desc);
create index catalog_listings_due on public.catalog_listings (next_attempt_at) where status = 'publishing';

alter table public.catalog_products enable row level security;
alter table public.catalog_listings enable row level security;
revoke all on public.catalog_products, public.catalog_listings from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.catalog_products, public.catalog_listings to mip_app;
  end if;
end $$;
