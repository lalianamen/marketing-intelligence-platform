-- X (Twitter): a place to publish to in the Media library, a report connector with the same sign-in,
-- and the platform's own X app keys (Platform setup).
alter table public.studio_accounts drop constraint if exists studio_accounts_platform_check;
alter table public.studio_accounts
  add constraint studio_accounts_platform_check
    check (platform in ('facebook_page', 'instagram', 'tiktok', 'youtube', 'google_business', 'x_twitter', 'meta_ads', 'tiktok_ads', 'google_ads'));

alter table public.studio_oauth_states drop constraint if exists studio_oauth_states_provider_check;
alter table public.studio_oauth_states
  add constraint studio_oauth_states_provider_check
    check (provider in ('meta', 'tiktok', 'google', 'google_business', 'google_ads', 'tiktok_ads', 'x_twitter'));

alter table public.platform_app_keys drop constraint if exists platform_app_keys_provider_check;
alter table public.platform_app_keys
  add constraint platform_app_keys_provider_check
    check (provider in ('meta', 'tiktok', 'tiktok_ads', 'google_ads', 'ebay', 'etsy', 'google_merchant', 'x_twitter'));

insert into public.connector_providers (id, display_name, category, availability, supports_oauth, supports_simulation, default_lookback_days, finalization_days, description, relevant_for)
values
  ('x_twitter', 'X (Twitter)', 'analytics', 'available', true, false, 3, 3,
   'Your posts on X per day: views, interactions, link clicks, profile visits, new followers (X API v2, Connect with X).',
   '{local_service,retail_store,b2b_leads,digital_products,ecommerce,other}')
on conflict (id) do update
set display_name = excluded.display_name, category = excluded.category, availability = excluded.availability,
    supports_oauth = excluded.supports_oauth, default_lookback_days = excluded.default_lookback_days,
    finalization_days = excluded.finalization_days, description = excluded.description, relevant_for = excluded.relevant_for;
