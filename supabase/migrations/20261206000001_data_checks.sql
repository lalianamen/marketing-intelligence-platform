-- Automatic data checks (docs/PROJECT_LOG.md, 2026-12-06 evening).
-- One row per connector with the result of the latest check of its written data:
--  * after every load: completeness (no lost days), freshness (allowing the provider's
--    normal delay), duplicates, and a comparison with the source (what was fetched vs what
--    is stored; GA4 and Search Console also against a separate totals request);
--  * once a week: one random final day is fetched again and compared with what is stored.
-- A mismatch or lost days are reloaded once automatically; only a problem that did not go
-- away by itself is e-mailed to the company's owner (at most once a day per connector).
-- Server only (RLS on, no policies): read and written by the app's server role after an access check.

create table public.connection_checks (
  connection_id uuid primary key references public.company_connections (id) on delete cascade,
  workspace_id uuid not null,
  company_id uuid not null,
  status text not null check (status in ('ok', 'problem')),
  -- Plain-English reason shown on the connector card while status = 'problem'.
  problem_code text,
  problem_message text,
  -- Days the problem concerns (offered for "Reload these days"); null when a reload cannot help.
  problem_from date,
  problem_to date,
  problem_since timestamptz,
  -- When the one automatic reload for the current problem was queued (null = not yet).
  auto_reload_at timestamptz,
  -- true when the problem did not go away by itself: the owner is told by e-mail.
  escalated boolean not null default false,
  last_email_at timestamptz,
  checked_at timestamptz not null default now(),
  -- Last comparison with the source (after a load or the weekly recheck).
  source_checked_at timestamptz,
  next_weekly_at timestamptz not null default now() + interval '7 days',
  details jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  foreign key (company_id, workspace_id) references public.companies (id, workspace_id) on delete cascade
);
create index connection_checks_weekly_idx on public.connection_checks (next_weekly_at);
alter table public.connection_checks enable row level security;
revoke all on public.connection_checks from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert, update, delete on public.connection_checks to mip_app;
  end if;
end $$;

-- Automatic reloads queued by a check are 'backfill' runs (priority 40: after a person's
-- request, before the nightly loads); no change to the router's priorities is needed.

-- The router also wakes the app when a weekly recheck is due.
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
