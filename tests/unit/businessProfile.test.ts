import { describe, expect, it, vi } from "vitest";
import { BusinessProfileConnector, dailyValues, listBusinessLocations, parseGbpLocation, reviewsPerDay } from "@/server/connectors/businessProfile";
import { buildCatalog } from "@/lib/metricCatalog";
import { columnCatalog } from "@/lib/columnCatalog";
import { reconnectHref } from "@/lib/reconnect";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const token = () => json(200, { access_token: "at", expires_in: 3600 });
const ctx = {
  window: { from: "2026-12-01", to: "2026-12-02" },
  externalAccountId: "accounts/111/locations/222",
  companyId: "c",
  companyTimezone: "America/Los_Angeles",
  credentials: { refreshToken: "rt" },
  now: new Date("2026-12-03T12:00:00Z"),
};
const series = (metric: string, values: [number, string | undefined][]) => ({
  dailyMetric: metric,
  timeSeries: { datedValues: values.map(([day, value]) => ({ date: { year: 2026, month: 12, day }, ...(value === undefined ? {} : { value }) })) },
});
const perf = {
  multiDailyMetricTimeSeries: [
    {
      dailyMetricTimeSeries: [
        series("BUSINESS_IMPRESSIONS_MOBILE_MAPS", [[1, "40"], [2, "30"]]),
        series("BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", [[1, "10"], [2, undefined]]),
        series("CALL_CLICKS", [[1, "3"], [2, "1"]]),
        series("WEBSITE_CLICKS", [[1, "5"]]),
        series("BUSINESS_DIRECTION_REQUESTS", [[2, "2"]]),
        series("MESSAGING_CLICKS", [[1, "1"]]),
      ],
    },
  ],
};

describe("Google Business Profile", () => {
  it("reads only well-formed location ids", () => {
    expect(parseGbpLocation("accounts/111/locations/222")).toEqual({ account: "111", location: "222" });
    expect(parseGbpLocation("locations/222")).toBeNull();
    expect(parseGbpLocation("accounts/1/locations/2/../x")).toBeNull();
  });

  it("turns Google's series into day rows (a missing value is zero)", () => {
    const d = dailyValues(perf);
    expect(d.get("2026-12-01")).toMatchObject({ views_maps_phone: 40, views_search_computer: 10, calls: 3, website_clicks: 5, message_clicks: 1 });
    expect(d.get("2026-12-02")).toMatchObject({ views_maps_phone: 30, views_search_computer: 0, calls: 1, direction_requests: 2 });
  });

  it("counts new reviews by the local day they were written", () => {
    const r = reviewsPerDay(
      [
        { starRating: "FIVE", createTime: "2026-12-01T20:00:00Z" },
        { starRating: "THREE", createTime: "2026-12-02T07:30:00Z" }, // Dec 1, 11:30 PM in Los Angeles
        { starRating: "FOUR", createTime: "2026-12-02T18:00:00Z" },
        { starRating: "ONE", createTime: "2026-11-30T18:00:00Z" }, // before the window
      ],
      "America/Los_Angeles",
      "2026-12-01",
      "2026-12-02",
    );
    expect(r.get("2026-12-01")).toEqual({ count: 2, stars: 8 });
    expect(r.get("2026-12-02")).toEqual({ count: 1, stars: 4 });
    expect(r.has("2026-11-30")).toBe(false);
  });

  it("loads numbers and review stars; never asks for review texts in its output", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(json(200, perf))
      .mockResolvedValueOnce(
        json(200, {
          averageRating: 4.6,
          totalReviewCount: 87,
          reviews: [
            { starRating: "FIVE", createTime: "2026-12-02T18:00:00Z", comment: "Great job", reviewer: { displayName: "Jane D." } },
            { starRating: "FOUR", createTime: "2026-11-20T18:00:00Z", comment: "ok" },
          ],
          nextPageToken: "more",
        }),
      );
    const c = new BusinessProfileConnector({ clientId: "id", clientSecret: "s", fetch: f });
    const out = await c.fetchDaily(ctx);
    expect(f).toHaveBeenCalledTimes(3); // the oldest review is before the window: no second page
    const perfUrl = String(f.mock.calls[1]![0]);
    expect(perfUrl).toContain("locations/222:fetchMultiDailyMetricsTimeSeries");
    expect(perfUrl).toContain("dailyMetrics=CALL_CLICKS");
    expect(perfUrl).toContain("dailyRange.startDate.day=1&dailyRange.endDate.year=2026");
    expect(String(f.mock.calls[2]![0])).toContain("/v4/accounts/111/locations/222/reviews");
    const [d1, d2] = out.records;
    expect(d1!.metrics).toMatchObject({ impressions: 50, clicks: 5, leads: 4, spend: null });
    expect(d2!.metrics).toMatchObject({ impressions: 30, clicks: 0, leads: 1 });
    expect(d1!.raw).toMatchObject({ views: 50, calls: 3, new_reviews: 0, rating: null });
    expect(d2!.raw).toMatchObject({ new_reviews: 1, new_review_stars: 5, rating: 4.6, total_reviews: 87, direction_requests: 2 });
    expect(JSON.stringify(out.records)).not.toMatch(/Great job|Jane/);
    expect(out.notes).toEqual([]);
  });

  it("a reviews failure keeps the numbers and leaves a note", async () => {
    const f = vi.fn().mockResolvedValueOnce(token()).mockResolvedValueOnce(json(200, perf)).mockResolvedValueOnce(json(404, { error: { message: "not found" } }));
    const out = await new BusinessProfileConnector({ clientId: "id", clientSecret: "s", fetch: f }).fetchDaily(ctx);
    expect(out.records).toHaveLength(2);
    expect(out.notes[0]).toMatch(/Reviews did not load/);
  });

  it("an app Google has not approved yet gets a plain not_configured error", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(json(403, { error: { status: "PERMISSION_DENIED", message: "Business Profile Performance API has not been used in project 123 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } }));
    await expect(new BusinessProfileConnector({ clientId: "id", clientSecret: "s", fetch: f }).fetchDaily(ctx)).rejects.toMatchObject({ code: "not_configured" });
  });

  it("lists locations of every account as account/location ids", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(200, { accounts: [{ name: "accounts/111", accountName: "Glendale Body Shop" }] }))
      .mockResolvedValueOnce(json(200, { locations: [{ name: "locations/222", title: "Glendale Body Shop", storefrontAddress: { locality: "Glendale" } }] }));
    const list = await listBusinessLocations("at", f);
    expect(list).toEqual([{ id: "accounts/111/locations/222", name: "Glendale Body Shop (Glendale)", group: "Glendale Body Shop" }]);
    expect(String(f.mock.calls[1]![0])).toContain("readMask=name,title,storefrontAddress");
  });

  it("feeds the dashboard and the table", () => {
    const cat = buildCatalog(["google_business_profile"]);
    expect(cat.map((m) => m.id)).toEqual(expect.arrayContaining(["gbp.views", "gbp.website_clicks", "gbp.contacts"]));
    expect(cat.find((m) => m.id === "x.leads")?.sumOf).toContain("gbp.contacts");
    expect(columnCatalog("google_business_profile")!.fields(undefined).metrics).toContain("calls");
    expect(reconnectHref("google_business_profile", "c1")).toBe("/api/oauth/google/start?provider=google_business_profile&company=c1");
  });
});
