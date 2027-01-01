-- "First ad in a few minutes" (/app/start): a new owner types the site address, the platform works out
-- the business, and leads to the first ad.
--
--   facts       : what the owner confirmed: kind of business, services, places, phone.
--   draft       : the search ad prepared from it (words and texts); null when it could not be made yet.
--   campaign_id : the ad made here (studio_campaigns). Not a foreign key: removed from the list = made again.
--   done_at     : the ad was switched on, or the owner put the launch aside; no more reminders.
-- One row per company. Server only (RLS on, no policies).

create table public.company_starts (
  company_id uuid primary key,
  workspace_id uuid not null,
  facts jsonb not null check (jsonb_typeof(facts) = 'object' and pg_column_size(facts) <= 16384),
  draft jsonb check (draft is null or (jsonb_typeof(draft) = 'object' and pg_column_size(draft) <= 65536)),
  campaign_id uuid,
  done_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);

alter table public.company_starts enable row level security;
revoke all on public.company_starts from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.company_starts to mip_app;
  end if;
end $$;
