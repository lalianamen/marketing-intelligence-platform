// Places for Google position checks. Kept free of server code (used by the settings form too).

import { joinLang, splitLang } from "./rankLang";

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

/** The 50 US states, one point at each state's centre; Google is asked for the whole state ("California,United States"). */
export const US_STATES: RankPlace[] = [
  { key: "state:AL", label: "Alabama", lat: 32.806671, lng: -86.79113 },
  { key: "state:AK", label: "Alaska", lat: 61.370716, lng: -152.404419 },
  { key: "state:AZ", label: "Arizona", lat: 33.729759, lng: -111.431221 },
  { key: "state:AR", label: "Arkansas", lat: 34.969704, lng: -92.373123 },
  { key: "state:CA", label: "California", lat: 36.116203, lng: -119.681564 },
  { key: "state:CO", label: "Colorado", lat: 39.059811, lng: -105.311104 },
  { key: "state:CT", label: "Connecticut", lat: 41.597782, lng: -72.755371 },
  { key: "state:DE", label: "Delaware", lat: 39.318523, lng: -75.507141 },
  { key: "state:FL", label: "Florida", lat: 27.766279, lng: -81.686783 },
  { key: "state:GA", label: "Georgia", lat: 33.040619, lng: -83.643074 },
  { key: "state:HI", label: "Hawaii", lat: 21.094318, lng: -157.498337 },
  { key: "state:ID", label: "Idaho", lat: 44.240459, lng: -114.478828 },
  { key: "state:IL", label: "Illinois", lat: 40.349457, lng: -88.986137 },
  { key: "state:IN", label: "Indiana", lat: 39.849426, lng: -86.258278 },
  { key: "state:IA", label: "Iowa", lat: 42.011539, lng: -93.210526 },
  { key: "state:KS", label: "Kansas", lat: 38.5266, lng: -96.726486 },
  { key: "state:KY", label: "Kentucky", lat: 37.66814, lng: -84.670067 },
  { key: "state:LA", label: "Louisiana", lat: 31.169546, lng: -91.867805 },
  { key: "state:ME", label: "Maine", lat: 44.693947, lng: -69.381927 },
  { key: "state:MD", label: "Maryland", lat: 39.063946, lng: -76.802101 },
  { key: "state:MA", label: "Massachusetts", lat: 42.230171, lng: -71.530106 },
  { key: "state:MI", label: "Michigan", lat: 43.326618, lng: -84.536095 },
  { key: "state:MN", label: "Minnesota", lat: 45.694454, lng: -93.900192 },
  { key: "state:MS", label: "Mississippi", lat: 32.741646, lng: -89.678696 },
  { key: "state:MO", label: "Missouri", lat: 38.456085, lng: -92.288368 },
  { key: "state:MT", label: "Montana", lat: 46.921925, lng: -110.454353 },
  { key: "state:NE", label: "Nebraska", lat: 41.12537, lng: -98.268082 },
  { key: "state:NV", label: "Nevada", lat: 38.313515, lng: -117.055374 },
  { key: "state:NH", label: "New Hampshire", lat: 43.452492, lng: -71.563896 },
  { key: "state:NJ", label: "New Jersey", lat: 40.298904, lng: -74.521011 },
  { key: "state:NM", label: "New Mexico", lat: 34.840515, lng: -106.248482 },
  { key: "state:NY", label: "New York", lat: 42.165726, lng: -74.948051 },
  { key: "state:NC", label: "North Carolina", lat: 35.630066, lng: -79.806419 },
  { key: "state:ND", label: "North Dakota", lat: 47.528912, lng: -99.784012 },
  { key: "state:OH", label: "Ohio", lat: 40.388783, lng: -82.764915 },
  { key: "state:OK", label: "Oklahoma", lat: 35.565342, lng: -96.928917 },
  { key: "state:OR", label: "Oregon", lat: 44.572021, lng: -122.070938 },
  { key: "state:PA", label: "Pennsylvania", lat: 40.590752, lng: -77.209755 },
  { key: "state:RI", label: "Rhode Island", lat: 41.680893, lng: -71.51178 },
  { key: "state:SC", label: "South Carolina", lat: 33.856892, lng: -80.945007 },
  { key: "state:SD", label: "South Dakota", lat: 44.299782, lng: -99.438828 },
  { key: "state:TN", label: "Tennessee", lat: 35.747845, lng: -86.692345 },
  { key: "state:TX", label: "Texas", lat: 31.054487, lng: -97.563461 },
  { key: "state:UT", label: "Utah", lat: 40.150032, lng: -111.862434 },
  { key: "state:VT", label: "Vermont", lat: 44.045876, lng: -72.710686 },
  { key: "state:VA", label: "Virginia", lat: 37.769337, lng: -78.169968 },
  { key: "state:WA", label: "Washington", lat: 47.400902, lng: -121.490494 },
  { key: "state:WV", label: "West Virginia", lat: 38.491226, lng: -80.954453 },
  { key: "state:WI", label: "Wisconsin", lat: 44.268543, lng: -89.616508 },
  { key: "state:WY", label: "Wyoming", lat: 42.755966, lng: -107.30249 },
];

/** DataForSEO location for a place that is a whole area instead of a point. */
export function areaLocation(key: string): { location_code: number } | { location_name: string } | null {
  if (key === "country:us") return { location_code: US_LOCATION_CODE };
  const s = key.startsWith("state:") ? US_STATES.find((p) => p.key === key) : undefined;
  return s ? { location_name: `${s.label},United States` } : null;
}

/** Radius choices around the business, in miles. */
export const RADIUS_MILES = [3, 5, 10, 15, 25, 50] as const;

/** Distance in miles between two points (haversine). */
export function milesBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * DataForSEO standard-queue prices, USD, read 2026-12-22 on https://dataforseo.com/pricing/google-serp/google-organic-serp-api
 * The first page of 10 results includes their check for poisoned results (on by default); each next page is cheaper.
 */
export const DFS_PRICE_FIRST_PAGE = 0.0012;
export const DFS_PRICE_PER_PAGE = 0.0006;

/** Rough monthly cost of the checks: queries × places × price of one check × checks per month. */
export function monthlyCost(keywords: number, places: number, depth: number, everyDays: number): number {
  const pages = Math.ceil(depth / 10);
  return keywords * places * (DFS_PRICE_FIRST_PAGE + (pages - 1) * DFS_PRICE_PER_PAGE) * (30.4 / Math.max(1, everyDays));
}

/** Search queries typed one per line (or comma-separated), cleaned and de-duplicated. "es: …" marks the language by hand (rankLang). */
export function parseKeywords(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\n,;]+/)) {
    const one = splitLang(raw.trim().replace(/\s+/g, " ").slice(0, 200));
    if (!one.text) continue;
    const k = joinLang(one.lang, one.text);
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
