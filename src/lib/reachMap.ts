import { tk } from "./i18n";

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
}

export type ReachMetric = "visits" | "actions" | "purchases" | "revenue" | "engaged" | "adClicks" | "impressions" | "spend" | "leads" | "adPurchases" | "adRevenue";

export interface ReachRow {
  /** Index into places. */
  p: number;
  src: "ga4" | "meta";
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
  truncated: boolean;
}

export const REACH_METRICS: { id: ReachMetric; label: string; src: "ga4" | "meta"; money?: boolean; hint: string }[] = [
  { id: "visits", label: tk("Visits"), src: "ga4", hint: tk("Website visits (GA4).") },
  { id: "actions", label: tk("Leads and actions"), src: "ga4", hint: tk("Key events in GA4: calls, forms, sign-ups.") },
  { id: "purchases", label: tk("Purchases"), src: "ga4", hint: tk("Purchases recorded on the site (GA4).") },
  { id: "revenue", label: tk("Revenue"), src: "ga4", money: true, hint: tk("Revenue GA4 recorded.") },
  { id: "engaged", label: tk("Engaged visits"), src: "ga4", hint: tk("Visits over 10 seconds, 2+ pages or a key event.") },
  { id: "adClicks", label: tk("Ad clicks"), src: "meta", hint: tk("Clicks on Facebook / Instagram ads, by country.") },
  { id: "impressions", label: tk("Ad impressions"), src: "meta", hint: tk("How often the ads were shown, by country.") },
  { id: "spend", label: tk("Ad spend"), src: "meta", money: true, hint: tk("Facebook / Instagram ad spend, by country.") },
  { id: "leads", label: tk("Ad leads"), src: "meta", hint: tk("Leads Meta attributes to the ads, by country.") },
];

export interface ReachFilter {
  country?: string;
  region?: string;
  city?: string;
  campaign?: string;
}

export interface PlaceTotal {
  place: ReachPlace;
  index: number;
  m: Record<ReachMetric, number>;
}

const zero = (): Record<ReachMetric, number> => ({ visits: 0, actions: 0, purchases: 0, revenue: 0, engaged: 0, adClicks: 0, impressions: 0, spend: 0, leads: 0, adPurchases: 0, adRevenue: 0 });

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
    if (f.campaign && r.campaign !== f.campaign) continue;
    let t = by.get(r.p);
    if (!t) by.set(r.p, (t = { place, index: r.p, m: zero() }));
    for (const [k, v] of Object.entries(r.m)) t.m[k as ReachMetric] += Number(v) || 0;
  }
  return [...by.values()].filter((t) => t.m[metric] > 0).sort((a, b) => b.m[metric] - a.m[metric]);
}

/** Sum of every metric over the given places. */
export function grandTotal(list: PlaceTotal[]): Record<ReachMetric, number> {
  const out = zero();
  for (const t of list) for (const k of Object.keys(out) as ReachMetric[]) out[k] += t.m[k];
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
    campaigns: uniq(data.rows.map((r) => r.campaign)),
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
