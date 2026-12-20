import { tk } from "./i18n";
import { keywordLang } from "./rankLang";

// Reach map data (shared by the server loader and the map in the browser) and the filtering
// and adding up the map does. Kept free of server code so it can be tested and run in the browser.

export interface ReachPlace {
  country: string;
  region: string;
  city: string;
  lat: number;
  lng: number;
  /** How exact the position is: the city itself, or the centre of its state / country. */
  precision: "city" | "region" | "country";
  /** How to name the place for an ad audience (ZIP or "City, ST"), when it differs from the label. */
  adQuery?: string;
}

export type ReachMetric =
  | "visits" | "actions" | "purchases" | "revenue" | "engaged"
  | "adClicks" | "impressions" | "spend" | "leads" | "adPurchases" | "adRevenue"
  | "searchClicks" | "searchImpr" | "position"
  /** Google Ads by the person's city (user_location_view). */
  | "gadsClicks" | "gadsSpend" | "gadsConv"
  /** CallRail calls by the caller's city (where the phone number is registered). */
  | "calls" | "missedCalls"
  /** Google positions by city / ZIP (DataForSEO): average place; parts are sums and counts. */
  | "rankPos" | "mapsPos" | "rankW" | "rankN" | "mapsW" | "mapsN"
  /** Search Console position × impressions, to work out the average position of a place (not shown). */
  | "posW";

/** Where the map's numbers come from. */
export type ReachSource = "ga4" | "meta" | "gsc" | "rank" | "gads" | "calls";

export const REACH_SOURCES: { id: ReachSource; label: string; campaign: string }[] = [
  { id: "ga4", label: tk("Website (Google Analytics)"), campaign: tk("Campaign") },
  { id: "meta", label: tk("Facebook / Instagram ads"), campaign: tk("Campaign") },
  { id: "gsc", label: tk("Search Console: whole country only"), campaign: tk("Search query") },
  { id: "rank", label: tk("Google positions: cities, states, ZIP"), campaign: tk("Search query") },
  { id: "gads", label: tk("Google Ads: where the ads reach people"), campaign: tk("Campaign") },
  { id: "calls", label: tk("Calls (CallRail): where callers are"), campaign: tk("Call source") },
];

/** Two map widgets: activity (people who visit, act, buy, click ads) and reach (where Google shows you). */
export type ReachMapKind = "activity" | "reach" | "zones";
/** zones (local business): where ads run, where leads and calls come from, where you rank, on one map. */
export const KIND_SOURCES: Record<ReachMapKind, ReachSource[]> = { activity: ["ga4", "meta"], reach: ["rank", "gsc"], zones: ["rank", "gads", "ga4", "calls"] };

export interface ReachRow {
  /** Index into places. */
  p: number;
  src: ReachSource;
  /** Campaign; for Search Console the search query. */
  campaign: string;
  m: Partial<Record<ReachMetric, number>>;
}

export interface ReachMapData {
  status: "ready" | "no_dataset" | "preparing";
  range: { from: string; to: string };
  places: ReachPlace[];
  rows: ReachRow[];
  currency: string | null;
  ga4: { connectionId: string; locationOn: boolean; mapSet: boolean; hasData: boolean; unplacedVisits: number } | null;
  meta: { connectionId: string; locationOn: boolean; hasData: boolean } | null;
  gsc?: { connectionId: string; locationOn: boolean; hasData: boolean } | null;
  gads?: { connectionId: string; hasData: boolean } | null;
  callrail?: { connectionId: string; hasData: boolean } | null;
  /** Google position checks: set up or not, checks still waiting, the latest check day. */
  rank?: { configured: boolean; pending: number; lastChecked: string | null; keySaved?: boolean; enabled?: boolean } | null;
  truncated: boolean;
}

export const REACH_METRICS: { id: ReachMetric; label: string; src: ReachSource; money?: boolean; hint: string }[] = [
  { id: "visits", label: tk("Visits"), src: "ga4", hint: tk("Website visits (GA4).") },
  { id: "actions", label: tk("Leads and actions"), src: "ga4", hint: tk("Key events in GA4: calls, forms, sign-ups.") },
  { id: "purchases", label: tk("Purchases"), src: "ga4", hint: tk("Purchases recorded on the site (GA4).") },
  { id: "revenue", label: tk("Revenue"), src: "ga4", money: true, hint: tk("Revenue GA4 recorded.") },
  { id: "engaged", label: tk("Engaged visits"), src: "ga4", hint: tk("Visits over 10 seconds, 2+ pages or a key event.") },
  { id: "adClicks", label: tk("Ad clicks"), src: "meta", hint: tk("Clicks on Facebook / Instagram ads, by country.") },
  { id: "impressions", label: tk("Ad impressions"), src: "meta", hint: tk("How often the ads were shown, by country.") },
  { id: "spend", label: tk("Ad spend"), src: "meta", money: true, hint: tk("Facebook / Instagram ad spend, by country.") },
  { id: "leads", label: tk("Ad leads"), src: "meta", hint: tk("Leads Meta attributes to the ads, by country.") },
  { id: "searchClicks", label: tk("Search clicks"), src: "gsc", hint: tk("Clicks from Google Search results to the site, by country.") },
  { id: "searchImpr", label: tk("Search impressions"), src: "gsc", hint: tk("How often the site was shown in Google Search, by country.") },
  { id: "position", label: tk("Position in Google"), src: "gsc", hint: tk("Average place in Google Search results (1 = top), by country. Circle size = impressions.") },
  { id: "rankPos", label: tk("Place in Google"), src: "rank", hint: tk("Where the site stands in Google results, asked as if from this city or ZIP (1 = top). Average over the searches.") },
  { id: "mapsPos", label: tk("Place in the Maps block"), src: "rank", hint: tk("Place in the Google Maps block on the results page (1–3); 4 = not in the block.") },
  { id: "gadsClicks", label: tk("Google Ads clicks"), src: "gads", hint: tk("Clicks on Google ads by the city the person was in.") },
  { id: "gadsSpend", label: tk("Google Ads spend"), src: "gads", money: true, hint: tk("Google Ads spend by the city the person was in.") },
  { id: "gadsConv", label: tk("Google Ads conversions"), src: "gads", hint: tk("Conversions Google Ads counts (calls, forms), by city.") },
  { id: "calls", label: tk("Calls"), src: "calls", hint: tk("Incoming calls by the caller's city (where the phone number is registered).") },
  { id: "missedCalls", label: tk("Missed calls"), src: "calls", hint: tk("Calls nobody answered, by the caller's city.") },
];

/** Metrics that are averages, not totals: smaller is better and the circle size comes from another number. */
export const AVERAGE_METRICS: Partial<Record<ReachMetric, ReachMetric>> = { position: "searchImpr", rankPos: "rankN", mapsPos: "mapsN" };

/** Red (bad) → yellow → green (good) for a share between 0 and 1. */
export function heatColor(good: number): string {
  const g = Math.max(0, Math.min(1, good));
  return `hsl(${Math.round(g * 120)}, 75%, 42%)`;
}

/** How good a value is (0–1) for colouring: places 1 → 10+ for positions; share of the biggest otherwise. */
export function goodness(metric: ReachMetric, value: number, max: number): number {
  if (AVERAGE_METRICS[metric]) {
    const worst = metric === "mapsPos" ? 4 : 11;
    return value <= 0 ? 0 : 1 - (Math.min(value, worst) - 1) / (worst - 1);
  }
  return max > 0 ? Math.sqrt(value / max) : 0;
}

/** Colour band for a search position: top 3, first page, further. */
export function positionBand(pos: number): "top" | "page1" | "far" {
  return pos <= 3 ? "top" : pos <= 10 ? "page1" : "far";
}

export interface ReachFilter {
  country?: string;
  region?: string;
  city?: string;
  campaign?: string;
  /** Google position searches in one language (en, es, ru). */
  lang?: string;
}

/** A row passes the search and language filters. */
export function matchesSearch(campaign: string, f: ReachFilter): boolean {
  if (f.campaign && campaign !== f.campaign) return false;
  if (f.lang && keywordLang(campaign) !== f.lang) return false;
  return true;
}

export interface PlaceTotal {
  place: ReachPlace;
  index: number;
  m: Record<ReachMetric, number>;
}

const zero = (): Record<ReachMetric, number> => ({
  visits: 0, actions: 0, purchases: 0, revenue: 0, engaged: 0,
  adClicks: 0, impressions: 0, spend: 0, leads: 0, adPurchases: 0, adRevenue: 0,
  searchClicks: 0, searchImpr: 0, position: 0, posW: 0,
  rankPos: 0, mapsPos: 0, rankW: 0, rankN: 0, mapsW: 0, mapsN: 0,
  gadsClicks: 0, gadsSpend: 0, gadsConv: 0, calls: 0, missedCalls: 0,
});

/** Averages from their parts (position = Σ position×impressions ÷ Σ impressions). */
function finish(m: Record<ReachMetric, number>): void {
  m.position = m.searchImpr > 0 ? m.posW / m.searchImpr : 0;
  m.rankPos = m.rankN > 0 ? m.rankW / m.rankN : 0;
  m.mapsPos = m.mapsN > 0 ? m.mapsW / m.mapsN : 0;
}

export function matchesPlace(p: ReachPlace, f: ReachFilter): boolean {
  if (f.country && p.country !== f.country) return false;
  if (f.region && p.region !== f.region) return false;
  if (f.city && p.city !== f.city) return false;
  return true;
}

/** Totals per place after the filters, biggest first by the chosen metric. */
export function totalsByPlace(data: Pick<ReachMapData, "places" | "rows">, f: ReachFilter, metric: ReachMetric): PlaceTotal[] {
  const by = new Map<number, PlaceTotal>();
  for (const r of data.rows) {
    const place = data.places[r.p];
    if (!place || !matchesPlace(place, f)) continue;
    if (!matchesSearch(r.campaign, f)) continue;
    let t = by.get(r.p);
    if (!t) by.set(r.p, (t = { place, index: r.p, m: zero() }));
    for (const [k, v] of Object.entries(r.m)) t.m[k as ReachMetric] += Number(v) || 0;
  }
  const out = [...by.values()];
  out.forEach((t) => finish(t.m));
  // Search Console: biggest places first. Google positions: weakest places first (where to push ads).
  const sortBy = metric === "position" ? "searchImpr" : metric;
  return out.filter((t) => t.m[metric] > 0).sort((a, b) => b.m[sortBy] - a.m[sortBy]);
}

/** One circle per state (region): cities and state-level rows added up, drawn at the state's centre
 * (US states from the bundled list, elsewhere the middle of its places weighted by the metric). Places with no state stay. */
export function rollUpRegions(list: PlaceTotal[], metric: ReachMetric, centres: Record<string, [number, number]> = {}): PlaceTotal[] {
  const groups = new Map<string, PlaceTotal[]>();
  const out: PlaceTotal[] = [];
  for (const t of list) {
    if (!t.place.region) {
      out.push(t);
      continue;
    }
    const k = `${t.place.country}\u001f${t.place.region}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  let i = 0;
  for (const ts of groups.values()) {
    const first = ts[0]!.place;
    const m = grandTotal(ts);
    const w = ts.reduce((a, t) => a + (t.m[AVERAGE_METRICS[metric] ?? metric] || 0), 0) || ts.length;
    const at = (k: "lat" | "lng") => ts.reduce((a, t) => a + t.place[k] * ((t.m[AVERAGE_METRICS[metric] ?? metric] || 0) || (w === ts.length ? 1 : 0)), 0) / w;
    const c = first.country === "United States" ? centres[first.region] : undefined;
    out.push({ index: -1 - i++, m, place: { country: first.country, region: first.region, city: "", lat: c ? c[0] : at("lat"), lng: c ? c[1] : at("lng"), precision: "region" } });
  }
  const sortBy = metric === "position" ? "searchImpr" : metric;
  return out.filter((t) => t.m[metric] > 0).sort((a, b) => b.m[sortBy] - a.m[sortBy]);
}

/** Sum of every metric over the given places. */
export function grandTotal(list: PlaceTotal[]): Record<ReachMetric, number> {
  const out = zero();
  for (const t of list) for (const k of Object.keys(out) as ReachMetric[]) out[k] += t.m[k];
  finish(out);
  return out;
}

/** Choices for the filter lists, given the filters above them (country → state → city). */
export function filterOptions(data: Pick<ReachMapData, "places" | "rows">, f: ReachFilter) {
  const used = new Set(data.rows.map((r) => r.p));
  const ps = data.places.filter((_, i) => used.has(i));
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return {
    countries: uniq(ps.map((p) => p.country)),
    regions: uniq(ps.filter((p) => !f.country || p.country === f.country).map((p) => p.region)),
    cities: uniq(ps.filter((p) => (!f.country || p.country === f.country) && (!f.region || p.region === f.region)).map((p) => p.city)),
    campaigns: uniq(data.rows.filter((r) => !f.lang || keywordLang(r.campaign) === f.lang).map((r) => r.campaign)),
    langs: uniq(data.rows.map((r) => keywordLang(r.campaign))),
  };
}

/** Name to show for a place: "Glendale, California". */
export function placeLabel(p: ReachPlace): string {
  if (p.city) return p.region ? `${p.city}, ${p.region}` : `${p.city}, ${p.country}`;
  if (p.region) return `${p.region}, ${p.country}`;
  return p.country;
}

/** Circle radius in pixels: area grows with the value. */
export function radiusFor(value: number, max: number, minPx = 5, maxPx = 34): number {
  if (value <= 0 || max <= 0) return 0;
  return minPx + (maxPx - minPx) * Math.sqrt(value / max);
}

/** Deepest zoom for framing places: a country-centre circle means the whole country, a state-centre circle the whole state. */
export function maxZoomFor(precisions: Array<ReachPlace["precision"]>): number {
  if (precisions.includes("country")) return 4;
  if (precisions.includes("region")) return 6;
  return 10;
}

/** One row of the zones table: a city (ZIP checks are added to their city). */
export interface Zone {
  label: string;
  /** For "Advertise here": the ZIP or "City, ST" of the place. */
  adQuery: string | null;
  spend: number;
  adClicks: number;
  leads: number;
  calls: number;
  /** Average place in Google (1 = top); null = not checked here. */
  rank: number | null;
  verdict: "strong" | "raise" | "ads_no_leads" | "top_paid" | "untapped" | "ok";
}

const zoneKey = (p: ReachPlace) => `${p.country}\u001f${p.region}\u001f${p.city.replace(/\s+\d{5}$/, "").toLowerCase()}`;

/**
 * Zones table for a local business: per city, ad spend and clicks (Google Ads), leads (site key
 * events + Google Ads conversions are NOT added: GA4 leads only, to avoid counting one twice), calls
 * (CallRail), and the place in Google; plus what to do there. Only city-level places count.
 */
export function zoneTable(data: Pick<ReachMapData, "places" | "rows">, f: ReachFilter = {}): Zone[] {
  const by = new Map<string, Zone & { rankW: number; rankN: number }>();
  for (const r of data.rows) {
    const place = data.places[r.p];
    if (!place || place.precision !== "city" || !place.city || !matchesPlace(place, f)) continue;
    if (!["gads", "ga4", "calls", "rank"].includes(r.src)) continue;
    const k = zoneKey(place);
    let z = by.get(k);
    if (!z) {
      const city = place.city.replace(/\s+\d{5}$/, "");
      by.set(k, (z = { label: place.region ? `${city}, ${place.region}` : city, adQuery: null, spend: 0, adClicks: 0, leads: 0, calls: 0, rank: null, verdict: "ok", rankW: 0, rankN: 0 }));
    }
    if (place.adQuery && !z.adQuery) z.adQuery = place.adQuery;
    z.spend += r.m.gadsSpend ?? 0;
    z.adClicks += r.m.gadsClicks ?? 0;
    z.leads += r.m.actions ?? 0;
    z.calls += r.m.calls ?? 0;
    z.rankW += r.m.rankW ?? 0;
    z.rankN += r.m.rankN ?? 0;
  }
  const out: Zone[] = [];
  for (const z of by.values()) {
    const rank = z.rankN > 0 ? z.rankW / z.rankN : null;
    const asked = z.leads + z.calls;
    const verdict: Zone["verdict"] =
      asked > 0 && rank !== null && rank > 10 ? "raise"
      : z.spend > 0 && asked === 0 ? "ads_no_leads"
      : rank !== null && rank <= 3 && asked > 0 ? (z.spend > 0 ? "top_paid" : "strong")
      : rank !== null && rank > 10 && z.spend === 0 ? "untapped"
      : "ok";
    const { rankW: _w, rankN: _n, ...rest } = z;
    out.push({ ...rest, rank, verdict });
  }
  // Most asked first, then most spent, then the weakest places in Google.
  return out.sort((a, b) => b.leads + b.calls - (a.leads + a.calls) || b.spend - a.spend || (b.rank ?? 0) - (a.rank ?? 0));
}

export const ZONE_VERDICT: Record<Zone["verdict"], { text: string; tone: "green" | "red" | "amber" | "gray" }> = {
  strong: { text: tk("Strong: top of Google and people ask from here"), tone: "green" },
  top_paid: { text: tk("Top of Google already: check if ads here are still needed"), tone: "amber" },
  raise: { text: tk("People ask from here, but you are low in Google: raise it"), tone: "red" },
  ads_no_leads: { text: tk("Ads run here, no leads or calls yet: check the ads"), tone: "red" },
  untapped: { text: tk("Weak in Google and no ads: a zone to win"), tone: "amber" },
  ok: { text: tk("—"), tone: "gray" },
};
