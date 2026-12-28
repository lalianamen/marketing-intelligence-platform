-- Media library: Google Business Profile as a place to publish to, and its own Google sign-ins
-- (the profile and Google Ads can live in other Google accounts than the YouTube channel).
alter table public.studio_accounts drop constraint if exists studio_accounts_platform_check;
alter table public.studio_accounts
  add constraint studio_accounts_platform_check
    check (platform in ('facebook_page', 'instagram', 'tiktok', 'youtube', 'google_business', 'meta_ads', 'tiktok_ads', 'google_ads'));

alter table public.studio_oauth_states drop constraint if exists studio_oauth_states_provider_check;
alter table public.studio_oauth_states
  add constraint studio_oauth_states_provider_check
    check (provider in ('meta', 'tiktok', 'google', 'google_business', 'google_ads', 'tiktok_ads'));
