-- Ad Studio wake-up, in the same style as private.wake_workers(): every minute the database looks
-- for due Ad Studio work (posts due, campaigns being built, running campaigns past their end) and
-- only then calls <app_url>/api/studio/run with the scheduler token from Vault. No work → no call.
-- Replaces private.configure_studio_scheduler (no address to type: it uses private.scheduler_config).
-- The old function is left in place (unused, harmless): dropping it needs an extra confirmation on prod.

create or replace function private.wake_studio()
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_url text;
  v_work integer;
begin
  select app_url into v_url from private.scheduler_config where id = 1;
  if v_url is null then
    return 0;
  end if;
  select
    (select count(*) from public.studio_post_targets t join public.studio_posts p on p.id = t.post_id
      where t.status in ('pending', 'working') and t.next_attempt_at <= now() and p.scheduled_at <= now()
        and (t.lease_until is null or t.lease_until < now()) and p.status <> 'cancelled')
    + (select count(*) from public.studio_campaigns c
        where (c.status = 'creating' and c.next_attempt_at <= now() and (c.lease_until is null or c.lease_until < now()))
           or (c.status = 'active' and c.end_at is not null and c.end_at <= now()))
    into v_work;
  if v_work = 0 then
    return 0;
  end if;
  perform net.http_get(
    url := v_url || '/api/studio/run',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mip_scheduler_token')),
    timeout_milliseconds := 60000
  );
  return 1;
end;
$$;
revoke all on function private.wake_studio() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from private.scheduler_config where id = 1) then
    perform cron.schedule('mip-studio', '* * * * *', 'select private.wake_studio()');
  end if;
end $$;
