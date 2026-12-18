// Places for Google position checks. Kept free of server code (used by the settings form too).

export interface RankPlace {
  /** "city:los angeles|ca" or "zip:90012". */
  key: string;
  label: string;
  lat: number;
  lng: number;
}

/** US cities of about a million people or more (Census 2023 estimates), at their centre. */
export const US_BIG_CITIES: RankPlace[] = [
  { key: "city:new york|ny", label: "New York, NY", lat: 40.7128, lng: -74.006 },
  { key: "city:los angeles|ca", label: "Los Angeles, CA", lat: 34.0522, lng: -118.2437 },
  { key: "city:chicago|il", label: "Chicago, IL", lat: 41.8781, lng: -87.6298 },
  { key: "city:houston|tx", label: "Houston, TX", lat: 29.7604, lng: -95.3698 },
  { key: "city:phoenix|az", label: "Phoenix, AZ", lat: 33.4484, lng: -112.074 },
  { key: "city:philadelphia|pa", label: "Philadelphia, PA", lat: 39.9526, lng: -75.1652 },
  { key: "city:san antonio|tx", label: "San Antonio, TX", lat: 29.4241, lng: -98.4936 },
  { key: "city:san diego|ca", label: "San Diego, CA", lat: 32.7157, lng: -117.1611 },
  { key: "city:dallas|tx", label: "Dallas, TX", lat: 32.7767, lng: -96.797 },
  { key: "city:jacksonville|fl", label: "Jacksonville, FL", lat: 30.3322, lng: -81.6557 },
  { key: "city:austin|tx", label: "Austin, TX", lat: 30.2672, lng: -97.7431 },
  { key: "city:fort worth|tx", label: "Fort Worth, TX", lat: 32.7555, lng: -97.3308 },
  { key: "city:san jose|ca", label: "San Jose, CA", lat: 37.3382, lng: -121.8863 },
];

/** The whole country: one overall check, Google asked for the United States without a city (DataForSEO location 2840). */
export const US_WHOLE: RankPlace = { key: "country:us", label: "United States (whole country)", lat: 39.8283, lng: -98.5795 };
export const US_LOCATION_CODE = 2840;

/** Radius choices around the business, in miles. */
export const RADIUS_MILES = [3, 5, 10, 15, 25, 50] as const;

/** Distance in miles between two points (haversine). */
export function milesBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Price of one DataForSEO standard-queue SERP page (10 results), USD. https://dataforseo.com/pricing/serp/google-organic-serp-api */
export const DFS_PRICE_PER_PAGE = 0.0006;

/** Rough monthly cost of the checks: queries × places × pages × checks per month. */
export function monthlyCost(keywords: number, places: number, depth: number, everyDays: number): number {
  const pages = Math.ceil(depth / 10);
  return keywords * places * pages * DFS_PRICE_PER_PAGE * (30.4 / Math.max(1, everyDays));
}

/** Search queries typed one per line (or comma-separated), cleaned and de-duplicated. */
export function parseKeywords(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\n,;]+/)) {
    const k = raw.trim().replace(/\s+/g, " ").slice(0, 200);
    if (k && !out.some((x) => x.toLowerCase() === k.toLowerCase())) out.push(k);
  }
  return out.slice(0, 50);
}

/** US ZIP codes in any text ("90012, 91201 91202"). */
export function parseZips(text: string): string[] {
  return [...new Set(text.match(/\b\d{5}\b/g) ?? [])].slice(0, 200);
}

/** "City, ST" or "City, State" lines (cities not in the big-city list). */
export function parseCityLines(text: string): { city: string; state: string }[] {
  const out: { city: string; state: string }[] = [];
  for (const line of text.split(/\n|;/)) {
    const [city, state = ""] = line.split(",").map((s) => s.trim());
    if (city) out.push({ city: city.slice(0, 80), state: state.slice(0, 40) });
  }
  return out.slice(0, 200);
}
