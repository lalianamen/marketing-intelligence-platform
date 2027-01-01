import { tk } from "../i18n";

// What one library file has brought, channel by channel: views → clicks → visits → sign-ups →
// sales → money. Shared by the server loader and the pages (no server code here).
//
// How a sale finds its file: every link we put into an ad or a post carries a short tag,
// "<network>-<first 8 characters of the ad's or post's id>" (e.g. "fb-1a2b3c4d"). It travels as
// utm_content, which GA4 records, and as src, which the company's own app can store with the person.
//
// null everywhere means "nobody can tell us this", never zero.

export type Channel = "facebook" | "instagram" | "meta" | "tiktok" | "youtube" | "google" | "google_business" | "telegram" | "x" | "microsoft" | "yelp";

export const CHANNEL_LABEL: Record<Channel, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  meta: "Facebook + Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  google: "Google Ads",
  google_business: "Google Business Profile",
  telegram: "Telegram",
  x: "X (Twitter)",
  microsoft: "Microsoft Ads (Bing)",
  yelp: "Yelp Ads",
};

const NET: Record<string, Channel> = { fb: "facebook", ig: "instagram", msg: "meta", an: "meta", th: "meta", tt: "tiktok", yt: "youtube", gg: "google", gb: "google_business", tg: "telegram", tw: "x", bg: "microsoft", yl: "yelp" };
const PLATFORM_NET: Record<string, string> = { facebook_page: "fb", instagram: "ig", tiktok: "tt", youtube: "yt", tiktok_ads: "tt", google_ads: "gg", google_business: "gb", telegram: "tg", x_twitter: "tw", microsoft_ads: "bg", yelp_ads: "yl" };
const UTM_SOURCE: Record<string, string> = { fb: "facebook", ig: "instagram", tt: "tiktok", yt: "youtube", gg: "google", gb: "google_business", tg: "telegram", tw: "x", bg: "bing", yl: "yelp" };

/** The part of the tag that names the ad or the post. */
export const placementKey = (id: string) => id.replace(/-/g, "").slice(0, 8).toLowerCase();

/** The whole tag; for Meta ads the network is filled in by Meta itself (fb, ig, msg, an). */
export const placementTag = (platform: string, id: string) => `${platform === "meta_ads" ? "{{site_source_name}}" : (PLATFORM_NET[platform] ?? "xx")}-${placementKey(id)}`;

/** Every tag a placement can come back with. */
export const possibleTags = (platform: string, key: string) => (platform === "meta_ads" ? ["fb", "ig", "msg", "an", "th"] : [PLATFORM_NET[platform] ?? "xx"]).map((n) => `${n}-${key}`);

export function parseTag(tag: string): { channel: Channel; key: string } | null {
  const m = /^([a-z]{2,4})-([0-9a-f]{8})$/.exec(tag);
  return m ? { channel: NET[m[1]!] ?? "meta", key: m[2]! } : null;
}

/**
 * The same address with the tag. The person's own utm tags stay as they are. null: the address
 * already uses both places the tag could go, or it is not a web address.
 */
export function tagUrl(link: string, platform: string, id: string, opts: { paid: boolean; src: boolean }): string | null {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  const tag = placementTag(platform, id);
  const q = u.searchParams;
  const canContent = !q.has("utm_content");
  const canSrc = opts.src && !q.has("src");
  if (!canContent && !canSrc) return null;
  if (![...q.keys()].some((k) => k.startsWith("utm_"))) {
    q.set("utm_source", UTM_SOURCE[tag.split("-")[0]!] ?? platform);
    q.set("utm_medium", opts.paid ? (platform === "google_ads" || platform === "microsoft_ads" || platform === "yelp_ads" ? "cpc" : "paid_social") : "social");
  }
  if (canContent) q.set("utm_content", tag);
  if (canSrc) q.set("src", tag);
  return u.toString();
}

const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, "");

/** Host of the company's website as typed in Settings ("licena.us", "https://www.licena.us/"). */
export function siteHost(website: string | null | undefined): string | null {
  if (!website) return null;
  try {
    return bareHost(new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`).hostname) || null;
  } catch {
    return null;
  }
}

/** Networks where a link inside the post's text can be tapped. */
const TAPPABLE = new Set(["facebook_page", "youtube", "x_twitter"]);

/** Tags the links to the company's own website in a post's text; other links are never touched. */
export function tagCaption(text: string, host: string | null, platform: string, id: string, opts: { src: boolean; max: number }): { text: string; tracked: boolean } {
  if (!host || !TAPPABLE.has(platform)) return { text, tracked: false };
  let tracked = false;
  const out = text.replace(/https?:\/\/[^\s<>"]+/gi, (raw) => {
    const tail = /[.,!?;:)\]»”]+$/.exec(raw)?.[0] ?? "";
    const link = tail ? raw.slice(0, -tail.length) : raw;
    if (siteHost(link) !== host) return raw;
    const tagged = tagUrl(link, platform, id, { paid: false, src: opts.src });
    if (!tagged) return raw;
    tracked = true;
    return tagged + tail;
  });
  // On X the tag costs no room: any link counts as 23 characters.
  return platform !== "x_twitter" && out.length > opts.max ? { text, tracked: false } : { text: out, tracked };
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface ChannelResult {
  channel: Channel;
  paid: boolean;
  /** How many times it was shown or played. */
  views: number | null;
  clicks: number | null;
  spend: number | null;
  spendCurrency: string | null;
  visits: number | null;
  /** Sign-ups from the company's own app, or leads and actions from GA4 (see FileResults.leadKind). */
  leads: number | null;
  sales: number | null;
  revenue: number | null;
}

export type SalesSource = "payments" | "ga4" | "none";

export interface FileResults {
  channels: ChannelResult[];
  total: Omit<ChannelResult, "channel" | "paid">;
  /** Some of its posts hold several files: the numbers are for the whole post. */
  shared: boolean;
  /** Placed somewhere without a tagged link: sales from there cannot be seen. */
  untracked: boolean;
}

export interface LibraryResults {
  files: Record<string, FileResults>;
  salesFrom: SalesSource;
  revenueCurrency: string | null;
  /** Plain sentences: which source did not answer. */
  problems: { who: string; why: string }[];
}

const add = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : a + b);
const NUMBERS = ["views", "clicks", "visits", "leads", "sales", "revenue"] as const;

export const emptyResult = (channel: Channel, paid: boolean): ChannelResult => ({ channel, paid, views: null, clicks: null, spend: null, spendCurrency: null, visits: null, leads: null, sales: null, revenue: null });

/** Adds rows up; money in two currencies is not added (null). */
export function addUp(rows: ChannelResult[]): FileResults["total"] {
  const t = emptyResult("meta", false);
  for (const r of rows) for (const k of NUMBERS) t[k] = add(t[k], r[k]);
  const spent = rows.filter((r) => r.spend !== null);
  const currencies = new Set(spent.map((r) => r.spendCurrency));
  if (currencies.size === 1) {
    t.spend = spent.reduce((s, r) => s + r.spend!, 0);
    t.spendCurrency = [...currencies][0]!;
  }
  const { channel: _c, paid: _p, ...total } = t;
  return total;
}

/** One line per channel and kind (free post / ad), the ones that brought most money first. */
export function byChannel(rows: ChannelResult[]): ChannelResult[] {
  const groups = new Map<string, ChannelResult[]>();
  for (const r of rows) {
    const k = `${r.channel}|${r.paid}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()]
    .map((g) => ({ ...addUp(g), channel: g[0]!.channel, paid: g[0]!.paid }))
    .sort((a, b) => (b.revenue ?? 0) - (a.revenue ?? 0) || (b.sales ?? 0) - (a.sales ?? 0) || (b.views ?? 0) - (a.views ?? 0));
}

/** What $1 of ads brought back; null when either side is unknown or in another currency. */
export function returnPerOne(total: FileResults["total"], revenueCurrency: string | null): number | null {
  if (!total.spend || total.revenue === null || !revenueCurrency || total.spendCurrency !== revenueCurrency) return null;
  return total.revenue / total.spend;
}

/** Order for "Most money first": money, then sales, visits, clicks, views; files without results last. */
export function compareResults(a: FileResults | undefined, b: FileResults | undefined): number {
  for (const k of ["revenue", "sales", "visits", "clicks", "views"] as const) {
    const d = (b?.total[k] ?? -1) - (a?.total[k] ?? -1);
    if (d) return d;
  }
  return 0;
}

// How the library is shown (kept in a cookie, so the choice stays).
export const VIEW_COOKIE = "library_view";
export const SORT_COOKIE = "library_sort";
export const libraryView = (v: unknown): "tiles" | "list" => (v === "list" ? "list" : "tiles");
export const librarySort = (v: unknown): "new" | "money" => (v === "money" ? "money" : "new");

export const LEAD_LABEL: Record<SalesSource, string> = { payments: tk("Sign-ups"), ga4: tk("Leads and actions"), none: tk("Leads and actions") };
