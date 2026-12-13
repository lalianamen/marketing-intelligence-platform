-- Ad Studio: one place for a company's ad pictures and videos, its publishing accounts
-- (Facebook Page, Instagram, TikTok, YouTube) and ad accounts (Meta, TikTok, Google Ads),
-- posts to publish now or on a schedule, and paid campaigns.
--
--   studio_media          : files in the company's media library. The file itself is in Supabase
--                           Storage (private bucket "studio", path <company_id>/<media_id>/<file>).
--   studio_accounts       : connected accounts. The token is encrypted (AES-256-GCM,
--                           TOKEN_ENCRYPTION_KEY, AAD = row id) and never shown.
--   studio_oauth_states   : single-use sign-in attempts (10 minutes).
--   studio_posts          : one post = files + text, to one or more accounts, now or at a time.
--   studio_post_targets   : the post on one account: its own status, link and error.
--   studio_campaigns      : a paid campaign on one ad account. Always created PAUSED on the
--                           platform; the person switches it on.
-- Work that takes several steps (video processing at Meta, TikTok, Google) keeps its progress in
-- `state` and is picked up again at `next_attempt_at` by /api/studio/run.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.studio_media (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  kind text not null check (kind in ('image', 'video')),
  storage_path text not null check (char_length(storage_path) <= 300),
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime text not null check (mime ~ '^(image|video)/[a-z0-9.+-]{1,40}$'),
  size_bytes bigint not null check (size_bytes > 0),
  width integer check (width > 0),
  height integer check (height > 0),
  duration_sec numeric check (duration_sec >= 0),
  title text not null default '' check (char_length(title) <= 200),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  status text not null default 'uploading' check (status in ('uploading', 'ready')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (storage_path)
);
create index studio_media_company on public.studio_media (company_id, created_at desc);

create table public.studio_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  platform text not null check (platform in ('facebook_page', 'instagram', 'tiktok', 'youtube', 'meta_ads', 'tiktok_ads', 'google_ads')),
  external_id text not null check (char_length(external_id) between 1 and 100),
  name text not null check (char_length(name) between 1 and 200),
  ciphertext text not null,
  -- Not secret details the platform needs: currency, time zone, linked Facebook Page, etc.
  details jsonb not null default '{}'::jsonb,
  status text not null default 'connected' check (status in ('connected', 'expired')),
  last_error text check (char_length(last_error) <= 500),
  connected_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, platform, external_id)
);
create index studio_accounts_company on public.studio_accounts (company_id);

create table public.studio_oauth_states (
  state_hash text primary key check (state_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  provider text not null check (provider in ('meta', 'tiktok', 'google', 'tiktok_ads')),
  verifier_ciphertext text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.studio_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  media_ids uuid[] not null check (cardinality(media_ids) between 1 and 10),
  caption text not null default '' check (char_length(caption) <= 5000),
  title text not null default '' check (char_length(title) <= 100),
  scheduled_at timestamptz not null default now(),
  status text not null default 'scheduled' check (status in ('scheduled', 'publishing', 'published', 'partial', 'failed', 'cancelled')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index studio_posts_company on public.studio_posts (company_id, scheduled_at desc);

create table public.studio_post_targets (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.studio_posts (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  account_id uuid not null references public.studio_accounts (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'working', 'published', 'failed', 'cancelled')),
  state jsonb not null default '{}'::jsonb,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  attempts integer not null default 0,
  external_id text check (char_length(external_id) <= 200),
  external_url text check (char_length(external_url) <= 500),
  error text check (char_length(error) <= 500),
  published_at timestamptz,
  unique (post_id, account_id)
);
create index studio_post_targets_due on public.studio_post_targets (next_attempt_at) where status in ('pending', 'working');

create table public.studio_campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  account_id uuid not null references public.studio_accounts (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  goal text not null check (goal in ('traffic', 'awareness', 'calls')),
  media_ids uuid[] not null check (cardinality(media_ids) between 1 and 10),
  logo_media_id uuid references public.studio_media (id) on delete set null,
  headline text not null default '' check (char_length(headline) <= 200),
  primary_text text not null default '' check (char_length(primary_text) <= 2000),
  link_url text check (link_url ~ '^https://' and char_length(link_url) <= 500),
  phone text check (phone ~ '^\+[0-9]{8,15}$'),
  daily_budget numeric not null check (daily_budget > 0 and daily_budget <= 100000),
  currency text check (currency ~ '^[A-Z]{3}$'),
  start_at timestamptz not null,
  end_at timestamptz,
  area jsonb not null,
  -- creating → paused (built, off) → active (person switched it on) → paused / ended; failed if building stopped.
  status text not null default 'creating' check (status in ('creating', 'paused', 'active', 'ended', 'failed')),
  state jsonb not null default '{}'::jsonb,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  attempts integer not null default 0,
  error text check (char_length(error) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at is null or end_at > start_at)
);
create index studio_campaigns_company on public.studio_campaigns (company_id, created_at desc);
create index studio_campaigns_due on public.studio_campaigns (next_attempt_at) where status in ('creating', 'active');

alter table public.studio_media enable row level security;
alter table public.studio_accounts enable row level security;
alter table public.studio_oauth_states enable row level security;
alter table public.studio_posts enable row level security;
alter table public.studio_post_targets enable row level security;
alter table public.studio_campaigns enable row level security;
revoke all on public.studio_media, public.studio_accounts, public.studio_oauth_states, public.studio_posts,
  public.studio_post_targets, public.studio_campaigns from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.studio_media, public.studio_accounts, public.studio_oauth_states,
      public.studio_posts, public.studio_post_targets, public.studio_campaigns to mip_app;
  end if;
end $$;

-- Private bucket for the files (only the server reaches it, with the service key).
-- Platforms (Meta, TikTok) fetch files through short-lived signed links of the app itself.
-- Where Storage is not ready yet when this runs, the app creates the bucket on first upload.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public)
    values ('studio', 'studio', false)
    on conflict (id) do nothing;
  end if;
end $$;

-- Posts and campaigns on a schedule need a wake-up more often than the hourly data scheduler.
-- Run once per environment after private.configure_scheduler (it reuses the same Vault token).
create or replace function private.configure_studio_scheduler(p_app_url text)
returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_url text := rtrim(btrim(p_app_url), '/');
begin
  if v_url !~ '^https://[a-z0-9.-]+$' then
    raise exception 'app url must be https://host' using errcode = '22023';
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'mip_scheduler_token') then
    raise exception 'run private.configure_scheduler first' using errcode = '55000';
  end if;
  perform cron.schedule(
    'mip-studio',
    '*/2 * * * *',
    format(
      $job$select net.http_get(
         url := %L,
         headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mip_scheduler_token')),
         timeout_milliseconds := 60000)$job$,
      v_url || '/api/studio/run'
    )
  );
  return 'scheduled every 2 minutes: ' || v_url || '/api/studio/run';
end;
$$;
revoke all on function private.configure_studio_scheduler(text) from public, anon, authenticated;
