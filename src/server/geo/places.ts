import "server-only";
import data from "./places.json";
import iso3 from "./iso3.json";
import { usStateName } from "../../lib/studio/usStates";

// Map coordinates for the place names analytics sources report (GA4: "United States" /
// "California" / "Los Angeles"; Meta: "US"). Built by scripts/build-places.mjs from GeoNames
// (CC BY 4.0). A city that is not in the list falls back to its state, then its country, and
// says so, so the map never invents a position.

type Places = {
  countries: Record<string, [string, number, number]>;
  places: Record<string, Record<string, Record<string, [number, number]>>>;
};
const P = data as unknown as Places;

export type Precision = "city" | "region" | "country";
export interface Placed {
  lat: number;
  lng: number;
  precision: Precision;
  countryCode: string | null;
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

let codeByName: Map<string, string> | null = null;
let regionIndex: Map<string, Map<string, { name: string; cities: Map<string, [number, number]> }>> | null = null;

function index() {
  if (codeByName && regionIndex) return { codeByName, regionIndex };
  codeByName = new Map();
  for (const [cc, [name]] of Object.entries(P.countries)) {
    codeByName.set(norm(name), cc);
    codeByName.set(norm(cc), cc);
  }
  // Names GA4 spells differently from GeoNames.
  for (const [alias, cc] of Object.entries({ "united states of america": "US", usa: "US", "south korea": "KR", russia: "RU", czechia: "CZ", turkiye: "TR", "north macedonia": "MK", "cote d ivoire": "CI", "myanmar burma": "MM", "hong kong": "HK" }))
    codeByName.set(alias, cc);
  // Search Console reports three-letter codes ("usa", "gbr").
  for (const [code3, cc] of Object.entries(iso3 as Record<string, string>)) if (!codeByName.has(code3) && P.countries[cc]) codeByName.set(code3, cc);
  regionIndex = new Map();
  for (const [cc, regions] of Object.entries(P.places)) {
    const byRegion = new Map<string, { name: string; cities: Map<string, [number, number]> }>();
    for (const [region, cities] of Object.entries(regions)) {
      const m = new Map<string, [number, number]>();
      for (const [city, ll] of Object.entries(cities)) if (!m.has(norm(city))) m.set(norm(city), ll);
      byRegion.set(norm(region), { name: region, cities: m });
    }
    regionIndex.set(cc, byRegion);
  }
  return { codeByName, regionIndex };
}

/** ISO code for a country name or code ("United States", "US", "usa"), or null. */
export function countryCode(country: string): string | null {
  const { codeByName } = index();
  return codeByName.get(norm(country)) ?? null;
}

function centre(points: [number, number][]): [number, number] {
  const n = points.length;
  return [points.reduce((a, p) => a + p[0], 0) / n, points.reduce((a, p) => a + p[1], 0) / n];
}

/** Where to draw a place. null when even the country is unknown or "(not set)". */
export function placeOf(country: string, region = "", city = ""): Placed | null {
  const { regionIndex } = index();
  const cc = countryCode(country);
  if (!cc) return null;
  const regions = regionIndex.get(cc);
  const r = regions?.get(norm(region));
  const c = norm(city);
  if (c && !c.startsWith("not set")) {
    const inRegion = r?.cities.get(c);
    if (inRegion) return { lat: inRegion[0], lng: inRegion[1], precision: "city", countryCode: cc };
    // Region missing or spelled differently: a city name that is unique in the country is still safe.
    if (!r && regions) {
      const hits = [...regions.values()].map((x) => x.cities.get(c)).filter((x): x is [number, number] => Boolean(x));
      if (hits.length === 1) return { lat: hits[0]![0], lng: hits[0]![1], precision: "city", countryCode: cc };
    }
  }
  if (r && r.cities.size) {
    const [lat, lng] = centre([...r.cities.values()]);
    return { lat, lng, precision: "region", countryCode: cc };
  }
  const ct = P.countries[cc];
  return ct ? { lat: ct[1], lng: ct[2], precision: "country", countryCode: cc } : null;
}

/** Country name for an ISO code (Meta reports codes). */
export function countryName(code: string): string {
  return P.countries[code.toUpperCase()]?.[0] ?? code;
}

/** The centre of a US city typed as "Glendale, CA" or "Glendale, California"; null for anything else. */
export function usCityPoint(typed: string): { lat: number; lng: number } | null {
  const m = /^([^,]+),\s*([A-Za-z .]+?)(?:,\s*(?:US|USA|United States))?$/.exec(typed.trim());
  if (!m) return null;
  const state = usStateName(m[2]!);
  if (!state) return null;
  const city = m[1]!.trim();
  // The list of cities has its own spelling: "New York City", "St. Louis" but "Saint Paul", "Fort Worth".
  const spellings = [city, city.replace(/^(st\.?|saint) /i, "St. "), city.replace(/^st\.? /i, "Saint "), city.replace(/^ft\.? /i, "Fort "), ...(/^new york$/i.test(city) ? ["New York City"] : [])];
  for (const name of spellings) {
    const p = placeOf("US", state, name);
    if (p?.precision === "city") return { lat: p.lat, lng: p.lng };
  }
  return null;
}

const byState = new Map<string, Map<string, [number, number]>>();
/** Cities of a US state by their usual spelling. */
export function usCities(state: string): Map<string, [number, number]> {
  const name = usStateName(state) ?? "";
  let m = byState.get(name);
  if (!m) byState.set(name, (m = new Map(Object.entries(P.places.US?.[name] ?? {}))));
  return m;
}
