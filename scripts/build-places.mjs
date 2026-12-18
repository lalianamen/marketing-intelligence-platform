// Builds src/server/geo/places.json: map coordinates for the country / state / city names that
// GA4 reports, so the reach map can place them. Source: GeoNames (CC BY 4.0, https://www.geonames.org).
//
//   curl -O https://download.geonames.org/export/dump/cities1000.zip && unzip cities1000.zip
//   curl -O https://download.geonames.org/export/dump/admin1CodesASCII.txt
//   curl -O https://download.geonames.org/export/dump/countryInfo.txt
//   node scripts/build-places.mjs cities1000.txt admin1CodesASCII.txt countryInfo.txt
//
// Kept: every US place (1,000+ people, neighborhoods included) and places of 15,000+ people elsewhere.
// Shape: { countries: { CC: [name, lat, lng] }, places: { CC: { region: { city: [lat, lng] } } } }.
// Regions and countries without a listed city fall back to the population-weighted centre.

import { readFileSync, writeFileSync } from "node:fs";

const [citiesFile, admin1File, countryFile, out = "src/server/geo/places.json"] = process.argv.slice(2);
if (!citiesFile || !admin1File || !countryFile) {
  console.error("usage: node scripts/build-places.mjs cities1000.txt admin1CodesASCII.txt countryInfo.txt [out.json]");
  process.exit(1);
}

const admin1 = new Map();
for (const line of readFileSync(admin1File, "utf8").split("\n")) {
  const [code, name] = line.split("\t");
  if (code && name) admin1.set(code, name);
}
const countryName = new Map();
for (const line of readFileSync(countryFile, "utf8").split("\n")) {
  if (!line || line.startsWith("#")) continue;
  const f = line.split("\t");
  if (f[0] && f[4]) countryName.set(f[0], f[4]);
}

const round = (n) => Math.round(n * 1000) / 1000;
const places = {};
const best = new Map(); // CC|region|city -> population
const centre = new Map(); // CC -> [sumLat*pop, sumLng*pop, pop]
for (const line of readFileSync(citiesFile, "utf8").split("\n")) {
  const f = line.split("\t");
  if (f.length < 15) continue;
  const [name, ascii, lat, lng, cc, a1, pop] = [f[1], f[2], Number(f[4]), Number(f[5]), f[8], f[10], Number(f[14]) || 0];
  if (!cc || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
  const c = centre.get(cc) ?? [0, 0, 0];
  const w = Math.max(pop, 1);
  centre.set(cc, [c[0] + lat * w, c[1] + lng * w, c[2] + w]);
  if (cc !== "US" && pop < 15000) continue;
  const region = admin1.get(`${cc}.${a1}`) ?? "";
  for (const city of new Set([name, ascii])) {
    const key = `${cc}|${region}|${city}`;
    if ((best.get(key) ?? -1) >= pop) continue;
    best.set(key, pop);
    ((places[cc] ??= {})[region] ??= {})[city] = [round(lat), round(lng)];
  }
}

const countries = {};
for (const [cc, [la, ln, w]] of centre) countries[cc] = [countryName.get(cc) ?? cc, round(la / w), round(ln / w)];
writeFileSync(out, JSON.stringify({ source: "GeoNames, CC BY 4.0", countries, places }));
console.log(`wrote ${out}: ${best.size} places, ${Object.keys(countries).length} countries`);
