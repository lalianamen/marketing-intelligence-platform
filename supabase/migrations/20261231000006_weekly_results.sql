-- "Results of the week" on the phone: once a week (Monday 9:00, company time) a person gets what was
-- spent, what it brought and one thing to do next.
--
--   push_keys            : the platform's own key pair for browser notifications (Web Push, VAPID). Created by
--                          the app the first time it is needed; the private half is encrypted (AES-256-GCM,
--                          TOKEN_ENCRYPTION_KEY, AAD = 'push-keys').
--   push_devices         : phones and computers where a person allowed notifications.
--   weekly_subscriptions : who gets the results of which company, and how. Access to the company is
--                          checked again before every sending.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.push_keys (
  id integer primary key default 1 check (id = 1),
  public_key text not null check (char_length(public_key) <= 200),
  private_ciphertext text not null,
  created_at timestamptz not null default now()
);

create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) <= 1000 and endpoint like 'https://%'),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index push_devices_user on public.push_devices (user_id);

create table public.weekly_subscriptions (
  user_id uuid not null references auth.users (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  by_push boolean not null default false,
  by_email boolean not null default false,
  lang text not null default 'en' check (char_length(lang) <= 10),
  next_at timestamptz not null,
  attempts integer not null default 0,
  last_sent_at timestamptz,
  -- sent; phone_gone: the phone no longer takes notifications, sent by e-mail instead; failed
  last_result text check (last_result in ('sent', 'phone_gone', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, company_id),
  check (by_push or by_email)
);
create index weekly_subscriptions_due on public.weekly_subscriptions (next_at);

alter table public.push_keys enable row level security;
alter table public.push_devices enable row level security;
alter table public.weekly_subscriptions enable row level security;
revoke all on public.push_keys, public.push_devices, public.weekly_subscriptions from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select, insert on public.push_keys to mip_app;
    grant select, insert, update, delete on public.push_devices, public.weekly_subscriptions to mip_app;
  end if;
end $$;

-- Wake-up, in the same style as private.wake_studio(): nothing due, no call.
create or replace function private.wake_weekly()
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_url text;
begin
  select app_url into v_url from private.scheduler_config where id = 1;
  if v_url is null or not exists (select 1 from public.weekly_subscriptions where next_at <= now()) then
    return 0;
  end if;
  perform net.http_get(
    url := v_url || '/api/weekly/run',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mip_scheduler_token')),
    timeout_milliseconds := 60000
  );
  return 1;
end;
$$;
revoke all on function private.wake_weekly() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from private.scheduler_config where id = 1) then
    perform cron.schedule('mip-weekly', '*/5 * * * *', 'select private.wake_weekly()');
  end if;
end $$;
