import { describe, expect, it, vi } from "vitest";
import { YelpConnector, yelpChunks, yelpError, yelpIdFromInput, yelpRecords } from "@/server/connectors/yelp";
import { ConnectorError } from "@/server/connectors/types";
import { normalizeProviderRecords } from "@/server/ingestion/normalize";
import { columnCatalog } from "@/lib/columnCatalog";
import { rawColumnsFor } from "@/lib/rawTable";
import { YELP_REPORT_METRICS } from "@/lib/yelpCatalog";
import { buildCatalog } from "@/lib/metricCatalog";
import { loadState } from "@/components/LoadStatus";

const BIZ = "pd4KsaDOBCCMBGEaJJwAbc";

// Shape of Yelp's documented example answer (GET /v3/reporting/businesses/daily/{id}).
const report = {
  errors: { inactive_ids: [], invalid_ids: [], unauthorized_ids: [] },
  data: [
    {
      business_id: BIZ,
      store_code: "ABC123",
      metrics: [
        {
          date: "2026-12-17",
          num_total_page_views: 40,
          num_calls: 3,
          num_messages_to_business: 2,
          total_leads: 6,
          url_clicks: 4,
          rating: 4.5,
          reviews: 87,
          num_mobile_search_appearances: 370,
          programs: [
            { program_type: "cpc", program_id: "P1", campaign_id: "C1", campaign_name: "Summer AC", ad_cost: { currency: "USD", cost: 571 }, billed_impressions: 258, billed_clicks: 3, ad_driven_calls: 1 },
            { program_type: "cpc", program_id: "P2", campaign_id: "C2", campaign_name: "Heating", ad_cost: { currency: "USD", cost: 1000 }, billed_impressions: 100, billed_clicks: 2, ad_driven_calls: 0 },
          ],
        },
        { date: "2026-12-18", num_total_page_views: 12, total_leads: 1, rating: 4.5, reviews: 88, programs: [] },
      ],
    },
  ],
  report_id: "f046a18a",
};

const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function ctx(over: Partial<Parameters<YelpConnector["fetchDaily"]>[0]> = {}) {
  let mem: Record<string, unknown> = {};
  return {
    window: { from: "2026-12-17", to: "2026-12-18" },
    externalAccountId: BIZ,
    companyId: "c",
    companyTimezone: "America/Los_Angeles",
    credentials: { refreshToken: "not-a-real-yelp-key" },
    now: new Date("2026-12-20T22:00:00Z"),
    state: { get: async () => mem, set: async (v: Record<string, unknown>) => void (mem = v) },
    mem: () => mem,
    ...over,
  };
}

describe("Yelp connector", () => {
  it("asks for a report, waits while Yelp prepares it, then writes page and campaign rows", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(res(202, { id: "rep-1" })) // POST
      .mockResolvedValueOnce(res(202, { error: { code: "JOB_NOT_COMPLETE", description: "Job Not Complete" } })) // GET, still working
      .mockResolvedValueOnce(res(200, report)); // GET, ready
    const c = new YelpConnector({ fetch: f });
    const x = ctx();

    const first = await c.fetchDaily(x).catch((e) => e);
    expect(first).toBeInstanceOf(ConnectorError);
    expect(first).toMatchObject({ code: "report_pending", retryable: true, retryAfterSeconds: 300 });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://api.yelp.com/v3/reporting/businesses/daily");
    expect((init as RequestInit).method).toBe("POST");
    expect(((init as RequestInit).headers as Record<string, string>).authorization).toBe("Bearer not-a-real-yelp-key");
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body).toMatchObject({ start: "2026-12-17", end: "2026-12-18", ids: [BIZ] });
    expect(body.metrics).toEqual(YELP_REPORT_METRICS);
    expect(body.metrics).toHaveLength(59);
    expect(Object.values(x.mem().yelp_reports as object)).toEqual([{ id: "rep-1", at: "2026-12-20T22:00:00.000Z" }]);

    // Second look: still preparing → no new report is asked for.
    await expect(c.fetchDaily(x)).rejects.toMatchObject({ code: "report_pending" });
    expect(f.mock.calls[1]![0]).toBe("https://api.yelp.com/v3/reporting/businesses/daily/rep-1");
    expect(f).toHaveBeenCalledTimes(2);

    const out = await c.fetchDaily(x);
    expect(out.complete).toBe(true);
    expect(x.mem().yelp_reports).toEqual({});
    const n = normalizeProviderRecords(out.records, { syncRunId: "r", origin: "yelp_ads", isSimulated: false, today: "2026-12-20", finalizationDays: 2, now: new Date() });
    const day = n.normalized.filter((r) => r.metric_date === "2026-12-17");
    const sum = (k: "spend" | "clicks" | "impressions" | "leads") => day.reduce((s, r) => s + (r[k] ?? 0), 0);
    expect(sum("spend")).toBeCloseTo(15.71); // cents → dollars
    expect(sum("clicks")).toBe(5);
    expect(sum("impressions")).toBe(358);
    expect(sum("leads")).toBe(6); // all Yelp leads once, on the page row
    const rows = n.raw.map((r) => JSON.parse(r.payload_json));
    const page = rows.find((r) => r.date === "2026-12-17" && r.campaign_id === "yelp_page");
    expect(page).toMatchObject({ campaign_name: "Yelp page", num_total_page_views: 40, num_calls: 3, rating: 4.5, reviews: 87, ad_cost: 15.71, billed_clicks: 5, ad_driven_calls: 1, currency: "USD" });
    expect(rows.find((r) => r.campaign_id === "C1")).toMatchObject({ campaign_name: "Summer AC", ad_cost: 5.71, billed_impressions: 258, program_type: "cpc" });
    expect(rows.filter((r) => r.date === "2026-12-18")).toHaveLength(1); // no ads that day

    const cols = rawColumnsFor("yelp_ads", n.raw.map((r) => r.payload_json), []).map((c) => c.label);
    expect(cols).toContain("num_total_page_views");
    expect(cols).toContain("ad_cost");
    expect(cols).toContain("rating");
  });

  it("long windows are split into reports of at most 89 days, never older than 730 days", () => {
    expect(yelpChunks({ from: "2026-01-01", to: "2026-06-30" }, "2026-12-20")).toEqual([
      { from: "2026-01-01", to: "2026-03-30" },
      { from: "2026-03-31", to: "2026-06-27" },
      { from: "2026-06-28", to: "2026-06-30" },
    ]);
    expect(yelpChunks({ from: "2024-01-01", to: "2024-12-31" }, "2026-12-20")[0]!.from).toBe("2024-12-21");
  });

  it("a failed report is asked for again", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(res(202, { error: { code: "JOB_FAILED" } }))
      .mockResolvedValueOnce(res(202, { id: "rep-2" }));
    const x = ctx();
    await x.state.set({ yelp_reports: { [`${BIZ}|2026-12-17|2026-12-18`]: { id: "rep-1", at: "2026-12-20T21:50:00Z" } } });
    await expect(new YelpConnector({ fetch: f }).fetchDaily(x)).rejects.toMatchObject({ code: "report_pending" });
    expect((x.mem().yelp_reports as Record<string, { id: string }>)[`${BIZ}|2026-12-17|2026-12-18`]!.id).toBe("rep-2");
  });

  it("Yelp's errors become plain, actionable messages", () => {
    expect(yelpError(401, JSON.stringify({ error: { code: "TOKEN_INVALID" } })).code).toBe("auth_expired");
    expect(yelpError(403, JSON.stringify({ error: { code: "PARTNER_ENDPOINT_DISABLED" } }))).toMatchObject({ code: "permission_denied" });
    expect(yelpError(403, JSON.stringify({ error: { code: "PARTNER_ENDPOINT_DISABLED" } })).message).toContain("Client ID");
    expect(yelpError(429, "{}").code).toBe("rate_limited");
    expect(yelpError(500, "{}").retryable).toBe(true);
  });

  it("an ID Yelp does not authorize stops the load with a clear reason", async () => {
    const f = vi.fn().mockResolvedValueOnce(res(200, { ...report, errors: { inactive_ids: [], invalid_ids: [], unauthorized_ids: [BIZ] } }));
    const x = ctx();
    await x.state.set({ yelp_reports: { [`${BIZ}|2026-12-17|2026-12-18`]: { id: "rep-1", at: "2026-12-20T21:50:00Z" } } });
    await expect(new YelpConnector({ fetch: f }).fetchDaily(x)).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("reads the business from a Yelp link, an alias or an ID", () => {
    expect(yelpIdFromInput("https://www.yelp.com/biz/cool-air-hvac-los-angeles?osq=hvac")).toBe("cool-air-hvac-los-angeles");
    expect(yelpIdFromInput("yelp.com/biz/cool-air-hvac-los-angeles")).toBe("cool-air-hvac-los-angeles");
    expect(yelpIdFromInput(BIZ)).toBe(BIZ);
    expect(yelpIdFromInput(`https://biz.yelp.com/home/${BIZ}/`)).toBe(BIZ);
    expect(yelpIdFromInput("https://example.com/biz/x")).toBeNull();
    expect(yelpIdFromInput("")).toBeNull();
  });

  it("is a one-table connector and feeds ad spend and leads into the results totals", () => {
    expect(columnCatalog("yelp_ads")!.fields([]).metrics).toEqual(expect.arrayContaining(YELP_REPORT_METRICS));
    const cat = buildCatalog(["yelp_ads"]);
    expect(cat.find((m) => m.id === "x.ad_spend")!.sumOf).toEqual(["yelp.spend"]);
    expect(cat.find((m) => m.id === "x.leads")!.sumOf).toEqual(["yelp.leads"]);
    expect(cat.map((m) => m.id)).toEqual(expect.arrayContaining(["yelp.spend", "yelp.clicks", "yelp.leads", "yelp.cpc", "x.cost_per_lead"]));
  });

  it("records keep the business ID as the account", () => {
    const r = yelpRecords(report, { businessId: BIZ, businessName: null, timezone: "America/Los_Angeles" });
    expect(new Set(r.map((x) => x.account_id))).toEqual(new Set([BIZ]));
    expect(r.filter((x) => x.campaign_id === "yelp_page")).toHaveLength(2);
  });

  it("users see 'waiting for the report', not an error", () => {
    const s = loadState({ status: "queued", attempts: 0, error_code: "report_pending", run_after: "2026-12-20T22:05:00Z" }, 1, "America/Los_Angeles");
    expect(s).toMatchObject({ tone: "blue", text: "Waiting for the report" });
  });
});
