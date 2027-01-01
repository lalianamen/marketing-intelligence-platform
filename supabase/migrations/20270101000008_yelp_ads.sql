-- Yelp ads (pay per click on Yelp), next to Google and Bing in "Search ads".
--
--   yelp_ad_plans   : a plan filled in on the platform. guided = the person starts it in Yelp Ads by
--                     hand (Yelp gives its Ads API to partners only); api = the platform starts and
--                     ends it with the company's own Ads API logins from Yelp. Website clicks carry
--                     the tag yl-<first 8 characters of id>, so visits and sales find the ad.
--   yelp_ads_logins : the company's Yelp Ads API login. The password is encrypted (AES-256-GCM,
--                     TOKEN_ENCRYPTION_KEY, AAD = 'yelp-ads:' || company_id) and never shown.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.yelp_ad_plans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  workspace_id uuid not null,
  mode text not null default 'guided' check (mode in ('guided', 'api')),
  status text not null default 'draft' check (status in ('draft', 'started', 'creating', 'active', 'ending', 'ended', 'failed')),
  budget_cents integer not null check (budget_cents between 2500 and 10000000),
  goal text not null default 'DEFAULT' check (goal in ('DEFAULT', 'CALLS', 'WEBSITE_CLICKS')),
  radius_miles integer check (radius_miles between 1 and 60),
  places text[] not null default '{}' check (cardinality(places) <= 500),
  opening_hours boolean not null default false,
  ad_text text not null default '' check (char_length(ad_text) <= 1500),
  ends_on date,
  business_id text check (char_length(business_id) <= 120),
  job_id text check (char_length(job_id) <= 200),
  program_id text check (char_length(program_id) <= 200),
  problem text check (char_length(problem) <= 600),
  started_on date,
  ended_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on update cascade on delete cascade
);
create index yelp_ad_plans_company on public.yelp_ad_plans (company_id, created_at desc);

create table public.yelp_ads_logins (
  company_id uuid primary key,
  workspace_id uuid not null,
  username text not null check (char_length(username) between 1 and 200),
  secret_ciphertext text not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on update cascade on delete cascade
);

alter table public.yelp_ad_plans enable row level security;
alter table public.yelp_ads_logins enable row level security;
revoke all on public.yelp_ad_plans, public.yelp_ads_logins from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.yelp_ad_plans, public.yelp_ads_logins to mip_app;
  end if;
end $$;
