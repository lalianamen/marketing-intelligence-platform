-- Google positions by city or ZIP (DataForSEO SERP API).
--
-- 1) rank_trackers: one per company. Which places (big cities or ZIP codes), which search
--    queries, which site; how often to check (default weekly); and the company's own account
--    with the position data service (the company pays it, not the platform). The API secret is
--    encrypted (AES-256-GCM, TOKEN_ENCRYPTION_KEY, AAD = 'rank-key:' || company_id) and never shown again.
-- 2) rank_checks: one row per query × place × check day. Posted to the service's queue,
--    collected by the job runner, then read by the dashboard map (never live).
-- Read and written by the server only, after an access check.

create table public.rank_trackers (
  company_id uuid primary key,
  workspace_id uuid not null,
  mode text not null default 'cities' check (mode in ('cities', 'zips')),
  -- [{ key, label, lat, lng }]: the point Google is asked from.
  places jsonb not null default '[]'::jsonb check (jsonb_typeof(places) = 'array' and jsonb_array_length(places) <= 200),
  keywords text[] not null default '{}' check (cardinality(keywords) <= 50),
  domain text not null default '' check (char_length(domain) <= 200),
  business_name text not null default '' check (char_length(business_name) <= 200),
  depth integer not null default 30 check (depth in (10, 20, 30, 50, 100)),
  every_days integer not null default 7 check (every_days between 1 and 31),
  enabled boolean not null default true,
  provider text not null default 'dataforseo' check (provider in ('dataforseo')),
  api_login text check (api_login is null or char_length(api_login) <= 200),
  api_secret_ciphertext text,
  key_checked_at timestamptz,
  key_check_result text check (key_check_result is null or char_length(key_check_result) <= 500),
  next_run_at timestamptz,
  last_posted_at timestamptz,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);
create index rank_trackers_due on public.rank_trackers (next_run_at) where enabled;

create table public.rank_checks (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.rank_trackers (company_id) on delete cascade,
  checked_on date not null,
  keyword text not null check (char_length(keyword) <= 200),
  place_key text not null check (char_length(place_key) <= 100),
  place_label text not null check (char_length(place_label) <= 200),
  lat double precision not null,
  lng double precision not null,
  depth integer not null,
  status text not null default 'posted' check (status in ('posted', 'done', 'failed')),
  task_id text,
  position integer,
  url text check (url is null or char_length(url) <= 2000),
  local_position integer,
  error text check (error is null or char_length(error) <= 500),
  posted_at timestamptz not null default now(),
  done_at timestamptz,
  unique (company_id, checked_on, keyword, place_key)
);
create index rank_checks_company_day on public.rank_checks (company_id, checked_on desc);
create index rank_checks_posted on public.rank_checks (posted_at) where status = 'posted';

alter table public.rank_trackers enable row level security;
alter table public.rank_checks enable row level security;
revoke all on public.rank_trackers, public.rank_checks from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.rank_trackers, public.rank_checks to mip_app;
  end if;
end $$;

-- The minute scheduler wakes the app also for position checks (same function as before, plus two counts).
create or replace function private.wake_workers()
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_url text;
  v_work integer;
  v_busy integer;
  v_wake integer;
begin
  select app_url into v_url from private.scheduler_config where id = 1;
  if v_url is null then
    return 0;
  end if;
  select
    (select count(*) from public.sync_schedules s where s.enabled and s.frequency = 'daily' and s.next_run_at <= now())
    + (select count(*) from public.sync_runs r where r.status = 'queued' and r.run_after <= now())
    + (select count(*) from public.provisioning_jobs j where j.status = 'queued' and j.run_after <= now())
    + (select count(*) from public.sync_runs r where r.status = 'running' and r.locked_until < now())
    + (select count(*) from public.connection_checks k
         join public.company_connections c on c.id = k.connection_id
        where k.next_weekly_at <= now() and c.mode = 'live' and c.status = 'connected')
    -- Google position checks: trackers due, and checks waiting at DataForSEO for a minute or more.
    + (select count(*) from public.rank_trackers t where t.enabled and t.api_secret_ciphertext is not null and t.next_run_at <= now())
    + (select least(count(*), 1) from public.rank_checks c where c.status = 'posted' and c.posted_at < now() - interval '1 minute')
    into v_work;
  if v_work = 0 then
    return 0;
  end if;
  select (select count(*) from public.sync_runs where status = 'running')
       + (select count(*) from public.provisioning_jobs where status = 'running')
    into v_busy;
  v_wake := least(5, ceil(v_work / 10.0)::integer) - v_busy;
  if v_wake < 1 and v_busy = 0 then
    v_wake := 1;
  end if;
  for i in 1 .. greatest(v_wake, 0) loop
    perform net.http_get(
      url := v_url || '/api/jobs/run',
      headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mip_scheduler_token')),
      timeout_milliseconds := 60000
    );
  end loop;
  return greatest(v_wake, 0);
end;
$$;
revoke all on function private.wake_workers() from public, anon, authenticated;
