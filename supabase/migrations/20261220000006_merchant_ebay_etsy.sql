-- Products pack, stage 2: Google Merchant Center (Google sign-in), eBay and Etsy (sign-in buttons
-- with the platform's own eBay / Etsy app keys from Platform setup).
-- platform_app_keys gets 'ebay' and 'etsy' (app keys) and 'google_merchant' (the platform's Cloud
-- project is registered with Google's Merchant API once; the row remembers it).
-- oauth_states gets the purpose 'register_gcp' (that one-time registration).
alter table public.platform_app_keys drop constraint if exists platform_app_keys_provider_check;
alter table public.platform_app_keys
  add constraint platform_app_keys_provider_check check (provider in ('meta', 'tiktok', 'tiktok_ads', 'google_ads', 'ebay', 'etsy', 'google_merchant'));

alter table public.oauth_states drop constraint if exists oauth_states_purpose_check;
alter table public.oauth_states
  add constraint oauth_states_purpose_check check (purpose in ('connect', 'ga4_export', 'create', 'register_gcp'));

insert into public.connector_providers (id, display_name, category, availability, supports_oauth, supports_simulation, default_lookback_days, finalization_days, description, relevant_for)
values
  ('google_merchant_center', 'Google Merchant Center', 'commerce', 'available', true, false, 7, 3,
   'How often each product is shown and clicked on Google (free listings and Shopping ads), per day, through the Merchant API.', '{ecommerce}'),
  ('ebay', 'eBay', 'commerce', 'available', true, false, 7, 3,
   'eBay orders, sales, refunds and products per day, plus listing views and impressions, through the eBay Sell APIs.', '{ecommerce}'),
  ('etsy', 'Etsy', 'commerce', 'available', true, false, 7, 3,
   'Etsy orders, sales, refunds and products per day through the Etsy Open API (shop receipts).', '{ecommerce}')
on conflict (id) do update set display_name = excluded.display_name, category = excluded.category, availability = excluded.availability,
  supports_oauth = excluded.supports_oauth, supports_simulation = excluded.supports_simulation,
  default_lookback_days = excluded.default_lookback_days, finalization_days = excluded.finalization_days,
  description = excluded.description, relevant_for = excluded.relevant_for;
