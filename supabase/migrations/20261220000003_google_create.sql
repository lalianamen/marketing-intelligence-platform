-- Create Google Analytics / Search Console for a company right from its connector.
-- An OAuth attempt can now have the purpose 'create' and carries what to create
-- (site address, which email gets full access as well).
alter table public.oauth_states drop constraint if exists oauth_states_purpose_check;
alter table public.oauth_states
  add constraint oauth_states_purpose_check check (purpose in ('connect', 'ga4_export', 'create')),
  add column if not exists create_options jsonb;

-- One "create" job per attempt. It may wait for the person (accept Google Analytics terms,
-- put a verification tag on the site), so the encrypted Google grant waits here up to 2 days.
-- RLS on with NO policies: only the server reads it, after checking the user and company.
create table if not exists public.google_create_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null,
  company_id uuid not null,
  provider_id text not null check (provider_id in ('ga4', 'google_search_console')),
  status text not null default 'start' check (status in ('start', 'tos', 'verify', 'done', 'failed')),
  site text not null,
  share_email text,
  -- Encrypted refresh token (AAD = 'gcreate:<id>'); cleared when the job is done.
  ciphertext text,
  scopes text[] not null default '{}',
  -- Step data shown to the person: ticket, measurement id, verification tag, connection id. No secrets.
  result jsonb not null default '{}',
  error text,
  expires_at timestamptz not null default now() + interval '2 days',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);
create index if not exists google_create_jobs_user_idx on public.google_create_jobs (user_id, created_at desc);
alter table public.google_create_jobs enable row level security;
revoke all on public.google_create_jobs from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.google_create_jobs to mip_app;
  end if;
end $$;
