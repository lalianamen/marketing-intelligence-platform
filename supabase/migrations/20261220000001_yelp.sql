-- Yelp connector (Yelp Reporting API v3, the business's Yelp API key). Before: a catalog entry only.
-- Code needs nothing else in the database: pending report IDs live in company_connections.settings.provider_state.
update public.connector_providers
set display_name = 'Yelp', availability = 'available', supports_oauth = false, supports_simulation = false,
    default_lookback_days = 2, finalization_days = 2,
    description = 'Yelp page and Yelp Ads per day through the Yelp Reporting API: page views, search appearances, calls, messages / Request a Quote, leads, website clicks, rating and review count, reply rate, ad spend, impressions, clicks and ad-driven leads. Needs a Yelp API key that Yelp has enabled for Reporting.',
    relevant_for = '{local_service,retail_store,b2b_leads}'
where id = 'yelp_ads';
