import "server-only";
import { requireCompanyAccess, requireTab } from "./auth/authz";
import type { Queryable } from "./db";
import { getResourceForCompany, toDatasetRef } from "./registry/registry";
import type { Warehouse, WarehouseProvider } from "./warehouse/types";
import { selectedColumns } from "./connections/manage";
import { countryName, placeOf } from "./geo/places";
import { getTracker, latestRanks, STATES } from "./rank/tracker";
import type { ReachMapData, ReachPlace, ReachRow } from "../lib/reachMap";

// Reach map: where the people who visit, act and buy are, from the location columns the
// sources already store (GA4: country / state / city; Meta ads: country). Rows are added up
// per place and campaign in the warehouse; the browser filters and draws them.

const MAX_ROWS = 8000;

async function runIds(db: Queryable, connectionIds: string[]): Promise<string[]> {
  if (connectionIds.length === 0) return [];
  return (await db.query<{ id: string }>(`select id from public.sync_runs where connection_id = any($1::uuid[])`, [connectionIds])).rows.map((r) => r.id);
}

export async function loadReachMap(
  db: Queryable,
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>,
  userId: string,
  companyId: string,
  range: { from: string; to: string },
): Promise<ReachMapData> {
  await requireCompanyAccess(db, userId, companyId, "read");
  await requireTab(db, userId, companyId, ["dashboard", "analytics"]);
  const empty = (status: ReachMapData["status"]): ReachMapData => ({ status, range, places: [], rows: [], currency: null, ga4: null, meta: null, gsc: null, truncated: false });
  const resource = await getResourceForCompany(db, companyId);
  if (!resource) return empty("no_dataset");
  if (resource.status !== "ready") return empty("preparing");
  const wh = await getWarehouse(resource.provider);
  const ref = toDatasetRef(resource);

  const conns = (
    await db.query<{ id: string; provider_id: string; settings: unknown }>(
      `select id, provider_id, settings from public.company_connections
        where company_id = $1 and status <> 'disconnected' and provider_id in ('ga4', 'meta_ads', 'google_search_console', 'google_ads', 'callrail')`,
      [companyId],
    )
  ).rows;
  const ga4 = conns.filter((c) => c.provider_id === "ga4");
  const meta = conns.filter((c) => c.provider_id === "meta_ads");
  const gsc = conns.filter((c) => c.provider_id === "google_search_console");
  const gads = conns.filter((c) => c.provider_id === "google_ads");
  const callrail = conns.filter((c) => c.provider_id === "callrail");

  const [ga4Runs, metaRuns, gscRuns, gadsRuns, callRuns] = await Promise.all([
    runIds(db, ga4.map((c) => c.id)),
    runIds(db, meta.map((c) => c.id)),
    runIds(db, gsc.map((c) => c.id)),
    runIds(db, gads.map((c) => c.id)),
    runIds(db, callrail.map((c) => c.id)),
  ]);
  // All three warehouse reads at once (each BigQuery query takes seconds).
  const mapSet = ga4.some((c) => (c.settings as { ga4_map?: boolean } | null)?.ga4_map === true);
  const none = Promise.resolve([] as Awaited<ReturnType<typeof wh.rawGroupSums>>);
  const [mapRows, ga4TableRows, metaRows, gscRows, daily, tracker, ranks, gadsRows, callRows] = await Promise.all([
    // The map's own GA4 set (every day, whatever the table holds); the table's rows as a fallback.
    wh.rawGroupSums(ref, {
      syncRunIds: ga4Runs,
      source: "ga4_map",
      range,
      dims: ["country", "region", "city", "sessionCampaignName"],
      sums: ["sessions", "keyEvents", "transactions", "totalRevenue", "engagedSessions"],
      limit: MAX_ROWS,
    }),
    wh.rawGroupSums(ref, {
      syncRunIds: ga4Runs,
      source: "ga4",
      range,
      dims: ["country", "region", "city", "sessionCampaignName"],
      sums: ["sessions", "keyEvents", "transactions", "totalRevenue", "engagedSessions"],
      limit: MAX_ROWS,
    }),
    wh.rawGroupSums(ref, {
      syncRunIds: metaRuns,
      source: "meta_ads",
      range,
      dims: ["country", "campaign_name"],
      sums: ["clicks", "impressions", "spend", "leads", "purchases", "purchase_value"],
      limit: MAX_ROWS,
    }),
    // Search Console: clicks, impressions and position by country and search query (country is its finest place).
    wh.rawGroupSums(ref, {
      syncRunIds: gscRuns,
      source: "google_search_console",
      range,
      dims: ["country", "query"],
      sums: ["impressions", "clicks"],
      products: [["position", "impressions"]],
      limit: MAX_ROWS,
    }),
    wh.queryDaily(ref, range),
    getTracker(db, companyId),
    latestRanks(db, companyId, range),
    // Google Ads by the city people were in (the connector's own small set "google_ads_geo").
    gadsRuns.length
      ? wh.rawGroupSums(ref, { syncRunIds: gadsRuns, source: "google_ads_geo", range, dims: ["country", "region", "city", "campaign_name"], sums: ["clicks", "spend", "conversions"], limit: MAX_ROWS })
      : none,
    // CallRail calls by the caller's city ("callrail_geo").
    callRuns.length
      ? wh.rawGroupSums(ref, { syncRunIds: callRuns, source: "callrail_geo", range, dims: ["country", "region", "city", "campaign_name"], sums: ["calls", "missed"], limit: MAX_ROWS })
      : none,
  ]);
  const ga4Rows = mapRows.length ? mapRows : ga4TableRows;

  const places: ReachPlace[] = [];
  const placeIdx = new Map<string, number>();
  const placeFor = (country: string, region: string, city: string): number | null => {
    if (!country || /^\(not set\)$/i.test(country)) return null;
    const key = `${country}\u001f${region}\u001f${city}`;
    const known = placeIdx.get(key);
    if (known !== undefined) return known;
    const at = placeOf(country, region, city);
    if (!at) return null;
    const clean = (s: string) => (/^\(not set\)$/i.test(s) ? "" : s);
    places.push({
      country: at.countryCode && country.length <= 3 ? countryName(at.countryCode) : country,
      region: clean(region),
      city: clean(city),
      lat: at.lat,
      lng: at.lng,
      precision: at.precision,
    });
    placeIdx.set(key, places.length - 1);
    return places.length - 1;
  };

  const rows: ReachRow[] = [];
  let unplacedGa4 = 0;
  let placedGa4 = 0;
  for (const r of ga4Rows) {
    const [country, region, city, campaign] = r.keys as [string, string, string, string];
    const [visits, actions, purchases, revenue, engaged] = r.values as [number, number, number, number, number];
    const p = placeFor(country, region, city);
    if (p === null) {
      unplacedGa4 += visits;
      continue;
    }
    placedGa4 += visits;
    rows.push({ p, src: "ga4", campaign: campaign || "", m: { visits, actions, purchases, revenue, engaged } });
  }
  for (const r of metaRows) {
    const [country, campaign] = r.keys as [string, string];
    const [clicks, impressions, spend, leads, purchases, purchaseValue] = r.values as [number, number, number, number, number, number];
    const p = placeFor(country, "", "");
    if (p === null) continue;
    rows.push({ p, src: "meta", campaign: campaign || "", m: { adClicks: clicks, impressions, spend, leads, adPurchases: purchases, adRevenue: purchaseValue } });
  }

  for (const r of gadsRows) {
    const [country, region, city, campaign] = r.keys as [string, string, string, string];
    const [clicks, spend, conversions] = r.values as [number, number, number];
    const p = placeFor(country, region, city);
    if (p === null) continue;
    rows.push({ p, src: "gads", campaign: campaign || "", m: { gadsClicks: clicks, gadsSpend: spend, gadsConv: conversions } });
  }
  for (const r of callRows) {
    const [country, region, city, source] = r.keys as [string, string, string, string];
    const [calls, missed] = r.values as [number, number];
    // CallRail gives the state as two letters (CA); places are named by the full state name.
    const p = placeFor(country || "United States", STATES[region] ?? region, city);
    if (p === null) continue;
    rows.push({ p, src: "calls", campaign: source || "", m: { calls, missedCalls: missed } });
  }

  let placedGsc = 0;
  for (const r of gscRows) {
    const [country, query] = r.keys as [string, string];
    const [searchImpr, searchClicks, posW] = r.values as [number, number, number];
    const p = placeFor(country, "", "");
    if (p === null || searchImpr <= 0) continue;
    placedGsc++;
    rows.push({ p, src: "gsc", campaign: query || "", m: { searchImpr, searchClicks, posW } });
  }

  // Google positions by city / ZIP: each place is the exact point Google was asked from.
  // Not found in the checked results counts as one past the depth (shown as "10+").
  let lastChecked: string | null = null;
  // Only the places checked now: after switching (e.g. cities → states) older results would mix in.
  const current = new Set((tracker?.places ?? []).map((p) => p.key));
  for (const r of ranks.rows) {
    if (current.size && !current.has(r.placeKey)) continue;
    const key = `rank\u001f${r.placeKey}`;
    let p = placeIdx.get(key);
    if (p === undefined && r.placeKey.startsWith("state:")) {
      places.push({ country: "United States", region: r.placeLabel, city: "", lat: r.lat, lng: r.lng, precision: "region", adQuery: r.placeLabel });
      p = places.length - 1;
      placeIdx.set(key, p);
    }
    if (p === undefined && r.placeKey === "country:us") {
      places.push({ country: "United States", region: "", city: "", lat: r.lat, lng: r.lng, precision: "country", adQuery: "United States" });
      p = places.length - 1;
      placeIdx.set(key, p);
    }
    if (p === undefined) {
      const zip = r.placeKey.startsWith("zip:") ? r.placeKey.slice(4) : null;
      const st = (r.placeLabel.match(/,\s*([A-Z]{2})$/) ?? [])[1] ?? "";
      const city = zip ? r.placeLabel.replace(/^\d{5} · /, "").replace(/,\s*[A-Z]{2}$/, "") : r.placeLabel.replace(/,\s*[A-Z]{2}$/, "");
      places.push({
        country: "United States",
        region: STATES[st] ?? st,
        city: zip ? `${city} ${zip}` : city,
        lat: r.lat,
        lng: r.lng,
        precision: "city",
        adQuery: zip ?? r.placeLabel,
      });
      p = places.length - 1;
      placeIdx.set(key, p);
    }
    const pos = r.position ?? r.depth + 1;
    rows.push({ p, src: "rank", campaign: r.keyword, m: { rankW: pos, rankN: 1, mapsW: r.localPosition ?? 4, mapsN: 1 } });
    if (!lastChecked || r.checkedOn > lastChecked) lastChecked = r.checkedOn;
  }

  const hasCols = (c: { provider_id: string; settings: unknown }, names: string[]) => names.every((n) => selectedColumns(c).includes(n));
  const currency = daily.rows.find((r) => r.origin === "ga4" && r.currency)?.currency ?? daily.rows.find((r) => r.currency)?.currency ?? null;
  return {
    status: "ready",
    range,
    places,
    rows,
    currency,
    ga4: ga4.length
      ? { connectionId: ga4[0]!.id, locationOn: mapSet || ga4.some((c) => hasCols(c, ["country", "region", "city"])), mapSet, hasData: placedGa4 > 0, unplacedVisits: unplacedGa4 }
      : null,
    gads: gads.length ? { connectionId: gads[0]!.id, hasData: gadsRows.length > 0 } : null,
    callrail: callrail.length ? { connectionId: callrail[0]!.id, hasData: callRows.length > 0 } : null,
    meta: meta.length ? { connectionId: meta[0]!.id, locationOn: meta.some((c) => hasCols(c, ["country"])), hasData: metaRows.length > 0 } : null,
    rank: { configured: Boolean(tracker), pending: ranks.pending, lastChecked, keySaved: Boolean(tracker?.keySaved), enabled: Boolean(tracker?.enabled) },
    gsc: gsc.length ? { connectionId: gsc[0]!.id, locationOn: gsc.some((c) => hasCols(c, ["country"])), hasData: placedGsc > 0 } : null,
    truncated: ga4Rows.length >= MAX_ROWS || metaRows.length >= MAX_ROWS || gscRows.length >= MAX_ROWS,
  };
}
