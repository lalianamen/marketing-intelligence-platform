import type { PaymentsData } from "./channelMoney";
import { tk } from "./i18n";

// Buyer journey: where people first saw the business and where they came from when they bought
// (shared by the server loader and the widget in the browser; no server code here).
//
// GA4 gives, for every visit, the person's FIRST source (how GA4 first met this browser) and the
// source of the visit itself. Visits with a purchase (or a lead) show the pair "saw you on X →
// bought after coming from Y". Sources are grouped into plain channels here, so "google / cpc"
// and "google / organic" become "Google Ads" and "Google search".

export type JourneyMetric = "purchases" | "revenue" | "actions" | "visits";

export const JOURNEY_METRICS: { id: JourneyMetric; label: string; money?: boolean }[] = [
  { id: "purchases", label: tk("Purchases") },
  { id: "revenue", label: tk("Revenue"), money: true },
  { id: "actions", label: tk("Leads and actions") },
  { id: "visits", label: tk("Visits") },
];

/** One pair: first channel → channel of the visit, with the period's sums. */
export interface JourneyRow {
  first: string;
  last: string;
  /** The raw GA4 "source / medium" of each side (the biggest one, for the detail line). */
  firstSrc: string;
  lastSrc: string;
  m: Record<JourneyMetric, number>;
}

export interface JourneyData {
  status: "ready" | "no_dataset" | "preparing";
  range: { from: string; to: string };
  rows: JourneyRow[];
  currency: string | null;
  /** Ad spend in the period per channel (ad platforms and CSV rows with spend). */
  spend: Record<string, number>;
  /** Currency of the ad spend; null: nothing spent. */
  spendCurrency: string | null;
  /** Ad accounts in several currencies: the spend is not compared with the money. */
  spendMixed: boolean;
  /** Channels of the connected ad platforms, shown even before they spend or sell. */
  adChannels: string[];
  /** Sales from the company's own payments; null when no app database is connected. */
  payments: PaymentsData | null;
  /** null when the company has no GA4 connector. */
  ga4: { connectionId: string; setOn: boolean; hasData: boolean } | null;
  truncated: boolean;
}

/** The channel an ad-spend row belongs to: Meta → Facebook / Instagram ads, Google Ads → Google Ads, CSV by its source name. */
export function spendChannel(origin: string, source: string): string {
  if (origin === "meta_ads") return CHANNELS.metaAds;
  if (origin === "google_ads") return CHANNELS.googleAds;
  if (origin === "microsoft_ads") return CHANNELS.msAds;
  if (origin === "yelp_ads") return CHANNELS.yelp;
  return channelOf(source || origin, "cpc");
}

/** Plain channel names (English keys; the widget translates them). */
export const CHANNELS = {
  direct: tk("Direct (typed the address, bookmark)"),
  googleAds: tk("Google Ads"),
  facebookAds: tk("Facebook ads"),
  instagramAds: tk("Instagram ads"),
  /** Meta ads when nobody tells which of the two (or Messenger and partner apps). */
  metaAds: tk("Facebook / Instagram ads"),
  tiktokAds: tk("TikTok ads"),
  msAds: tk("Microsoft / Bing ads"),
  otherAds: tk("Other ads"),
  yelp: tk("Yelp"),
  googleSearch: tk("Google search"),
  bingSearch: tk("Bing search"),
  otherSearch: tk("Other search engines"),
  maps: tk("Google Maps / Business Profile"),
  ai: tk("AI assistants (ChatGPT etc.)"),
  facebook: tk("Facebook"),
  instagram: tk("Instagram"),
  meta: tk("Facebook / Instagram"),
  youtube: tk("YouTube"),
  tiktok: tk("TikTok"),
  x: tk("X (Twitter)"),
  otherSocial: tk("Other social networks"),
  email: tk("Email"),
  sms: tk("SMS"),
  referral: tk("Other websites"),
  unknown: tk("Unknown"),
  other: tk("Other"),
} as const;

const notSet = (s: string) => !s || /^\(not set\)$|^\(none\)$|^\(data not available\)$/i.test(s);

/** GA4 source + medium → a plain channel. */
export function channelOf(sourceRaw: string, mediumRaw: string): string {
  const source = (sourceRaw ?? "").trim().toLowerCase();
  const medium = (mediumRaw ?? "").trim().toLowerCase();
  if (source === "(direct)" || (source === "direct" && notSet(medium))) return CHANNELS.direct;
  if (notSet(source) && notSet(medium)) return CHANNELS.unknown;

  const isMeta = /(^|[.\s_-])(facebook|fb|instagram|ig|meta|messenger)([.\s_-]|$)|facebook\.com|instagram\.com/.test(source);
  const isInstagram = /(^|[.\s_-])(instagram|ig)([.\s_-]|$)/.test(source);
  const isFacebook = /(^|[.\s_-])(facebook|fb)([.\s_-]|$)/.test(source);
  const isGoogle = /(^|\.)google(\.|$)|^google[\s_-]?ads$|^adwords$|googleadservices|doubleclick/.test(source);
  const isYoutube = /youtube|youtu\.be/.test(source);
  const isTiktok = /tiktok/.test(source);
  const isMs = /bing|microsoft|msn/.test(source);

  // Google Maps / Business Profile links are usually tagged gmb / gbp / google business / maps.
  if (/^(gmb|gbp)$|business[\s._-]?profile|google[\s._-]?(my[\s._-]?)?business|maps\.google|google[\s._-]?maps|^maps$/.test(source) || /^(gmb|gbp|maps|local)$|business[\s._-]?profile/.test(medium)) {
    return CHANNELS.maps;
  }
  // Yelp (page, ads, links from Yelp): one channel, so Yelp Ads spend sits next to its visits.
  if (/(^|\.)yelp(\.|$)|^yelp/.test(source)) return CHANNELS.yelp;
  if (/chatgpt|openai|perplexity|gemini\.google|copilot|claude\.ai|meta\.ai|deepseek|you\.com|phind/.test(source)) return CHANNELS.ai;

  const paid = /^(cpc|ppc|paid|paidsearch|paid[\s_-]|cpm|cpv|cpa|display|banner|ads?$|paid_social|paidsocial|social[\s_-]?paid)/.test(medium) || /(^|[\s_-])paid($|[\s_-])/.test(medium);
  if (paid) {
    // Our own Meta ads name the network themselves: fb, ig, msg (Messenger), an (partner apps), th (Threads).
    if (isInstagram && !isFacebook) return CHANNELS.instagramAds;
    if (isFacebook && !isInstagram) return CHANNELS.facebookAds;
    if (isMeta || /^(msg|an|th)$/.test(source)) return CHANNELS.metaAds;
    if (isGoogle || isYoutube) return CHANNELS.googleAds;
    if (isTiktok) return CHANNELS.tiktokAds;
    if (isMs) return CHANNELS.msAds;
    return CHANNELS.otherAds;
  }
  if (/^(email|e-mail|e_mail|newsletter|mail)$/.test(medium) || /^(email|newsletter|mailchimp|klaviyo|sendgrid|resend)/.test(source) || /mail\.|outlook|gmail/.test(source)) return CHANNELS.email;
  if (/^(sms|text)$/.test(medium) || /^sms$/.test(source)) return CHANNELS.sms;
  if (medium === "organic") {
    if (isGoogle) return CHANNELS.googleSearch;
    if (isMs) return CHANNELS.bingSearch;
    return CHANNELS.otherSearch;
  }
  if (isInstagram && !isFacebook) return CHANNELS.instagram;
  if (isFacebook && !isInstagram) return CHANNELS.facebook;
  if (isMeta) return CHANNELS.meta;
  if (isYoutube) return CHANNELS.youtube;
  if (isTiktok) return CHANNELS.tiktok;
  if (/twitter|^x$|(^|\.)x\.com$|(^|\.)t\.co$/.test(source)) return CHANNELS.x;
  if (/linkedin|lnkd|reddit|pinterest|nextdoor|threads|snapchat|telegram|t\.me|whatsapp/.test(source) || /^(social|social[\s_-]?network|social[\s_-]?media|sm)$/.test(medium)) {
    return CHANNELS.otherSocial;
  }
  if (isGoogle) return CHANNELS.googleSearch;
  if (isMs) return CHANNELS.bingSearch;
  if (/duckduckgo|yahoo|ecosia|brave|yandex|baidu/.test(source)) return CHANNELS.otherSearch;
  if (medium === "referral" || /\./.test(source)) return CHANNELS.referral;
  return CHANNELS.other;
}

export const emptyMetrics = (): Record<JourneyMetric, number> => ({ purchases: 0, revenue: 0, actions: 0, visits: 0 });

/** Raw GA4 rows (first source, first medium, visit source, visit medium + sums) → channel pairs. */
export function toJourneyRows(raw: { keys: string[]; values: number[] }[]): JourneyRow[] {
  const byPair = new Map<string, JourneyRow & { fBest: number; lBest: number }>();
  for (const r of raw) {
    const [fs = "", fm = "", ls = "", lm = ""] = r.keys;
    const [visits = 0, actions = 0, purchases = 0, revenue = 0] = r.values;
    const first = channelOf(fs, fm);
    const last = channelOf(ls, lm);
    const key = `${first}\u001f${last}`;
    const row = byPair.get(key) ?? { first, last, firstSrc: "", lastSrc: "", m: emptyMetrics(), fBest: -1, lBest: -1 };
    row.m.visits += visits;
    row.m.actions += actions;
    row.m.purchases += purchases;
    row.m.revenue += revenue;
    const weight = purchases * 1e6 + actions * 1e3 + visits;
    if (weight > row.fBest) {
      row.fBest = weight;
      row.firstSrc = `${fs} / ${fm}`;
    }
    if (weight > row.lBest) {
      row.lBest = weight;
      row.lastSrc = `${ls} / ${lm}`;
    }
    byPair.set(key, row);
  }
  return [...byPair.values()].map(({ fBest: _f, lBest: _l, ...r }) => r);
}

export interface JourneySummary {
  total: number;
  /** Same channel where they first saw you and where they came from when they bought. */
  same: number;
  /** Totals per first channel and per visit channel, biggest first. */
  byFirst: { channel: string; value: number }[];
  byLast: { channel: string; value: number }[];
  /** Pairs with a value, biggest first. */
  pairs: { first: string; last: string; value: number; firstSrc: string; lastSrc: string }[];
}

export function summarize(rows: JourneyRow[], metric: JourneyMetric, filter: { first?: string; last?: string } = {}): JourneySummary {
  const fTot = new Map<string, number>();
  const lTot = new Map<string, number>();
  const pairs: JourneySummary["pairs"] = [];
  let total = 0;
  let same = 0;
  for (const r of rows) {
    const v = r.m[metric];
    if (!(v > 0)) continue;
    if (filter.first && r.first !== filter.first) continue;
    if (filter.last && r.last !== filter.last) continue;
    total += v;
    if (r.first === r.last) same += v;
    fTot.set(r.first, (fTot.get(r.first) ?? 0) + v);
    lTot.set(r.last, (lTot.get(r.last) ?? 0) + v);
    pairs.push({ first: r.first, last: r.last, value: v, firstSrc: r.firstSrc, lastSrc: r.lastSrc });
  }
  const sorted = (m: Map<string, number>) => [...m].map(([channel, value]) => ({ channel, value })).sort((a, b) => b.value - a.value);
  return { total, same, byFirst: sorted(fTot), byLast: sorted(lTot), pairs: pairs.sort((a, b) => b.value - a.value) };
}

/** The metric to start with: purchases when there are any, otherwise leads, otherwise visits. */
export function defaultMetric(rows: JourneyRow[]): JourneyMetric {
  for (const m of ["purchases", "actions", "visits"] as const) if (rows.some((r) => r.m[m] > 0)) return m;
  return "purchases";
}

/** All numbers per channel: by the visit with the purchase ("last") or by where the person first came from ("first"). */
export function channelTotals(rows: JourneyRow[], side: "first" | "last"): { channel: string; m: Record<JourneyMetric, number> }[] {
  const by = new Map<string, Record<JourneyMetric, number>>();
  for (const r of rows) {
    const ch = side === "first" ? r.first : r.last;
    const m = by.get(ch) ?? emptyMetrics();
    for (const k of Object.keys(m) as JourneyMetric[]) m[k] += r.m[k];
    by.set(ch, m);
  }
  return [...by]
    .map(([channel, m]) => ({ channel, m }))
    .sort((a, b) => b.m.purchases - a.m.purchases || b.m.revenue - a.m.revenue || b.m.actions - a.m.actions || b.m.visits - a.m.visits);
}
