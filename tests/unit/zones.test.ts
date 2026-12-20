import { describe, expect, it, vi } from "vitest";
import { zoneTable, type ReachMapData } from "@/lib/reachMap";
import { buildGeoGaql, buildGeoNamesGaql, GoogleAdsConnector, splitCanonical, sumGeo } from "@/server/connectors/googleAds";
import { countCallsByPlace } from "@/server/connectors/callrail";
import { sanitizeBlocks, ZONES_MAP_BLOCK } from "@/lib/boards";

const place = (city: string, extra: Partial<ReachMapData["places"][number]> = {}) => ({ country: "United States", region: "California", city, lat: 34, lng: -118, precision: "city" as const, ...extra });

describe("zones map (local business)", () => {
  it("one row per city: ads, leads, calls and place in Google, with what to do", () => {
    const data: Pick<ReachMapData, "places" | "rows"> = {
      places: [place("Glendale"), place("Glendale 91201", { adQuery: "91201" }), place("Burbank"), place("Pasadena"), place("Altadena"), place("California", { precision: "region", city: "" })],
      rows: [
        { p: 0, src: "gads", campaign: "Body shop", m: { gadsSpend: 120, gadsClicks: 40 } },
        { p: 0, src: "calls", campaign: "Google Ads", m: { calls: 5, missedCalls: 1 } },
        { p: 1, src: "rank", campaign: "auto body shop", m: { rankW: 15, rankN: 1 } },
        { p: 2, src: "gads", campaign: "Body shop", m: { gadsSpend: 80, gadsClicks: 20 } },
        { p: 3, src: "ga4", campaign: "", m: { actions: 3, visits: 50 } },
        { p: 3, src: "rank", campaign: "auto body shop", m: { rankW: 2, rankN: 1 } },
        { p: 4, src: "rank", campaign: "auto body shop", m: { rankW: 11, rankN: 1 } },
        { p: 5, src: "ga4", campaign: "", m: { actions: 9 } }, // a whole state is not a zone
      ],
    };
    const z = zoneTable(data);
    expect(z.map((x) => [x.label, x.verdict])).toEqual([
      ["Glendale, California", "raise"], // calls come, but place 15 in Google
      ["Pasadena, California", "strong"],
      ["Burbank, California", "ads_no_leads"],
      ["Altadena, California", "untapped"],
    ]);
    expect(z[0]).toMatchObject({ spend: 120, adClicks: 40, calls: 5, rank: 15, adQuery: "91201" });
  });

  it("the zones widget survives cleaning", () => {
    expect(sanitizeBlocks([{ ...ZONES_MAP_BLOCK, id: "blkzones1" }])).toHaveLength(1);
  });

  it("Google Ads by city: query, names and sums", () => {
    expect(buildGeoGaql("2026-11-01", "2026-11-02")).toContain("FROM user_location_view");
    expect(() => buildGeoGaql("x", "2026-11-02")).toThrow();
    expect(buildGeoNamesGaql(["geoTargetConstants/1014221", "bad'); DROP"])).toBe(
      "SELECT geo_target_constant.resource_name, geo_target_constant.canonical_name FROM geo_target_constant WHERE geo_target_constant.resource_name IN ('geoTargetConstants/1014221')",
    );
    expect(splitCanonical("Glendale,California,United States")).toEqual({ city: "Glendale", region: "California", country: "United States" });
    const s = sumGeo(
      [
        { segments: { date: "2026-11-01", geoTargetCity: "geoTargetConstants/1" }, campaign: { name: "A" }, metrics: { clicks: "3", costMicros: "2500000", conversions: 1 } },
        { segments: { date: "2026-11-01", geoTargetCity: "geoTargetConstants/1" }, campaign: { name: "A" }, metrics: { clicks: "1", costMicros: "500000" } },
        { segments: { date: "2026-10-31", geoTargetCity: "geoTargetConstants/1" }, campaign: { name: "A" }, metrics: { clicks: "9" } },
      ],
      "2026-11-01",
      "2026-11-02",
    );
    expect([...s.values()]).toEqual([{ date: "2026-11-01", geo: "geoTargetConstants/1", campaign: "A", clicks: 4, spend: 3, conversions: 1 }]);
  });

  it("connector: city rows go to their own set and never into the dashboard totals", async () => {
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const customer = { id: "1234567890", descriptiveName: "Shop", currencyCode: "USD", timeZone: "America/Los_Angeles" };
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ access_token: "at", expires_in: 3600 }))
      .mockResolvedValueOnce(json([{ results: [{ segments: { date: "2026-11-01" }, customer, campaign: { id: "5", name: "Search", advertisingChannelType: "SEARCH" }, metrics: { costMicros: "3000000" } }] }]))
      .mockResolvedValueOnce(json([{ results: [{ segments: { date: "2026-11-01", geoTargetCity: "geoTargetConstants/1014221" }, campaign: { name: "Search" }, metrics: { clicks: "2", costMicros: "3000000" } }] }]))
      .mockResolvedValueOnce(json([{ results: [{ geoTargetConstant: { resourceName: "geoTargetConstants/1014221", canonicalName: "Glendale,California,United States" } }] }]));
    const out = await new GoogleAdsConnector({ clientId: "id", clientSecret: "s", apiVersion: "v26", fetch: f }).fetchDaily({
      window: { from: "2026-11-01", to: "2026-11-02" }, externalAccountId: "1234567890", companyId: "c", companyTimezone: "America/Los_Angeles", credentials: { refreshToken: "rt" }, now: new Date("2026-11-03T12:00:00Z"),
    });
    const geo = out.records.find((r) => r.rawSource === "google_ads_geo")!;
    expect(geo).toMatchObject({ role: "table", raw: { city: "Glendale", region: "California", country: "United States", clicks: 2, spend: 3 } });
    expect(geo.metrics.spend).toBeNull();
    expect(out.notes).toEqual([]);
  });

  it("CallRail: calls by the caller's city, inbound only, no number kept", () => {
    const rows = countCallsByPlace(
      [
        { start_time: "2026-11-01T09:00:00-08:00", direction: "inbound", answered: false, source: "Google Ads", customer_city: "Glendale", customer_state: "CA", customer_country: "US" },
        { start_time: "2026-11-01T10:00:00-08:00", direction: "inbound", answered: true, source: "Google Ads", customer_city: "glendale", customer_state: "CA" },
        { start_time: "2026-11-01T11:00:00-08:00", direction: "outbound", source: "Google Ads", customer_city: "Burbank", customer_state: "CA" },
        { start_time: "2026-11-01T12:00:00-08:00", direction: "inbound", source: "Website" },
      ],
      "2026-11-01",
      "2026-11-02",
    );
    expect(rows).toEqual([{ date: "2026-11-01", country: "United States", region: "CA", city: "Glendale", source: "Google Ads", calls: 2, missed: 1 }]);
  });
});
