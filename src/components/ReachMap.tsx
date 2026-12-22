"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Layer, LayerGroup, Map as LeafletMap } from "leaflet";
import { useT } from "./I18nProvider";
import { enableMapDataAction } from "@/app/app/dashboard-actions";
import { fmtInt, fmtMoney, fmtNumber } from "@/lib/format";
import { US_STATES } from "@/lib/rankPlaces";
import { keywordText, RANK_LANG_LABEL, type RankLang } from "@/lib/rankLang";

const STATE_CENTRES: Record<string, [number, number]> = Object.fromEntries(US_STATES.map((s) => [s.label, [s.lat, s.lng]]));
import {
  filterOptions,
  matchesSearch,
  grandTotal,
  placeLabel,
  radiusFor,
  maxZoomFor,
  AVERAGE_METRICS,
  goodness,
  heatColor,
  REACH_METRICS,
  REACH_SOURCES,
  KIND_SOURCES,
  totalsByPlace,
  rollUpRegions,
  zoneTable,
  ZONE_VERDICT,
  type ReachMapKind,
  type ReachPlace,
  type ReachSource,
  type ReachFilter,
  type ReachMapData,
  type ReachMetric,
} from "@/lib/reachMap";

// Interactive reach map: one circle per place (bigger = more), colour by metric, a click on a
// circle or a row zooms to that city. Filters: country → state → city, and campaign.

const COLOR: Record<ReachMetric, string> = {
  visits: "#2563eb",
  engaged: "#0891b2",
  actions: "#d97706",
  purchases: "#16a34a",
  revenue: "#15803d",
  adClicks: "#7c3aed",
  impressions: "#6366f1",
  spend: "#db2777",
  leads: "#ea580c",
  adPurchases: "#16a34a",
  adRevenue: "#15803d",
  searchClicks: "#0d9488",
  searchImpr: "#64748b",
  position: "#16a34a",
  posW: "#64748b",
  rankPos: "#16a34a",
  mapsPos: "#16a34a",
  rankW: "#64748b",
  rankN: "#64748b",
  mapsW: "#64748b",
  mapsN: "#64748b",
  gadsClicks: "#2563eb",
  gadsSpend: "#db2777",
  gadsConv: "#ea580c",
  calls: "#16a34a",
  missedCalls: "#dc2626",
};

/** A place as an ad audience: ZIP or "City, ST" for position checks, else "City, State" / state / country. */
function adPlace(p: { country: string; region: string; city: string; adQuery?: string }): string {
  if (p.adQuery) return p.adQuery;
  if (p.city) return p.region ? `${p.city}, ${p.region}` : `${p.city}, ${p.country}`;
  return p.region || p.country;
}

/** enable: shown to people who manage the company, to switch on the map's own GA4 set. */
export function ReachMap({ kind = "activity", data, setupHref, enable = null, height = 440 }: { kind?: ReachMapKind; data: ReachMapData; setupHref: string | null; enable?: { companyId: string; period: string } | null; height?: number }) {
  const t = useT();
  const own = KIND_SOURCES[kind];
  const has = (m: (typeof REACH_METRICS)[number]) => own.includes(m.src) && data.rows.some((r) => r.src === m.src && (r.m[AVERAGE_METRICS[m.id] ?? m.id] ?? 0) > 0);
  const allAvailable = REACH_METRICS.filter(has);
  // The reach map always offers Google positions by city first (with a status while there are none yet).
  const sources = own.map((id) => REACH_SOURCES.find((s) => s.id === id)!).filter((s) => (kind !== "activity" && s.id === "rank") || allAvailable.some((m) => m.src === s.id));
  const [src, setSrc] = useState<ReachSource>(sources[0]?.id ?? own[0]!);
  const available = allAvailable.filter((m) => m.src === src);
  const fallback = REACH_METRICS.filter((m) => m.src === src && !["posW", "rankW", "rankN", "mapsW", "mapsN"].includes(m.id)).slice(0, 1);
  const [metric, setMetric] = useState<ReachMetric>(available[0]?.id ?? fallback[0]?.id ?? "visits");
  const [f, setF] = useState<ReachFilter>({});
  const srcData = useMemo(() => ({ ...data, rows: data.rows.filter((r) => r.src === src) }), [data, src]);
  const chooseSource = (id: ReachSource) => {
    setSrc(id);
    setMetric(allAvailable.find((m) => m.src === id)?.id ?? "visits");
    setF((x) => ({ country: x.country, region: x.region, city: x.city }));
  };
  const srcDef = REACH_SOURCES.find((s) => s.id === src)!;
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const L = useRef<typeof import("leaflet") | null>(null);
  const [ready, setReady] = useState(false);
  const lastFit = useRef<string | null>(null);

  // Activity map: states first; picking a state shows its cities.
  const byState = kind === "activity" && !f.region && !f.city;
  // A whole state or country stands for itself (state roll-up, position checks); a GA4 row whose city
  // or state Google did not know says so: "California — city unknown".
  const nameOf = (p: { index: number; place: ReachPlace }) => {
    const whole = p.index < 0 || src === "rank";
    if (p.place.precision === "region") return whole ? p.place.region : t("{place} — city unknown", { place: p.place.region });
    if (p.place.precision === "country") return whole ? p.place.country : t("{place} — state unknown", { place: p.place.country });
    return placeLabel(p.place);
  };
  const list = useMemo(() => {
    const raw = totalsByPlace(srcData, f, metric);
    return byState ? rollUpRegions(raw, metric, STATE_CENTRES) : raw;
  }, [srcData, f, metric, byState]);
  const all = useMemo(() => totalsByPlace(srcData, { campaign: f.campaign, lang: f.lang }, metric), [srcData, f.campaign, f.lang, metric]);
  const total = useMemo(() => grandTotal(list), [list]);
  const opts = useMemo(() => filterOptions(srcData, f), [srcData, f]);
  const isAvg = Boolean(AVERAGE_METRICS[metric]);
  const sizeOf = AVERAGE_METRICS[metric] ?? metric;
  const def = REACH_METRICS.find((m) => m.id === metric)!;
  const fmt = (v: number, id: ReachMetric = metric) =>
    AVERAGE_METRICS[id] ? fmtNumber(v, 1) : REACH_METRICS.find((m) => m.id === id)?.money ? fmtMoney(v, data.currency) : fmtInt(v);
  const isGa4 = def.src === "ga4";

  // Leaflet needs the browser: load it after the first render.
  useEffect(() => {
    let off = false;
    void import("leaflet").then((mod) => {
      if (off || !mapEl.current || map.current) return;
      L.current = mod;
      const m = mod.map(mapEl.current, { scrollWheelZoom: false, worldCopyJump: true }).setView([37.5, -96], 4);
      // OpenStreetMap's own tiles: free, no key, attribution required (tile usage policy: normal browser use).
      // Shown in soft grey so the circles stand out.
      mod.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        className: "reach-tiles",
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://www.geonames.org">GeoNames</a>',
      }).addTo(m);
      layer.current = mod.layerGroup().addTo(m);
      map.current = m;
      setReady(true);
    });
    return () => {
      off = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  // Circles for the filtered places; the view follows the filter.
  useEffect(() => {
    const mod = L.current;
    if (!ready || !mod || !map.current || !layer.current) return;
    layer.current.clearLayers();
    const max = Math.max(0, ...list.map((p) => p.m[sizeOf]));
    const maxValue = Math.max(0, ...list.map((p) => p.m[metric]));
    const markers: Layer[] = [];
    // Per place, each search's own result (for the tooltip of position checks).
    const perSearch = new Map<number, string[]>();
    if (src === "rank") {
      for (const r of srcData.rows) {
        if (!matchesSearch(r.campaign, f)) continue;
        const n = Number(r.m.rankN ?? 0);
        if (!n) continue;
        const pos = Number(r.m.rankW ?? 0) / n;
        const maps = Number(r.m.mapsN ?? 0) ? Number(r.m.mapsW ?? 0) / Number(r.m.mapsN) : 0;
        const line = `${keywordText(r.campaign)}: ${pos > 10 ? t("not in top 10") : `#${Math.round(pos)}`}${maps && maps < 4 ? ` · ${t("Maps")} #${Math.round(maps)}` : ""}`;
        perSearch.set(r.p, [...(perSearch.get(r.p) ?? []), line]);
      }
    }
    // Many points (e.g. 50 states) get smaller dots so they do not cover each other.
    const dot = list.length > 20 ? 24 : 30;
    for (const p of [...list].reverse()) {
      const v = p.m[sizeOf];
      const colour = heatColor(goodness(metric, p.m[metric], maxValue));
      const c =
        src === "rank"
          ? mod.marker([p.place.lat, p.place.lng], {
              icon: mod.divIcon({
                className: "",
                iconSize: [dot, dot],
                iconAnchor: [dot / 2, dot / 2],
                html: `<div style="width:${dot}px;height:${dot}px;border-radius:9999px;background:${colour};color:#fff;font:600 ${dot > 26 ? 12 : 10}px/${dot}px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff,0 1px 4px rgba(0,0,0,.35)">${p.m[metric] > 10 || (metric === "mapsPos" && p.m[metric] >= 4) ? (metric === "mapsPos" ? "—" : "10+") : Math.round(p.m[metric])}</div>`,
              }),
            })
          : mod.circleMarker([p.place.lat, p.place.lng], {
              radius: radiusFor(v, max),
              color: colour,
              weight: 1,
              fillColor: colour,
              fillOpacity: p.place.precision === "city" || byState ? 0.55 : 0.25,
              dashArray: p.place.precision === "city" || byState ? undefined : "4 3",
            });
      const lines = src === "rank"
        ? [
            `${t("Place in Google")}: ${p.m.rankPos > 10 ? t("not in top 10") : fmtNumber(p.m.rankPos, 1)}`,
            p.m.mapsN ? `${t("Place in the Maps block")}: ${p.m.mapsPos >= 4 ? t("not in the block") : fmtNumber(p.m.mapsPos, 1)}` : "",
            ...(perSearch.get(p.index) ?? []).slice(0, 8),
          ]
        : src === "gsc"
        ? [
            `${t("Position in Google")}: ${fmtNumber(p.m.position, 1)}`,
            `${t("Search clicks")}: ${fmtInt(p.m.searchClicks)}`,
            `${t("Search impressions")}: ${fmtInt(p.m.searchImpr)}`,
          ]
        : isGa4
        ? [
            `${t("Visits")}: ${fmtInt(p.m.visits)}`,
            `${t("Leads and actions")}: ${fmtInt(p.m.actions)}`,
            p.m.purchases ? `${t("Purchases")}: ${fmtInt(p.m.purchases)}` : "",
            p.m.revenue ? `${t("Revenue")}: ${fmtMoney(p.m.revenue, data.currency)}` : "",
            p.m.visits ? `${t("Actions per 100 visits")}: ${fmtNumber((p.m.actions / p.m.visits) * 100, 1)}` : "",
          ]
        : [
            `${t("Ad clicks")}: ${fmtInt(p.m.adClicks)}`,
            `${t("Ad impressions")}: ${fmtInt(p.m.impressions)}`,
            p.m.spend ? `${t("Ad spend")}: ${fmtMoney(p.m.spend, data.currency)}` : "",
            p.m.leads ? `${t("Ad leads")}: ${fmtInt(p.m.leads)}` : "",
          ];
      const where = p.place.precision === "city" || p.index < 0 || src === "rank" ? "" : `<br><i>${t(p.place.precision === "region" ? "Shown at the centre of the state" : "Shown at the centre of the country")}</i>`;
      const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
      c.bindTooltip(`<b>${esc(nameOf(p))}</b><br>${lines.filter(Boolean).map(esc).join("<br>")}${where}`, { sticky: true });
      c.on("click", () => setF((x) => ({ ...x, country: p.place.country, region: p.place.region || undefined, city: p.place.city || undefined })));
      c.addTo(layer.current);
      markers.push(c);
    }
    // Reframe only when the person changes the metric or filters, or the first places appear.
    // The page refreshes every few seconds while data loads; that must not undo the person's own zoom.
    const fitKey = JSON.stringify([src, metric, f]);
    if (markers.length && fitKey !== lastFit.current) {
      lastFit.current = fitKey;
      // Frame the places that hold 90% of the number, so a few far-away visits do not zoom the map out.
      const sum = list.reduce((a, p) => a + p.m[metric], 0);
      let acc = 0;
      const main = list.filter((p) => {
        const take = acc < sum * 0.9;
        acc += p.m[metric];
        return take;
      });
      // Alaska and Hawaii are far away: frame the mainland when there are mainland points too.
      const mainland = list.filter((p) => !(p.place.country === "United States" && (p.place.lng < -129 || p.place.lat < 23)));
      const framed = isAvg || byState ? (mainland.length ? mainland : list) : main;
      const b = mod.latLngBounds(framed.map((p) => [p.place.lat, p.place.lng] as [number, number]));
      // A circle at a country or state centre stands for the whole area, so never zoom in past that area.
      const zoom = maxZoomFor(framed.map((p) => p.place.precision));
      if (f.city && list.length === 1 && list[0]?.place.precision === "city") map.current.setView(b.getCenter(), 11);
      else if (framed.length === 1) map.current.setView(b.getCenter(), zoom);
      else map.current.fitBounds(b.pad(0.2), { maxZoom: zoom });
    }
  }, [ready, list, metric, sizeOf, isAvg, src, srcData, isGa4, data.currency, f, t, byState]);

  const sel = "rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm";
  const ga4Off = data.ga4 && !data.ga4.hasData;
  const filtered = Boolean(f.country || f.region || f.city || f.campaign || f.lang);

  const offerMapSet = kind !== "reach" && data.ga4 && !data.ga4.mapSet;
  const zones = useMemo(() => (kind === "zones" ? zoneTable(data, { country: f.country, region: f.region }) : []), [kind, data, f.country, f.region]);

  return (
    <div className="space-y-3" data-testid="reach-map">
      {offerMapSet && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm" data-testid="map-enable-set">
          <p className="max-w-3xl text-gray-800">
            {t("Switch on the map's own GA4 data: visits, leads and purchases by city for every day, separately from the GA4 table (its column limit does not apply). The last 90 days load right away.")}
          </p>
          {enable ? (
            <form action={enableMapDataAction}>
              <input type="hidden" name="company_id" value={enable.companyId} />
              <input type="hidden" name="connection_id" value={data.ga4!.connectionId} />
              <input type="hidden" name="p" value={enable.period} />
              <button className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 min-h-10" data-testid="map-enable-button">{t("Switch on map data")}</button>
            </form>
          ) : (
            <p className="text-xs text-gray-600">{t("The agency can switch this on.")}</p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm text-gray-700">
        {sources.length > 1 && (
          <label className="flex flex-wrap items-center gap-2">
            {t("Data")}
            <select className={sel} value={src} onChange={(e) => chooseSource(e.target.value as ReachSource)} data-testid="map-source">
              {sources.map((s) => <option key={s.id} value={s.id}>{t(s.label)}</option>)}
            </select>
          </label>
        )}
        {kind !== "activity" && data.rank !== undefined && (
          <a href="/app/rank" className="text-brand-700 hover:underline" data-testid="map-rank-setup">
            {data.rank?.configured ? t("Google position settings") : t("Set up Google positions")}
          </a>
        )}
        {data.rank?.pending ? <span className="text-xs text-amber-700">{t("{n} position checks waiting for results", { n: data.rank.pending })}</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={t("Show on the map")}>
        {(available.length ? available : fallback).map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={m.id === metric}
            title={t(m.hint)}
            onClick={() => setMetric(m.id)}
            className={`rounded-full px-3 py-1 text-sm ring-1 ${m.id === metric ? "bg-gray-900 text-white ring-gray-900" : "bg-white text-gray-700 ring-gray-300 hover:bg-gray-50"}`}
          >
            <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: COLOR[m.id] }} />
            {t(m.label)}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-2 text-xs text-gray-600">
        <label>{t("Country")}
          <select className={`${sel} mt-0.5 block`} value={f.country ?? ""} onChange={(e) => setF((x) => ({ campaign: x.campaign, lang: x.lang, country: e.target.value || undefined }))} data-testid="map-country">
            <option value="">{t("All")}</option>
            {opts.countries.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label>{t("State / region")}
          <select className={`${sel} mt-0.5 block`} value={f.region ?? ""} onChange={(e) => setF((x) => ({ campaign: x.campaign, lang: x.lang, country: x.country, region: e.target.value || undefined }))} data-testid="map-region">
            <option value="">{t("All")}</option>
            {opts.regions.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label>{t("City")}
          <select className={`${sel} mt-0.5 block max-w-56`} value={f.city ?? ""} onChange={(e) => setF((x) => ({ ...x, city: e.target.value || undefined }))} data-testid="map-city">
            <option value="">{t("All")}</option>
            {opts.cities.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        {src === "rank" && opts.langs.length > 1 && (
          <label>{t("Search language")}
            <select className={`${sel} mt-0.5 block`} value={f.lang ?? ""} onChange={(e) => setF((x) => ({ ...x, campaign: undefined, lang: e.target.value || undefined }))} data-testid="map-lang">
              <option value="">{t("All")}</option>
              {opts.langs.map((c) => <option key={c} value={c}>{t(RANK_LANG_LABEL[c as RankLang] ?? c)}</option>)}
            </select>
          </label>
        )}
        {opts.campaigns.length > 1 && (
          <label>{t(srcDef.campaign)}
            <select className={`${sel} mt-0.5 block max-w-64`} value={f.campaign ?? ""} onChange={(e) => setF((x) => ({ ...x, campaign: e.target.value || undefined }))} data-testid="map-campaign">
              <option value="">{t("All")}</option>
              {opts.campaigns.map((c) => <option key={c} value={c}>{src === "rank" ? keywordText(c) : c}</option>)}
            </select>
          </label>
        )}
        {filtered && (
          <button type="button" onClick={() => setF({})} className="rounded-lg px-2 py-1 text-sm text-brand-700 hover:underline">{t("Reset")}</button>
        )}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="relative lg:col-span-2">
          <style>{".reach-tiles{filter:grayscale(1) brightness(1.06) contrast(.9)}"}</style>
          <div ref={mapEl} style={{ height }} className="z-0 w-full overflow-hidden rounded-lg border border-gray-200 bg-gray-100" aria-label={t(kind === "reach" ? "Reach map" : kind === "zones" ? "Zones" : "Activity map")} />
          {src === "ga4" && list.length > 0 && list.every((p) => p.place.precision === "country") && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-[500] flex justify-center px-12" data-testid="map-country-only">
              <p className="rounded-lg bg-white/95 px-3 py-2 text-center text-xs text-gray-700 shadow">
                {offerMapSet
                  ? t("Only countries are known so far: one circle is the whole country, drawn at its centre. Press \"Switch on map data\" above to see cities.")
                  : t("Only countries are known so far: one circle is the whole country, drawn at its centre. Cities appear once the data has loaded.")}
              </p>
            </div>
          )}
          {src === "rank" && list.length === 0 && all.length === 0 && (
            <div className="absolute inset-0 z-[500] flex items-center justify-center p-6 text-center" data-testid="map-rank-status">
              <div className="max-w-md rounded-lg bg-white/95 px-4 py-3 text-sm text-gray-800 shadow">
                <p className="font-medium">
                  {!data.rank?.keySaved
                    ? t("Google positions by city are not set up yet.")
                    : data.rank.pending
                      ? t("Checking now: {n} checks waiting. Results arrive in about 5–45 minutes.", { n: data.rank.pending })
                      : !data.rank.enabled
                        ? t("Checks are switched off, so nothing has been checked yet.")
                        : t("No results yet.")}
                </p>
                <p className="mt-1 text-xs text-gray-600">
                  {!data.rank?.keySaved
                    ? t("Connect your DataForSEO account, write your site and searches, then press Save.")
                    : data.rank.pending
                      ? t("Points from red (weak) to green (place 1) appear here by city.")
                      : !data.rank.enabled
                        ? t("Open the settings, tick \"Checks switched on\" and press Save. Without chosen places the whole US and its big cities are checked.")
                        : t("Open the settings and press \"Check now\".")}
                </p>
                {!data.rank?.pending && <a href="/app/rank" className="mt-2 inline-block rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 min-h-10">{t("Open position settings")}</a>}
              </div>
            </div>
          )}
          {list.length === 0 && !(src === "rank" && all.length === 0) && (
            <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center p-6 text-center">
              <p className="rounded-lg bg-white/90 px-4 py-3 text-sm text-gray-700 shadow">{all.length === 0 ? t("No places with this number in the period.") : t("Nothing here with these filters.")}</p>
            </div>
          )}
        </div>
        <div className="min-w-0">
          <p className="text-sm text-gray-600">
            {t(def.label)}{filtered ? ` · ${t("filtered")}` : ""}
          </p>
          <p className="text-2xl font-semibold text-gray-900" data-testid="map-total">{list.length ? fmt(total[metric]) : "—"}</p>
          {isGa4 && total.visits > 0 && (
            <p className="text-xs text-gray-500">
              {t("{a} leads and actions from {v} visits", { a: fmtInt(total.actions), v: fmtInt(total.visits) })}
              {total.revenue ? ` · ${fmtMoney(total.revenue, data.currency)}` : ""}
            </p>
          )}
          <div className="mt-1 flex items-center gap-2 text-xs text-gray-500" data-testid="map-legend">
            <span>{isAvg ? (metric === "mapsPos" ? t("not in block") : "10+") : t("few")}</span>
            <span className="h-2 w-28 rounded-full" style={{ background: `linear-gradient(to right, ${heatColor(0)}, ${heatColor(0.5)}, ${heatColor(1)})` }} />
            <span>{isAvg ? "1" : t("many")}</span>
            {metric === "position" && <span>· {t("Circle size = impressions")}</span>}
          </div>
          {src === "rank" && <p className="mt-1 text-xs text-gray-500">{t("Weakest places first. Pick a place to advertise there.")}</p>}
          {kind === "activity" && list.length > 0 && (
            <p className="mt-1 text-xs text-gray-500" data-testid="map-level">
              {byState ? t("By state. Click a state to see its cities.") : (
                <>
                  {t("Cities in {state}.", { state: f.region ?? f.city ?? "" })}{" "}
                  <button type="button" className="text-brand-700 hover:underline" onClick={() => setF((x) => ({ campaign: x.campaign, lang: x.lang, country: x.country }))}>{t("← All states")}</button>
                </>
              )}
            </p>
          )}
          {(f.city || f.region || f.country) && list[0] && (
            <a
              href={`/app/studio?where=${encodeURIComponent(adPlace(list.length === 1 ? list[0].place : { country: f.country ?? "", region: f.region ?? "", city: f.city ?? "" }))}`}
              className="mt-2 inline-block rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 min-h-10"
              data-testid="map-advertise"
            >
              {t("Advertise here: {place}", { place: adPlace(list.length === 1 ? list[0].place : { country: f.country ?? "", region: f.region ?? "", city: f.city ?? "" }) })}
            </a>
          )}
          <div className="mt-2 max-h-[360px] overflow-auto">
            <table className="w-full text-sm" data-testid="map-table">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1 pr-2 font-medium">{t("City or area")}</th>
                  <th className="py-1 pr-2 text-right font-medium">{t(def.label)}</th>
                  {metric === "position" && <th className="py-1 text-right font-medium">{t("Search impressions")}</th>}
                  {isGa4 && metric !== "actions" && <th className="py-1 text-right font-medium" title={t("Leads and actions per 100 visits")}>{t("Actions")}</th>}
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 50).map((p) => (
                  <tr key={p.index} className="cursor-pointer border-t border-gray-100 hover:bg-gray-50" onClick={() => setF((x) => ({ ...x, country: p.place.country, region: p.place.region || undefined, city: p.place.city || undefined }))}>
                    <td className="py-1 pr-2">
                      {nameOf(p)}
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      <span className="rounded px-1.5 py-0.5 text-white" style={{ background: heatColor(goodness(metric, p.m[metric], list.reduce((a, x) => Math.max(a, x.m[metric]), 0))) }}>
                        {src === "rank" && p.m[metric] > 10 ? "10+" : metric === "mapsPos" && p.m[metric] >= 4 ? "—" : fmt(p.m[metric])}
                      </span>
                    </td>
                    {metric === "position" && <td className="py-1 text-right tabular-nums">{fmtInt(p.m.searchImpr)}</td>}
                    {isGa4 && metric !== "actions" && <td className="py-1 text-right tabular-nums">{fmtInt(p.m.actions)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length > 50 && <p className="mt-1 text-xs text-gray-500">{t("Top 50 of {n} places. Narrow the filters to see the rest.", { n: list.length })}</p>}
          </div>
        </div>
      </div>

      {kind === "zones" && (
        <div className="overflow-x-auto" data-testid="zones-table">
          <p className="mb-1 text-sm font-medium text-gray-800">{t("Zones: ads, leads, calls and your place in Google, by city")}</p>
          {zones.length === 0 ? (
            <p className="text-sm text-gray-500">{t("No city data yet. It appears when Google Ads, GA4 map data, CallRail or Google positions by ZIP have data for the period.")}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1 pr-2 font-medium">{t("City")}</th>
                  <th className="py-1 pr-2 text-right font-medium">{t("Google Ads spend")}</th>
                  <th className="py-1 pr-2 text-right font-medium">{t("Google Ads clicks")}</th>
                  <th className="py-1 pr-2 text-right font-medium">{t("Leads from the site")}</th>
                  <th className="py-1 pr-2 text-right font-medium">{t("Calls")}</th>
                  <th className="py-1 pr-2 text-right font-medium">{t("Place in Google")}</th>
                  <th className="py-1 pr-2 font-medium">{t("What to do")}</th>
                </tr>
              </thead>
              <tbody>
                {zones.slice(0, 40).map((z) => {
                  const v = ZONE_VERDICT[z.verdict];
                  const tone = { green: "text-green-700", red: "text-red-700", amber: "text-amber-700", gray: "text-gray-400" }[v.tone];
                  return (
                    <tr key={z.label} className="border-t border-gray-100" data-testid="zone-row">
                      <td className="py-1 pr-2">{z.label}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{z.spend ? fmtMoney(z.spend, data.currency) : "—"}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{z.adClicks ? fmtInt(z.adClicks) : "—"}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{z.leads ? fmtInt(z.leads) : "—"}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{z.calls ? fmtInt(z.calls) : "—"}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">
                        {z.rank === null ? "—" : (
                          <span className="rounded px-1.5 py-0.5 text-white" style={{ background: heatColor(goodness("rankPos", z.rank, 0)) }}>{z.rank > 10 ? "10+" : fmtNumber(z.rank, 1)}</span>
                        )}
                      </td>
                      <td className={`py-1 pr-2 ${tone}`}>
                        {t(v.text)}
                        {(z.verdict === "raise" || z.verdict === "untapped") && (
                          <> · <a className="text-brand-700 hover:underline" href={`/app/studio?where=${encodeURIComponent(z.adQuery ?? z.label)}`}>{t("Advertise here")}</a></>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="space-y-1 text-xs text-gray-500">
        {kind === "zones" && !data.gads && <p>{t("Connect Google Ads to see where your ads reach people, by city.")}</p>}
        {kind === "zones" && !data.callrail && <p>{t("Connect CallRail to see which cities calls come from.")}</p>}
        {kind === "zones" && !data.rank?.configured && <p>{t("Set up Google positions by ZIP around your business to see where you are at the top.")}</p>}
        {kind === "zones" && <p>{t("Calls are placed by where the caller's phone number is registered, so a few may show a far-away city.")}</p>}
        {kind === "activity" && ga4Off && !offerMapSet && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900" data-testid="map-enable-location">
            {t("Location is switched on in GA4. The map fills in after the next load, or reload past days on the connector page.")}{" "}
            {setupHref && <a className="font-medium underline" href={setupHref}>{t("Open GA4 setup")}</a>}
          </p>
        )}
        {kind === "activity" && !data.ga4 && <p>{t("Connect Google Analytics (GA4) to see visits, leads and purchases by city.")}</p>}
        {kind === "activity" && data.meta && !data.meta.hasData && <p>{t("Facebook / Instagram ads appear by country when the \"Country\" breakdown is switched on in the Meta Ads connector.")}</p>}
        {src === "gsc" && <p>{t("Search Console reports only the country, not the city. Position is the average place in Google results, weighted by impressions.")}</p>}
        {src === "ga4" && data.ga4?.hasData ? (
          <p>{t("GA4 places people by their internet connection (city level, not street). Circles with a dashed edge are placed at the centre of the state or country because the city is unknown.")}</p>
        ) : null}
        {data.truncated && <p>{t("Very many places: the smallest ones are not shown. Choose a shorter period.")}</p>}
      </div>
    </div>
  );
}
