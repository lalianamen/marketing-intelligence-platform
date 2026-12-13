-- Platform setup: the platform owner pastes the app keys of Meta, TikTok and TikTok ads on the site
-- (page /app/platform) instead of adding environment variables in Vercel and redeploying.
--
--   platform_admins   : people who may open Platform setup. Added by hand (SQL), never from the app.
--   platform_app_keys : one row per platform app. The secret is encrypted (AES-256-GCM,
--                       TOKEN_ENCRYPTION_KEY, AAD = 'platform-key:' || provider) and never shown again.
--                       A saved row wins over the environment variables; deleting it falls back to them.
-- Server only (RLS on, no policies): read and written by the app's server role.

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.platform_app_keys (
  provider text primary key check (provider in ('meta', 'tiktok', 'tiktok_ads')),
  client_id text not null check (char_length(client_id) between 1 and 200),
  secret_ciphertext text not null,
  checked_at timestamptz,
  check_result text check (char_length(check_result) <= 500),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
alter table public.platform_app_keys enable row level security;
revoke all on public.platform_admins, public.platform_app_keys from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mip_app') then
    grant select on public.platform_admins to mip_app;
    grant select, insert, update, delete on public.platform_app_keys to mip_app;
  end if;
end $$;
