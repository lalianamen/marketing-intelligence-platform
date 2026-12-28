import { getManageContext } from "@/server/appContext";
import { getUser } from "@/server/supabase/server";
import { dataSpaceStatus, loadConnections, PROVIDER_LABEL } from "@/server/companyStatus";
import { bingOAuthConfigured, googleOAuthConfigured, metaOAuthConfigured, studioProviders, supabaseOAuthConfigured } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { Badge, Button, Card, LinkButton, Notice } from "@/components/ui";
import { enableSampleConnectionAction } from "../../actions";
import { getT } from "@/server/i18n";
import { packFor } from "@/lib/packs";
import { ServiceInfo } from "@/components/ServiceInfo";
import { Rich } from "@/components/Rich";

export default async function AddConnectorPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  const { supabase } = await getUser();
  const company = ctx.company;
  const space = (await dataSpaceStatus(supabase, [company.id]))[company.id]!;
  const { connections } = await loadConnections(supabase, company.id);
  const cfg = await loadConfigWithKeys();
  const oauthReady = googleOAuthConfigured(cfg);
  const bingReady = bingOAuthConfigured(cfg);
  const metaReady = metaOAuthConfigured(cfg);
  // Only what can be connected today. Sample data is offered only where live Google sign-in is not configured
  // (local development). Google Ads is always its own card (owner, 2026-12-19): if Google's side is not set up
  // yet, connecting says exactly which step is missing. Search Console has no sample data: shown only when live
  // Google sign-in works.
  const providersNow = (["ga4", "google_search_console", "google_ads"] as const).filter((p) => (p === "google_search_console" ? oauthReady : true));
  const live = (p: string) => connections.find((c) => c.provider_id === p && c.mode === "live");
  // A live connector whose sign-in expired is not t("Connected"): show it and offer to sign in again.
  const state = (p: string) => {
    const c = live(p);
    if (!c) return <Badge tone="gray">{t("Not connected")}</Badge>;
    if (c.status === "expired") return <Badge tone="red">{t("Sign-in expired")}</Badge>;
    if (c.status === "error") return <Badge tone="red">{t("Updates failing")}</Badge>;
    return <Badge tone="green">{t("Connected")}</Badge>;
  };
  // Ads, Page and Instagram share one card: show the one that needs attention first.
  const metaKinds = ["meta_ads", "facebook_page", "instagram"].filter((p) => live(p));
  const metaState = state(metaKinds.find((p) => live(p)!.status !== "connected") ?? metaKinds[0] ?? "meta_ads");
  const sample = (p: string) => connections.find((c) => c.provider_id === p && c.mode === "simulated");

  // Stores and marketplaces: first for product companies, after the rest for everyone else.
  const productsFirst = packFor(company.business_type).id === "products";
  const store = (provider: string, title: string, text: string, href: string, button: string, hint: string) => (
    <Card key={provider} title={title} actions={state(provider)}>
      <p className="text-sm text-gray-600">{text}</p>
      <ServiceInfo id={provider} t={t} />
      <div className="mt-4">
        <LinkButton href={href}>{button}</LinkButton>
        <p className="mt-2 text-xs text-gray-500">{hint}</p>
      </div>
    </Card>
  );
  // Sign-in buttons that need the platform's own app (Platform setup): until it is saved, say so.
  const button = (provider: string, title: string, text: string, href: string, label: string, hint: string, ready: boolean) => (
    <Card key={provider} title={title} actions={state(provider)}>
      <p className="text-sm text-gray-600">{text}</p>
      <ServiceInfo id={provider} t={t} />
      <div className="mt-4">
        {ready ? <LinkButton href={href}>{label}</LinkButton> : <p className="text-sm text-amber-800">{t("Not switched on yet: the platform administrator sets it up once on the Platform setup page.")}</p>}
        <p className="mt-2 text-xs text-gray-500">{hint}</p>
      </div>
    </Card>
  );
  const stores = (
    <section className="space-y-3" data-testid="store-connectors">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">{t("Online stores and marketplaces")}</h2>
        <p className="text-sm text-gray-600">{t("Orders, net sales, refunds and which products sell, from every place you sell. All of them add up on the dashboard and on the Products page.")}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {store("amazon_seller", "Amazon", t("Your Amazon Seller Central orders and products per day."), "/app/connections/amazon", t("Connect Amazon"), t("Keys from Seller Central → Develop Apps (one-time registration with Amazon)."))}
        {store("shopify", "Shopify", t("Orders, net sales, refunds and products of your Shopify store."), "/app/connections/shopify", t("Connect Shopify"), t("Client ID and secret of your own app in Shopify's Dev Dashboard. About 5 minutes."))}
        {store("walmart_seller", "Walmart", t("Your Walmart.com marketplace orders and products per day."), "/app/connections/walmart", t("Connect Walmart"), t("Client ID and Secret from Seller Center → API Key Management."))}
        {store("mirakl", t("Home Depot, Lowe's, Best Buy, Macy's…"), t("Retailer marketplaces that run on Mirakl: orders and products per day. Connect each one you sell on."), "/app/connections/mirakl", t("Connect a marketplace"), t("API key from your seller portal (your name → API Key)."))}
        {store("woocommerce", "WooCommerce", t("Paid orders and products of your WordPress shop."), "/app/connections/woocommerce", t("Connect WooCommerce"), t("One button: your shop asks you to approve, nothing to copy."))}
        {button("ebay", "eBay", t("Your eBay orders and products per day, plus how often your listings were seen."), `/api/oauth/ebay/start?company=${company.id}`, t("Connect with eBay"), t("Sign in with your eBay seller account. Read only."), Boolean(cfg.commerce?.ebay))}
        {button("etsy", "Etsy", t("Your Etsy shop's orders and products per day."), `/api/oauth/etsy/start?company=${company.id}`, t("Connect with Etsy"), t("Sign in with the Etsy account that owns the shop. Read only."), Boolean(cfg.commerce?.etsy))}
        {button("google_merchant_center", "Google Merchant Center", t("How often each product is shown and clicked on Google: free listings and Shopping ads."), `/api/oauth/google/start?provider=google_merchant_center&company=${company.id}`, t("Connect with Google"), t("Sign in with the Google account that manages your products in Merchant Center. Read only."), oauthReady && Boolean(cfg.commerce?.merchantRegistered))}
        <Card title={t("TikTok Shop, Target, Wayfair")} actions={<Badge tone="blue">{t("Coming")}</Badge>}>
          <p className="text-sm text-gray-600">{t("These connect with a button once the platform is registered with each of them. Meanwhile, download the orders report there and upload it as a CSV.")}</p>
          <div className="mt-4">
            <LinkButton href="/app/connections/csv" variant="secondary">{t("Upload CSV")}</LinkButton>
          </div>
        </Card>
      </div>
    </section>
  );

  return (
    <div className="space-y-6">
      <div>
        <a href="/app/connections" className="text-sm text-brand-700 hover:underline">{t("← Connectors")}</a>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Add a connector")}</h1>
        <p className="text-sm text-gray-600">{t("Choose where the data of {name} comes from. You sign in to each with your own account; we never ask for your passwords.", { name: company.name })}</p>
      </div>
      <p className="text-sm text-gray-600">
        <Rich text={t("The label on each card is the price of the service itself: you pay it directly, the platform adds nothing. [All services and prices on one page](/app/guide)")} />
      </p>
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {space.status !== "ready" && <Notice tone="blue">{t("This company's data space is still being prepared ({status}). You can add data once it is ready.", { status: t(space.status) })}</Notice>}
      {productsFirst && stores}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Card title={t("Facebook and Instagram")} actions={metaState}>
          <p className="text-sm text-gray-600">{t("One button: reports on your ads, Page and Instagram, and posting to them from the Media library.")}</p>
          <ServiceInfo id="meta_ads" t={t} />
          <div className="mt-4">
            {metaKinds.length > 0 || !metaReady ? (
              <LinkButton href="/app/connections/meta" variant="secondary">{t("Open")}</LinkButton>
            ) : (
              <LinkButton href={`/api/oauth/meta/start?company=${company.id}`}>{t("Connect with Facebook")}</LinkButton>
            )}
          </div>
        </Card>
        {button("x_twitter", "X (Twitter)", t("One button: how many people saw your posts and clicked, new followers, and posting from the Media library."), `/api/studio/oauth/x_twitter/start?company=${company.id}`, t("Connect with X"), t("Sign in with the X account of your business."), studioProviders(cfg).x)}
        {button("microsoft_ads", "Microsoft Ads (Bing)", t("One button: spend, clicks and sales of your ads on Bing, and making search ads there."), `/api/studio/oauth/microsoft_ads/start?company=${company.id}`, t("Connect Microsoft Ads"), t("Sign in with the Microsoft account that opens ads.microsoft.com."), studioProviders(cfg).microsoftAds)}
        <Card title={t("Upload a spreadsheet (CSV)")} actions={<Badge tone="green">{t("Available")}</Badge>}>
          <p className="text-sm text-gray-600">{t("For any other platform (Meta, Stripe, your CRM…): export a report and upload it. Use our template so numbers are read correctly.")}</p>
          <ServiceInfo id="csv" t={t} />
          <div className="mt-4 flex flex-wrap gap-2">
            <LinkButton href="/app/connections/csv">{t("Upload CSV")}</LinkButton>
            <LinkButton href="/sample-marketing-data.csv" variant="secondary">{t("Download template")}</LinkButton>
          </div>
        </Card>
        <Card title="Stripe" actions={state("stripe")}>
          <p className="text-sm text-gray-600">{t("Money actually received: payments, refunds, disputes, fees and payouts. Feeds billed revenue on the dashboard.")}</p>
          <ServiceInfo id="stripe" t={t} />
          <div className="mt-4">
            <LinkButton href="/app/connections/stripe">{t("Connect with a read-only key")}</LinkButton>
            <p className="mt-2 text-xs text-gray-500">{t("You create the key in Stripe (Developers → API keys). Takes a minute.")}</p>
          </div>
        </Card>
        <Card title="Supabase" actions={state("app_database")}>
          <p className="text-sm text-gray-600">{t("Sign-ups, trials and payments from your own app. Powers the Funnel: where people came from and who paid.")}</p>
          <ServiceInfo id="app_database" t={t} />
          <div className="mt-4">
            {supabaseOAuthConfigured(cfg) ? (
              <LinkButton href={`/api/oauth/supabase/start?company=${company.id}`}>{t("Connect with Supabase")}</LinkButton>
            ) : (
              <LinkButton href="/app/connections/app-database">{t("Connect (3 steps)")}</LinkButton>
            )}
            <p className="mt-2 text-xs text-gray-500">{t("For apps built on Supabase. Read-only access to one folder of your database.")}</p>
          </div>
        </Card>
        <Card title="Bing Webmaster Tools" actions={state("bing_webmaster")}>
          <p className="text-sm text-gray-600">{t("Clicks and impressions of your site on Bing per day, with top search queries or pages. Adds to the dashboard's search totals.")}</p>
          <ServiceInfo id="bing_webmaster" t={t} />
          <div className="mt-4">
            {bingReady ? (
              <LinkButton href={`/api/oauth/bing/start?company=${company.id}`}>{t("Connect with Bing")}</LinkButton>
            ) : (
              <>
                <LinkButton href="/app/connections/bing">{t("Connect with an API key")}</LinkButton>
                <p className="mt-2 text-xs text-gray-500">{t("You get the key in Bing Webmaster (Settings → API Access). Takes a minute.")}</p>
              </>
            )}
          </div>
        </Card>
        {oauthReady && (
          <Card title="Google Business Profile" actions={state("google_business_profile")}>
            <p className="text-sm text-gray-600">{t("Your business on Google Maps and Search per day: views, calls, website clicks, direction requests, messages, bookings and new reviews with their stars.")}</p>
          <ServiceInfo id="google_business_profile" t={t} />
            <div className="mt-4">
              <LinkButton href={`/api/oauth/google/start?provider=google_business_profile&company=${company.id}`}>{t("Connect with Google")}</LinkButton>
              <p className="mt-2 text-xs text-gray-500">{t("Sign in with the Google account that manages your business on Google Maps. We read numbers and review stars only, never reviewers' names or texts.")}</p>
            </div>
          </Card>
        )}
        <Card title="CallRail" actions={state("callrail")}>
          <p className="text-sm text-gray-600">{t("Every incoming call per day and source: answered, missed, voicemails, first-time callers, talk time. Calls count as leads on the dashboard.")}</p>
          <ServiceInfo id="callrail" t={t} />
          <div className="mt-4">
            <LinkButton href="/app/connections/callrail">{t("Connect with a CallRail API key")}</LinkButton>
            <p className="mt-2 text-xs text-gray-500">{t("You create the key in CallRail (Profile → API keys). Takes a minute.")}</p>
          </div>
        </Card>
        <Card title="Yelp" actions={state("yelp_ads")}>
          <p className="text-sm text-gray-600">{t("Your Yelp page and Yelp Ads per day: views, calls, messages and quotes, leads, website clicks, rating and reviews, ad spend and clicks.")}</p>
          <ServiceInfo id="yelp_ads" t={t} />
          <div className="mt-4">
            <LinkButton href="/app/connections/yelp">{t("Connect with a Yelp API key")}</LinkButton>
            <p className="mt-2 text-xs text-gray-500">{t("Yelp switches its reports on for your key on request; the page shows the steps.")}</p>
          </div>
        </Card>
        <Card title="Microsoft Clarity" actions={state("microsoft_clarity")}>
          <p className="text-sm text-gray-600">{t("How visitors behave on your site: sessions, scroll depth, engagement time, rage and dead clicks, script errors.")}</p>
          <ServiceInfo id="microsoft_clarity" t={t} />
          <div className="mt-4">
            <LinkButton href="/app/connections/clarity">{t("Connect with an API token")}</LinkButton>
            <p className="mt-2 text-xs text-gray-500">{t("You create the token in Clarity (Settings → Data Export). Takes a minute.")}</p>
          </div>
        </Card>
        {providersNow.map((p) => (
          <Card key={p} title={PROVIDER_LABEL[p]} actions={live(p) ? state(p) : sample(p) ? <Badge tone="amber">{t("Sample data on")}</Badge> : <Badge tone="gray">{t("Not connected")}</Badge>}>
            <p className="text-sm text-gray-600">
              {p === "ga4"
                ? t("Daily website report numbers: sessions, key events and GA4-reported revenue.")
                : p === "google_search_console"
                ? t("How your site shows up in Google Search: clicks, impressions and position by search query, page, country and device.")
                : t("Daily campaign numbers: cost, impressions, clicks and Google Ads conversions.")}
            </p>
            <ServiceInfo id={p} t={t} />
            <div className="mt-4 space-y-2">
              {oauthReady ? (
                <>
                  <form action="/api/oauth/google/start" method="get">
                    <input type="hidden" name="provider" value={p} />
                    <input type="hidden" name="company" value={company.id} />
                    <Button disabled={space.status !== "ready"}>{live(p)?.status === "expired" ? t("Reconnect with Google") : t("Connect with Google")}</Button>
                    <p className="mt-2 text-xs text-gray-500">{t("Sign in with Google and we find your {what} automatically.", { what: p === "ga4" ? t("Analytics properties") : p === "google_search_console" ? t("Search Console sites") : t("Google Ads accounts") })}</p>
                  </form>
                  {p !== "google_ads" && (
                    <a href={`/app/connections/create?provider=${p}`} className="block text-sm font-medium text-brand-700 hover:underline" data-testid={`create-${p}`}>
                      {p === "ga4" ? t("No Google Analytics yet? Create it here") : t("Site not in Search Console yet? Add it here")}
                    </a>
                  )}
                  {p !== "google_search_console" && <details className="text-xs text-gray-500">
                    <summary className="cursor-pointer">{t("Enter the ID manually instead")}</summary>
                    <form action="/api/oauth/google/start" method="get" className="mt-2 space-y-2">
                      <input type="hidden" name="provider" value={p} />
                      <input type="hidden" name="company" value={company.id} />
                      <label className="block">
                        {p === "ga4" ? t("GA4 property ID (Admin → Property details)") : t("Google Ads customer ID (123-456-7890)")}
                        <input name="account" required pattern={p === "ga4" ? "[0-9]{1,20}" : "[0-9]{3}-?[0-9]{3}-?[0-9]{4}"} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                      </label>
                      <Button variant="secondary" disabled={space.status !== "ready"}>{t("Connect this ID")}</Button>
                    </form>
                  </details>}
                </>
              ) : (
                <p className="text-xs text-gray-500">
                  {t("Live connection is not set up yet: an administrator must configure Google sign-in for this app first (see docs/CONNECTORS.md).")}
                </p>
              )}
              {!oauthReady && !sample(p) && (
                <form action={enableSampleConnectionAction}>
                  <input type="hidden" name="company_id" value={company.id} />
                  <input type="hidden" name="provider_id" value={p} />
                  <Button variant="secondary" disabled={space.status !== "ready"}>{t("Try with sample data")}</Button>
                </form>
              )}
            </div>
          </Card>
        ))}
      </div>
      {!productsFirst && stores}
    </div>
  );
}
