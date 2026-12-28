import type { MartRow, Origin } from "./model";
import { formulaRefs, parseFormula } from "./formula";

// The analytics builder's catalog: every number the connected sources collect, under one
// naming scheme ("<source>.<metric>"), plus ready-made formulas. Base metrics are SUMS of the
// stored daily rows; everything else (rates, per-visit values, cross-source totals) is a formula
// over those sums, so ratios are always computed from totals.

export type MetricUnit = "count" | "money" | "percent" | "number";

export interface MetricDef {
  id: string;
  label: string;
  /** Source shown next to the label ("GA4", "Stripe"…); "Formula" for cross-source ones. */
  source: string;
  unit: MetricUnit;
  description: string;
  /** Base metric: a field of the daily rows of one origin. */
  base?: { origin: Origin; field: MartField };
  /** Base metric read from the connector's own rows (a number the shared daily rows have no place for). */
  raw?: { origin: Origin; field: string };
  /** Base metric from the app's own events (per event name): count or amount. */
  appEvent?: { event: string; value: "count" | "amount" };
  /** Derived metric: a formula over other metrics. */
  expr?: string;
  /** Total of several metrics, counting only those with data (one missing source is not "—"). */
  sumOf?: string[];
  /** Monthly number typed in by hand (company_results), spread evenly over the month's days. */
  manual?: "leads" | "sales" | "revenue";
  /** Own numbers of a universal block: the period's value is the average or the latest number, not the sum. */
  agg?: "avg" | "last";
}

export type MartField = "impressions" | "clicks" | "spend" | "sessions" | "conversions" | "leads" | "attributed_revenue" | "billed_revenue";

/** Short prefix per origin (used in metric ids and formulas). */
export const ORIGIN_PREFIX: Partial<Record<Origin, string>> = {
  ga4: "ga4",
  google_search_console: "gsc",
  bing_webmaster: "bing",
  stripe: "stripe",
  app_database: "app",
  meta_ads: "meta",
  facebook_page: "fb",
  instagram: "ig",
  x_twitter: "tw",
  google_ads: "gads",
  microsoft_ads: "msads",
  yelp_ads: "yelp",
  google_business_profile: "gbp",
  callrail: "callrail",
  shopify: "shopify",
  woocommerce: "woo",
  amazon_seller: "amazon",
  walmart_seller: "walmart",
  mirakl: "mirakl",
  google_merchant_center: "gmc",
  ebay: "ebay",
  etsy: "etsy",
  csv: "csv",
};

const SOURCE: Partial<Record<Origin, string>> = {
  ga4: "GA4",
  google_search_console: "Search Console",
  bing_webmaster: "Bing",
  stripe: "Stripe",
  app_database: "Your app",
  meta_ads: "Meta Ads",
  facebook_page: "Facebook Page",
  instagram: "Instagram",
  x_twitter: "X (Twitter)",
  google_ads: "Google Ads",
  microsoft_ads: "Microsoft Ads",
  yelp_ads: "Yelp",
  google_business_profile: "Google Business Profile",
  callrail: "CallRail",
  shopify: "Shopify",
  woocommerce: "WooCommerce",
  amazon_seller: "Amazon",
  walmart_seller: "Walmart",
  mirakl: "Marketplaces (Mirakl)",
  google_merchant_center: "Google Merchant Center",
  ebay: "eBay",
  etsy: "Etsy",
  csv: "CSV",
};

type Base = { field: MartField; key: string; label: string; unit: MetricUnit; description: string };
const AD_BASE: Base[] = [
  { field: "spend", key: "spend", label: "Ad spend", unit: "money", description: "Money spent on ads." },
  { field: "impressions", key: "impressions", label: "Impressions", unit: "count", description: "How many times the ads were shown." },
  { field: "clicks", key: "clicks", label: "Clicks", unit: "count", description: "Clicks on the ads." },
  { field: "conversions", key: "conversions", label: "Conversions", unit: "count", description: "Conversions the ad platform counted." },
];
// Stores and marketplaces: orders and net sales (sales after discounts, minus refunds).
const STORE_BASE: Base[] = [
  { field: "conversions", key: "orders", label: "Orders", unit: "count", description: "Orders placed (cancelled ones are not counted)." },
  { field: "billed_revenue", key: "sales", label: "Net sales", unit: "money", description: "Product sales after discounts, minus refunds; without tax and shipping." },
];
const SEARCH_BASE: Base[] = [
  { field: "clicks", key: "clicks", label: "Clicks", unit: "count", description: "Clicks from search results to your site." },
  { field: "impressions", key: "impressions", label: "Impressions", unit: "count", description: "How often your site was shown in search results." },
];

/** Base metrics each origin fills on the dashboard rows. */
const BASES: Partial<Record<Origin, Base[]>> = {
  ga4: [
    { field: "sessions", key: "sessions", label: "Visits", unit: "count", description: "Sessions on your site (GA4)." },
    { field: "conversions", key: "key_events", label: "Key events", unit: "count", description: "Actions marked as key events in GA4." },
    { field: "attributed_revenue", key: "revenue", label: "Revenue (GA4)", unit: "money", description: "Revenue GA4 recorded." },
  ],
  google_search_console: SEARCH_BASE,
  bing_webmaster: SEARCH_BASE,
  stripe: [{ field: "billed_revenue", key: "revenue", label: "Revenue", unit: "money", description: "Money received: payments minus refunds and lost disputes." }],
  app_database: [
    { field: "leads", key: "signups", label: "Sign-ups", unit: "count", description: "Accounts created in your app." },
    { field: "conversions", key: "purchases", label: "Purchases", unit: "count", description: "Purchases recorded by your app." },
  ],
  meta_ads: [
    ...AD_BASE,
    { field: "leads", key: "leads", label: "Leads from ads", unit: "count", description: "Leads Meta attributes to the ads (forms and site leads)." },
    { field: "attributed_revenue", key: "purchase_value", label: "Purchase value from ads", unit: "money", description: "Value of the purchases Meta attributes to the ads." },
  ],
  facebook_page: [
    { field: "impressions", key: "views", label: "Views of posts", unit: "count", description: "How many times the Page's posts, videos and stories were shown." },
    { field: "clicks", key: "contact_clicks", label: "Contact clicks", unit: "count", description: "Clicks on the Page's button and contact details." },
  ],
  instagram: [
    { field: "impressions", key: "views", label: "Views of posts", unit: "count", description: "How many times your posts, reels and stories were shown." },
    { field: "clicks", key: "contact_clicks", label: "Contact clicks", unit: "count", description: "Taps on call, email, directions and other profile buttons." },
  ],
  x_twitter: [
    { field: "impressions", key: "views", label: "Views of posts", unit: "count", description: "How many times your posts were shown." },
    { field: "clicks", key: "link_clicks", label: "Link clicks", unit: "count", description: "Clicks on links in your posts." },
  ],
  microsoft_ads: AD_BASE,
  google_ads: [
    ...AD_BASE,
    { field: "leads", key: "lsa_leads", label: "Local Services leads", unit: "count", description: "Leads from Google Local Services Ads (calls, messages, bookings), counted on the day they came in." },
  ],
  google_business_profile: [
    { field: "impressions", key: "views", label: "Views on Google Maps and Search", unit: "count", description: "Views of your Business Profile on Google Maps and Search (a person counts once a day)." },
    { field: "clicks", key: "website_clicks", label: "Website clicks", unit: "count", description: "Clicks from your Business Profile to your website." },
    { field: "leads", key: "contacts", label: "Calls, messages and bookings", unit: "count", description: "Taps on Call and Message and bookings from your Business Profile." },
  ],
  shopify: STORE_BASE,
  woocommerce: STORE_BASE,
  amazon_seller: STORE_BASE,
  walmart_seller: STORE_BASE,
  mirakl: STORE_BASE,
  etsy: STORE_BASE,
  ebay: [
    ...STORE_BASE,
    { field: "impressions", key: "listing_impressions", label: "Listing impressions", unit: "count", description: "How often your eBay listings were shown (search and other eBay pages)." },
    { field: "clicks", key: "listing_views", label: "Listing page views", unit: "count", description: "Views of your eBay listing pages." },
  ],
  // Free listings only: Shopping ads clicks are already in Google Ads.
  google_merchant_center: [
    { field: "impressions", key: "impressions", label: "Free listing impressions", unit: "count", description: "How often your products were shown for free on Google (Shopping tab, Search, Images)." },
    { field: "clicks", key: "clicks", label: "Free listing clicks", unit: "count", description: "Clicks on your products in free listings on Google." },
  ],
  callrail: [{ field: "leads", key: "calls", label: "Phone calls", unit: "count", description: "Incoming calls tracked by CallRail, all sources." }],
  yelp_ads: [
    { field: "spend", key: "spend", label: "Ad spend", unit: "money", description: "Money spent on Yelp Ads." },
    { field: "impressions", key: "impressions", label: "Ad impressions", unit: "count", description: "Billed Yelp Ads impressions." },
    { field: "clicks", key: "clicks", label: "Ad clicks", unit: "count", description: "Billed Yelp Ads clicks." },
    { field: "leads", key: "leads", label: "Leads", unit: "count", description: "All Yelp leads: calls, messages, Request a Quote and more (from ads and not)." },
  ],
  csv: [
    ...AD_BASE,
    { field: "sessions", key: "sessions", label: "Sessions", unit: "count", description: "Sessions from the uploaded file." },
    { field: "leads", key: "leads", label: "Leads", unit: "count", description: "Leads from the uploaded file." },
    { field: "attributed_revenue", key: "attributed_revenue", label: "Attributed revenue", unit: "money", description: "Revenue attributed in the uploaded file." },
    { field: "billed_revenue", key: "billed_revenue", label: "Billed revenue", unit: "money", description: "Billed revenue in the uploaded file." },
  ],
};

/** Numbers read straight from the connector's own rows, per origin (key = column name there). */
const RAW_BASES: Partial<Record<Origin, { key: string; label: string; description: string }[]>> = {
  facebook_page: [
    { key: "interactions", label: "Interactions", description: "Reactions, comments, shares and clicks on posts." },
    { key: "page_visits", label: "Page visits", description: "Visits to the Page itself." },
    { key: "new_followers", label: "New followers", description: "New followers." },
  ],
  instagram: [
    { key: "interactions", label: "Interactions", description: "Likes, comments, saves, shares and replies together." },
    { key: "new_followers", label: "New followers", description: "New followers (Meta reports it from 100 followers up)." },
  ],
  x_twitter: [
    { key: "interactions", label: "Interactions", description: "Likes, replies, reposts, clicks and other actions with your posts." },
    { key: "profile_visits", label: "Profile visits", description: "People who opened your profile from a post." },
    { key: "new_followers", label: "New followers", description: "People who followed you from a post." },
  ],
};

/** Per-source formulas (rates and costs computed from that source's own sums). */
function perSourceFormulas(p: string, origin: Origin): MetricDef[] {
  const src = SOURCE[origin] ?? p;
  const out: MetricDef[] = [];
  const keys = new Set((BASES[origin] ?? []).map((b) => b.key));
  if (keys.has("clicks") && keys.has("impressions")) {
    out.push({ id: `${p}.ctr`, label: "Click-through rate", source: src, unit: "percent", expr: `${p}.clicks / ${p}.impressions * 100`, description: "Clicks ÷ impressions." });
  }
  if (keys.has("spend") && keys.has("clicks")) {
    out.push({ id: `${p}.cpc`, label: "Cost per click", source: src, unit: "money", expr: `${p}.spend / ${p}.clicks`, description: "Spend ÷ clicks." });
  }
  if (keys.has("spend") && keys.has("conversions")) {
    out.push({ id: `${p}.cpa`, label: "Cost per conversion", source: src, unit: "money", expr: `${p}.spend / ${p}.conversions`, description: "Spend ÷ conversions." });
  }
  if (origin === "ga4") {
    out.push({ id: "ga4.key_event_rate", label: "Key events per 100 visits", source: src, unit: "percent", expr: "ga4.key_events / ga4.sessions * 100", description: "Key events ÷ visits." });
  }
  return out;
}

/** Formulas across sources, offered when every source they use is connected. */
export const CROSS_FORMULAS: MetricDef[] = [
  { id: "x.search_clicks", label: "All search clicks (Google + Bing)", source: "Formula", unit: "count", expr: "gsc.clicks + bing.clicks", description: "Clicks from Google and Bing search together." },
  { id: "x.search_impressions", label: "All search impressions (Google + Bing)", source: "Formula", unit: "count", expr: "gsc.impressions + bing.impressions", description: "Impressions in Google and Bing together." },
  { id: "x.revenue_per_visit", label: "Revenue per visit", source: "Formula", unit: "money", expr: "stripe.revenue / ga4.sessions", description: "Money received (Stripe) ÷ visits (GA4)." },
  { id: "x.signup_rate", label: "Sign-ups per 100 visits", source: "Formula", unit: "percent", expr: "app.signups / ga4.sessions * 100", description: "Sign-ups (your app) ÷ visits (GA4)." },
  { id: "x.purchase_rate", label: "Purchases per 100 sign-ups", source: "Formula", unit: "percent", expr: "app.purchases / app.signups * 100", description: "Purchases ÷ sign-ups (your app)." },
  { id: "x.revenue_per_signup", label: "Revenue per sign-up", source: "Formula", unit: "money", expr: "stripe.revenue / app.signups", description: "Money received (Stripe) ÷ sign-ups (your app)." },
  { id: "x.clicks_per_signup", label: "Search clicks per sign-up", source: "Formula", unit: "number", expr: "gsc.clicks / app.signups", description: "Google search clicks ÷ sign-ups." },
];

/** Hand-entered monthly results (Dashboard → Results entered by hand). */
export const MANUAL_METRICS: MetricDef[] = [
  { id: "manual.leads", label: "Leads (entered by hand)", source: "Entered by hand", unit: "count", manual: "leads", description: "Leads or calls typed in per month, spread evenly over the month's days." },
  { id: "manual.sales", label: "Sales (entered by hand)", source: "Entered by hand", unit: "count", manual: "sales", description: "Sales or closed jobs typed in per month, spread evenly over the month's days." },
  { id: "manual.revenue", label: "Money received (entered by hand)", source: "Entered by hand", unit: "money", manual: "revenue", description: "Money from sales typed in per month, spread evenly over the month's days." },
];

/**
 * Totals across sources for the results dashboard ("spent vs got back"). Each total counts the
 * parts that exist for the company; ratios are formulas over the totals.
 */
const STORE_PARTS = ["shopify", "woo", "amazon", "walmart", "mirakl", "ebay", "etsy"];

function resultTotals(have: Set<string>): MetricDef[] {
  const out: MetricDef[] = [];
  const pick = (ids: string[]) => ids.filter((id) => have.has(id));
  const add = (id: string, label: string, unit: MetricUnit, parts: string[], description: string) => {
    const p = pick(parts);
    if (p.length) out.push({ id, label, source: "Results", unit, sumOf: p, description: `${description} (${p.join(" + ")})` });
  };
  add("x.ad_spend", "Ad spend, all platforms", "money", ["gads.spend", "msads.spend", "meta.spend", "yelp.spend", "csv.spend"], "Money spent on ads");
  add("x.revenue", "Money back", "money", ["stripe.revenue", ...STORE_PARTS.map((p) => `${p}.sales`), "manual.revenue", "csv.billed_revenue"], "Money received from customers");
  // With call tracking the real calls replace taps on Call in the Business Profile (the same calls, counted twice otherwise).
  const leadParts = ["app.signups", "gads.lsa_leads", have.has("callrail.calls") ? "callrail.calls" : "gbp.contacts", "yelp.leads", "manual.leads", "csv.leads"];
  add("x.leads", "Leads and calls", "count", leadParts, "Leads, sign-ups and calls");
  add("x.sales", "Sales", "count", ["app.purchases", ...STORE_PARTS.map((p) => `${p}.orders`), "manual.sales"], "Purchases, orders or closed jobs");
  // Stores and marketplaces together (products pack).
  add("x.store_sales", "Net sales, all stores", "money", STORE_PARTS.map((p) => `${p}.sales`), "Net sales of every store and marketplace");
  add("x.orders", "Orders, all stores", "count", STORE_PARTS.map((p) => `${p}.orders`), "Orders of every store and marketplace");
  const ids = new Set(out.map((m) => m.id));
  const f = (id: string, label: string, unit: MetricUnit, expr: string, needs: string[], description: string) => {
    if (needs.every((n) => ids.has(n))) out.push({ id, label, source: "Results", unit, expr, description });
  };
  f("x.roas", "Each $1 of ads returned", "number", "x.revenue / x.ad_spend", ["x.revenue", "x.ad_spend"], "Money back ÷ ad spend (ROAS).");
  f("x.roi", "ROI", "percent", "(x.revenue - x.ad_spend) / x.ad_spend * 100", ["x.revenue", "x.ad_spend"], "(Money back − ad spend) ÷ ad spend.");
  f("x.cost_per_lead", "Cost per lead", "money", "x.ad_spend / x.leads", ["x.ad_spend", "x.leads"], "Ad spend ÷ leads.");
  f("x.cost_per_sale", "Cost per sale", "money", "x.ad_spend / x.sales", ["x.ad_spend", "x.sales"], "Ad spend ÷ sales.");
  f("x.avg_order", "Average order", "money", "x.store_sales / x.orders", ["x.store_sales", "x.orders"], "Net sales ÷ orders, all stores.");
  f("x.ad_cost_share", "Ad spend as % of sales", "percent", "x.ad_spend / x.store_sales * 100", ["x.ad_spend", "x.store_sales"], "Ad spend ÷ net sales of all stores (ACoS / TACoS).");
  return out;
}

/** Safe id piece for an app event name. */
export function eventKey(event: string): string {
  return event.toLowerCase().replace(/[^a-z0-9_:-]/g, "_").slice(0, 60);
}

/**
 * The catalog for one company: base metrics of the connected origins, the app's own events
 * (one count metric per event name, plus amount where money is recorded), per-source formulas,
 * and cross-source formulas whose metrics all exist.
 */
export function buildCatalog(origins: Origin[], appEvents: { event: string; hasAmount: boolean }[] = [], opts: { manual?: boolean } = {}): MetricDef[] {
  const out: MetricDef[] = [];
  for (const origin of origins) {
    const p = ORIGIN_PREFIX[origin];
    const bases = BASES[origin];
    if (!p || !bases) continue;
    for (const b of bases) out.push({ id: `${p}.${b.key}`, label: b.label, source: SOURCE[origin] ?? p, unit: b.unit, description: b.description, base: { origin, field: b.field } });
    for (const b of RAW_BASES[origin] ?? []) out.push({ id: `${p}.${b.key}`, label: b.label, source: SOURCE[origin] ?? p, unit: "count", description: b.description, raw: { origin, field: b.key } });
    out.push(...perSourceFormulas(p, origin));
  }
  if (origins.includes("app_database")) {
    for (const e of appEvents.slice(0, 200)) {
      const k = eventKey(e.event);
      out.push({ id: `app.event:${k}`, label: `Event: ${e.event}`, source: "Your app", unit: "count", description: `How many times "${e.event}" happened.`, appEvent: { event: e.event, value: "count" } });
      if (e.hasAmount) out.push({ id: `app.amount:${k}`, label: `Amount: ${e.event}`, source: "Your app", unit: "money", description: `Money recorded with "${e.event}".`, appEvent: { event: e.event, value: "amount" } });
    }
  }
  if (opts.manual) out.push(...MANUAL_METRICS);
  const have = new Set(out.map((m) => m.id));
  for (const f of CROSS_FORMULAS) if ([...formulaRefs(parseFormula(f.expr!))].every((r) => have.has(r))) out.push(f);
  out.push(...resultTotals(have));
  return out;
}

/** Base metric ids a formula needs, expanding catalog formulas (no cycles: depth-limited). */
export function baseRefs(expr: string, catalog: Map<string, MetricDef>, depth = 0): Set<string> {
  const out = new Set<string>();
  if (depth > 5) return out;
  for (const r of formulaRefs(parseFormula(expr))) {
    const m = catalog.get(r);
    if (m?.expr) for (const x of baseRefs(m.expr, catalog, depth + 1)) out.add(x);
    else if (m?.sumOf) for (const p of m.sumOf) for (const x of baseRefs(p, catalog, depth + 1)) out.add(x);
    else out.add(r);
  }
  return out;
}

/** Which origins a set of dashboard rows contains (for building the catalog from data). */
export function originsOf(rows: Pick<MartRow, "origin">[]): Origin[] {
  return [...new Set(rows.map((r) => r.origin))];
}
