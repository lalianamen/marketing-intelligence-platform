// Where "Reconnect" goes for a connector whose sign-in expired: straight to the provider's sign-in
// for this company where there is one (Google, Bing, Meta), otherwise to "Add a connector".
export function reconnectHref(providerId: string, companyId: string, opts: { bingOAuth?: boolean } = {}): string {
  const c = encodeURIComponent(companyId);
  if (providerId === "ga4" || providerId === "google_search_console" || providerId === "google_ads" || providerId === "google_business_profile" || providerId === "google_merchant_center") {
    return `/api/oauth/google/start?provider=${providerId}&company=${c}`;
  }
  if (providerId === "bing_webmaster") return opts.bingOAuth ? `/api/oauth/bing/start?company=${c}` : "/app/connections/bing";
  if (providerId === "meta_ads" || providerId === "facebook_page" || providerId === "instagram") return `/api/oauth/meta/start?company=${c}`;
  if (providerId === "microsoft_ads") return `/api/studio/oauth/microsoft_ads/start?company=${c}`;
  if (providerId === "x_twitter") return `/api/studio/oauth/x_twitter/start?company=${c}`;
  if (providerId === "app_database") return "/app/connections/app-database";
  if (providerId === "stripe") return "/app/connections/stripe";
  if (providerId === "microsoft_clarity") return "/app/connections/clarity";
  if (providerId === "yelp_ads") return "/app/connections/yelp";
  if (providerId === "callrail") return "/app/connections/callrail";
  if (providerId === "shopify") return "/app/connections/shopify";
  if (providerId === "woocommerce") return "/app/connections/woocommerce";
  if (providerId === "amazon_seller") return "/app/connections/amazon";
  if (providerId === "walmart_seller") return "/app/connections/walmart";
  if (providerId === "mirakl") return "/app/connections/mirakl";
  if (providerId === "ebay") return `/api/oauth/ebay/start?company=${c}`;
  if (providerId === "etsy") return `/api/oauth/etsy/start?company=${c}`;
  return "/app/connections/new";
}
