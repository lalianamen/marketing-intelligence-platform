import { googleOAuthConfigured, type ServerConfig } from "../config";
import { Ga4Connector } from "./ga4";
import { GoogleAdsConnector } from "./googleAds";
import { SearchConsoleConnector } from "./searchConsole";
import { ClarityConnector } from "./clarity";
import { StripeConnector } from "./stripe";
import { BingWebmasterConnector } from "./bing";
import { MetaAdsConnector } from "./meta";
import { FacebookPageConnector, InstagramConnector } from "./metaOrganic";
import { XConnector } from "./xTwitter";
import { MicrosoftAdsConnector } from "./microsoftAds";
import { AppDatabaseConnector } from "./appDatabase";
import { YelpConnector } from "./yelp";
import { BusinessProfileConnector } from "./businessProfile";
import { CallRailConnector } from "./callrail";
import { ShopifyConnector } from "./shopify";
import { WooCommerceConnector } from "./woocommerce";
import { AmazonSellerConnector } from "./amazon";
import { WalmartConnector } from "./walmart";
import { MiraklConnector } from "./mirakl";
import { MerchantCenterConnector } from "./merchantCenter";
import { EbayConnector } from "./ebay";
import { EtsyConnector } from "./etsy";
import { SimulatedConnector } from "./simulated";
import { type Connector, ConnectorError } from "./types";
import type { FetchLike } from "./google";

export function connectorFor(
  providerId: string,
  mode: "live" | "simulated" | "manual",
  cfg: ServerConfig,
  fetchImpl?: FetchLike,
): Connector {
  if (providerId === "stripe") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for Stripe");
    return new StripeConnector({ fetch: fetchImpl });
  }
  if (providerId === "app_database") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for the app database");
    return new AppDatabaseConnector();
  }
  if (providerId === "meta_ads" || providerId === "facebook_page" || providerId === "instagram") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for Meta");
    if (!cfg.meta.appId || !cfg.meta.appSecret) throw new ConnectorError("not_configured", "Facebook sign-in is not configured by the administrator");
    const app = { appId: cfg.meta.appId, appSecret: cfg.meta.appSecret, apiVersion: cfg.meta.apiVersion, fetch: fetchImpl };
    if (providerId === "facebook_page") return new FacebookPageConnector(app);
    if (providerId === "instagram") return new InstagramConnector(app);
    return new MetaAdsConnector(app);
  }
  if (providerId === "x_twitter") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for X");
    return new XConnector({ fetch: fetchImpl });
  }
  if (providerId === "microsoft_ads") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for Microsoft Ads");
    const { clientId, clientSecret, developerToken, redirectUri } = cfg.studio.microsoftAds;
    if (!clientId || !clientSecret || !developerToken) throw new ConnectorError("not_configured", "Microsoft Ads is not set up on this server");
    return new MicrosoftAdsConnector({ clientId, clientSecret, developerToken, redirectUri, fetch: fetchImpl });
  }
  if (providerId === "bing_webmaster") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for Bing Webmaster Tools");
    return new BingWebmasterConnector({
      fetch: fetchImpl,
      oauth: cfg.bing.clientId && cfg.bing.clientSecret ? { clientId: cfg.bing.clientId, clientSecret: cfg.bing.clientSecret } : undefined,
    });
  }
  if (providerId === "yelp_ads") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for Yelp");
    return new YelpConnector({ fetch: fetchImpl });
  }
  if (providerId === "microsoft_clarity") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for Clarity");
    return new ClarityConnector({ fetch: fetchImpl });
  }
  // Stores and marketplaces (products pack): keys only, no sample data.
  const stores: Record<string, () => Connector> = {
    shopify: () => new ShopifyConnector({ fetch: fetchImpl }),
    woocommerce: () => new WooCommerceConnector({ fetch: fetchImpl }),
    amazon_seller: () => new AmazonSellerConnector({ fetch: fetchImpl }),
    walmart_seller: () => new WalmartConnector({ fetch: fetchImpl }),
    mirakl: () => new MiraklConnector({ fetch: fetchImpl }),
  };
  if (providerId === "ebay" || providerId === "etsy") {
    if (mode !== "live") throw new ConnectorError("not_configured", `no sample data for ${providerId}`);
    if (providerId === "ebay") {
      if (!cfg.commerce?.ebay) throw new ConnectorError("not_configured", "eBay sign-in is not set up by the administrator (Platform setup → eBay)");
      return new EbayConnector({ app: cfg.commerce.ebay, fetch: fetchImpl });
    }
    if (!cfg.commerce?.etsy) throw new ConnectorError("not_configured", "Etsy sign-in is not set up by the administrator (Platform setup → Etsy)");
    return new EtsyConnector({ app: cfg.commerce.etsy, fetch: fetchImpl });
  }
  if (providerId === "google_merchant_center") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for Merchant Center");
    if (!googleOAuthConfigured(cfg)) throw new ConnectorError("not_configured", "Google OAuth is not configured by the administrator");
    return new MerchantCenterConnector({ clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret!, fetch: fetchImpl });
  }
  if (stores[providerId]) {
    if (mode !== "live") throw new ConnectorError("not_configured", `no sample data for ${providerId}`);
    return stores[providerId]!();
  }
  if (providerId === "callrail") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for CallRail");
    return new CallRailConnector({ fetch: fetchImpl });
  }
  if (providerId === "google_business_profile") {
    if (mode !== "live") throw new ConnectorError("not_configured", "no sample data for Google Business Profile");
    if (!googleOAuthConfigured(cfg)) throw new ConnectorError("not_configured", "Google OAuth is not configured by the administrator");
    return new BusinessProfileConnector({ clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret!, fetch: fetchImpl });
  }
  if (providerId !== "ga4" && providerId !== "google_ads" && providerId !== "google_search_console") {
    throw new ConnectorError("not_configured", `no API connector for provider ${providerId}`);
  }
  if (mode === "simulated") {
    if (providerId === "google_search_console") throw new ConnectorError("not_configured", "no sample data for Search Console");
    return new SimulatedConnector(providerId);
  }
  if (mode !== "live") throw new ConnectorError("not_configured", `unsupported mode ${mode}`);
  if (!googleOAuthConfigured(cfg)) {
    throw new ConnectorError("not_configured", "Google OAuth is not configured by the administrator");
  }
  const base = { clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret!, fetch: fetchImpl };
  if (providerId === "ga4") return new Ga4Connector(base);
  if (providerId === "google_search_console") return new SearchConsoleConnector(base);
  return new GoogleAdsConnector({
    ...base,
    apiVersion: cfg.google.adsApiVersion,
    developerToken: cfg.google.adsDeveloperToken,
    loginCustomerId: cfg.google.adsLoginCustomerId,
  });
}
