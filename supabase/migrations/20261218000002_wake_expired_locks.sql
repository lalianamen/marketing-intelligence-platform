-- Fix: the minute scheduler stopped waking the app when a worker died mid-run.
-- A sync run left 'running' with an expired lock was counted both as work (to recover) and as busy,
-- so the wake count came out 0 and nothing ever ran again (seen 2026-12-18: nothing ran for 5 hours).
-- Same function as 20261218000001, only the busy count changes.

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
  -- Busy = work whose lock is still held. A run whose worker died keeps status 'running' with an expired
  -- lock; counting it as busy cancelled the wake that would recover it, and every job stopped.
  select (select count(*) from public.sync_runs where status = 'running' and locked_until >= now())
       + (select count(*) from public.provisioning_jobs where status = 'running' and (locked_until is null or locked_until >= now()))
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
