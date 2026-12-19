-- Platform setup → Google Ads: the platform owner switches Google Ads on from the site (no Vercel
-- variable, no redeploy). Stored as a row 'google_ads' in platform_app_keys: client_id = 'enabled',
-- secret = an optional legacy developer token (Google ignores it since 2026-09; '-' when none).
alter table public.platform_app_keys drop constraint if exists platform_app_keys_provider_check;
alter table public.platform_app_keys
  add constraint platform_app_keys_provider_check check (provider in ('meta', 'tiktok', 'tiktok_ads', 'google_ads'));
