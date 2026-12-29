-- Microsoft Ads (Bing): an ad account for search ads, a report connector with the same sign-in,
-- and the platform's own Microsoft keys (Platform setup).
alter table public.studio_accounts drop constraint if exists studio_accounts_platform_check;
alter table public.studio_accounts
  add constraint studio_accounts_platform_check
    check (platform in ('facebook_page', 'instagram', 'tiktok', 'youtube', 'google_business', 'x_twitter', 'meta_ads', 'tiktok_ads', 'google_ads', 'microsoft_ads'));

alter table public.studio_oauth_states drop constraint if exists studio_oauth_states_provider_check;
alter table public.studio_oauth_states
  add constraint studio_oauth_states_provider_check
    check (provider in ('meta', 'tiktok', 'google', 'google_business', 'google_ads', 'tiktok_ads', 'x_twitter', 'microsoft_ads'));

alter table public.platform_app_keys drop constraint if exists platform_app_keys_provider_check;
alter table public.platform_app_keys
  add constraint platform_app_keys_provider_check
    check (provider in ('meta', 'tiktok', 'tiktok_ads', 'google_ads', 'ebay', 'etsy', 'google_merchant', 'x_twitter', 'microsoft_ads'));

update public.connector_providers
   set display_name = 'Microsoft Ads (Bing)', availability = 'available', supports_simulation = false, default_lookback_days = 7, finalization_days = 7,
       description = 'Your ads on Bing per campaign and day: spend, impressions, clicks, conversions (Microsoft Advertising API v13, Connect Microsoft Ads).'
 where id = 'microsoft_ads';
