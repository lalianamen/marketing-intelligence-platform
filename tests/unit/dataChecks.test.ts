import { describe, expect, it, vi } from "vitest";
import {
  compareTotals,
  expectedUpTo,
  mismatchMessage,
  missingDaysMessage,
  SOURCE_TOLERANCE,
  staleMessage,
  toRanges,
  uncoveredDays,
  WRITE_TOLERANCE,
} from "@/lib/dataChecks";
import { reconnectHref } from "@/lib/reconnect";
import { sendEmail } from "@/server/email/resend";
import { expectedByDay, problemEmail, transactionsByDay } from "@/server/checks/checks";
import { Ga4Connector } from "@/server/connectors/ga4";
import { SearchConsoleConnector } from "@/server/connectors/searchConsole";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("normal provider delay (no false alarms)", () => {
  it("each provider is expected only up to yesterday minus its usual delay", () => {
    const today = "2026-12-06";
    expect(expectedUpTo(today, "bing_webmaster")).toBe("2026-12-03");
    expect(expectedUpTo(today, "google_search_console")).toBe("2026-12-02");
    expect(expectedUpTo(today, "ga4")).toBe("2026-12-03");
    expect(expectedUpTo(today, "stripe")).toBe("2026-12-04");
    expect(expectedUpTo(today, "microsoft_clarity")).toBe("2026-12-04");
  });

  it("only days no successful load covered are missing", () => {
    const w = [{ from: "2026-11-01", to: "2026-11-03" }, { from: "2026-11-06", to: "2026-11-09" }];
    expect(uncoveredDays(w, "2026-11-01", "2026-11-07")).toEqual(["2026-11-04", "2026-11-05"]);
    expect(uncoveredDays(w, "2026-11-08", "2026-11-07")).toEqual([]);
    expect(toRanges(["2026-11-05", "2026-11-04", "2026-11-09"])).toEqual([{ from: "2026-11-04", to: "2026-11-05" }, { from: "2026-11-09", to: "2026-11-09" }]);
    expect(toRanges(Array.from({ length: 40 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`).filter((d) => d <= "2026-10-31"), 31).length).toBe(1);
  });
});

describe("comparing with the source", () => {
  it("GA4 sessions are an estimate (HLL++): up to 2% difference is fine; key events and revenue must match within 1%", () => {
    expect(compareTotals({ sessions: 1000 }, { sessions: 1015 }, SOURCE_TOLERANCE)).toEqual([]);
    expect(compareTotals({ sessions: 3, conversions: 1 }, { sessions: 5, conversions: 2 }, SOURCE_TOLERANCE)).toEqual([]); // small numbers
    const mm = compareTotals({ sessions: 1000, conversions: 100, attributed_revenue: 500 }, { sessions: 1030, conversions: 100, attributed_revenue: 520 }, SOURCE_TOLERANCE);
    expect(mm.map((m) => [m.metric, m.pct])).toEqual([["attributed_revenue", 4], ["sessions", 3]]);
  });

  it("what was fetched and what was written must be equal", () => {
    expect(compareTotals({ clicks: 100 }, { clicks: 100 }, WRITE_TOLERANCE)).toEqual([]);
    expect(compareTotals({ clicks: 99 }, { clicks: 100 }, WRITE_TOLERANCE)).toHaveLength(1);
    expect(compareTotals({ billed_revenue: 0 }, { billed_revenue: 10 }, WRITE_TOLERANCE)[0]!.pct).toBe(100);
  });

  it("messages are plain English", () => {
    expect(mismatchMessage("GA4", [{ metric: "sessions", stored: 97, source: 100, pct: 3 }], { from: "2026-11-01", to: "2026-11-09" })).toBe("Numbers don't match GA4 by 3% (sessions, Nov 1 – Nov 9)");
    expect(missingDaysMessage(["2026-11-04"], true)).toBe("1 day missing (Nov 4)");
    expect(missingDaysMessage(["2026-11-04", "2026-11-06"], false)).toBe("2 days missing (Nov 4 and 1 more) — this source cannot send past days");
    expect(staleMessage("2026-11-05", "2026-11-07")).toBe("Data stops at Nov 5; expected up to Nov 7");
  });

  it("expected day totals and Stripe transaction counts come from what the load fetched", () => {
    const base = { row_key: "", origin: "ga4" as const, source: "ga4", account_id: "1", account_name: null, campaign_name: null, currency: null, source_timezone: "UTC", impressions: null, clicks: null, spend: null, conversions: null, conversion_type: null, leads: null, attributed_revenue: null, billed_revenue: null, data_status: "final" as const, is_simulated: false, sync_run_id: "r", updated_at: "" };
    const m = expectedByDay([{ ...base, metric_date: "2026-11-01", campaign_id: "a", sessions: 2 }, { ...base, metric_date: "2026-11-01", campaign_id: "b", sessions: 3 }]);
    expect(m.get("2026-11-01")).toEqual({ sessions: 5 });
    const rec = (date: string, n: number, role: "table" | "dashboard") => ({ date, account_id: "a", account_name: null, campaign_id: "c", campaign_name: null, currency: "USD", timezone: "UTC", metrics: {} as never, raw: { transactions: n }, role });
    expect([...transactionsByDay([rec("2026-11-01", 2, "table"), rec("2026-11-01", 1, "table"), rec("2026-11-01", 9, "dashboard")])]).toEqual([["2026-11-01", 3]]);
  });
});

describe("separate totals requests to the source", () => {
  it("GA4: totals at the dashboard grain (day × campaign), added up per day — not GA4's day-only total", async () => {
    // GA4 counts a session in every campaign row where its events appear, so campaign rows add up
    // to more than the day total (LICENA, Dec 9–11: 226 vs 217). The check must use the same grain.
    const row = (d: string, c: string, s: string, k: string, r: string) => ({ dimensionValues: [{ value: d }, { value: c }], metricValues: [{ value: s }, { value: k }, { value: r }] });
    const f = vi.fn()
      .mockResolvedValueOnce(json(200, { access_token: "ya29" }))
      .mockResolvedValueOnce(json(200, { rowCount: 3, rows: [row("20261101", "(organic)", "70", "3", "50"), row("20261101", "(direct)", "50", "1", "49.5"), row("20261102", "(direct)", "10", "0", "0")] }));
    const c = new Ga4Connector({ clientId: "id", clientSecret: "s", fetch: f });
    const out = await c.fetchSourceTotals({ window: { from: "2026-11-01", to: "2026-11-03" }, externalAccountId: "123", companyId: "c", companyTimezone: "UTC", credentials: { refreshToken: "rt" }, now: new Date(), options: { ga4Reports: ["city", "deviceCategory"] } });
    const body = JSON.parse((f.mock.calls[1]![1] as RequestInit).body as string);
    expect(body.dimensions).toEqual([{ name: "date" }, { name: "sessionCampaignName" }]);
    expect(body.metrics).toEqual([{ name: "sessions" }, { name: "keyEvents" }, { name: "totalRevenue" }]);
    expect(out).toMatchObject({
      perDay: true,
      rows: [
        { date: "2026-11-01", sessions: 120, conversions: 4, attributed_revenue: 99.5 },
        { date: "2026-11-02", sessions: 10, conversions: 0, attributed_revenue: 0 },
      ],
    });
  });

  it("GA4: with the Campaign ID column the totals request includes it too", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(200, { access_token: "ya29" })).mockResolvedValueOnce(json(200, { rowCount: 0, rows: [] }));
    const c = new Ga4Connector({ clientId: "id", clientSecret: "s", fetch: f });
    await c.fetchSourceTotals({ window: { from: "2026-11-01", to: "2026-11-01" }, externalAccountId: "123", companyId: "c", companyTimezone: "UTC", credentials: { refreshToken: "rt" }, now: new Date(), options: { ga4Reports: ["sessionCampaignId", "city"] } });
    expect(JSON.parse((f.mock.calls[1]![1] as RequestInit).body as string).dimensions).toEqual([{ name: "date" }, { name: "sessionCampaignName" }, { name: "sessionCampaignId" }]);
  });

  it("Search Console: one total for the window without dimensions, same data state as the load", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(200, { access_token: "ya29" })).mockResolvedValueOnce(json(200, { rows: [{ clicks: 300, impressions: 9000 }] }));
    const c = new SearchConsoleConnector({ clientId: "id", clientSecret: "s", fetch: f });
    const out = await c.fetchSourceTotals({ window: { from: "2026-11-01", to: "2026-11-03" }, externalAccountId: "sc-domain:licena.us", companyId: "c", companyTimezone: "UTC", credentials: { refreshToken: "rt" }, now: new Date() });
    expect(JSON.parse((f.mock.calls[1]![1] as RequestInit).body as string)).toMatchObject({ dimensions: [], type: "web", dataState: "all", startDate: "2026-11-01", endDate: "2026-11-03" });
    expect(out).toEqual({ perDay: false, apiCalls: 2, rows: [{ date: null, clicks: 300, impressions: 9000 }] });
  });
});

describe("problem e-mails (Resend)", () => {
  it("are not sent without RESEND_API_KEY / EMAIL_FROM", async () => {
    const f = vi.fn();
    expect(await sendEmail({ resendApiKey: undefined, from: undefined }, { to: ["a@example.test"], subject: "s", text: "t", html: "h" }, f)).toEqual({ sent: false, error: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });

  it("are posted to Resend with the key in the header only", async () => {
    const f = vi.fn().mockResolvedValue(json(200, { id: "x" }));
    expect(await sendEmail({ resendApiKey: "re_test", from: "A <a@example.test>" }, { to: ["o@example.test"], subject: "s", text: "t", html: "h" }, f)).toEqual({ sent: true });
    expect(f.mock.calls[0]![0]).toBe("https://api.resend.com/emails");
    const init = f.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer re_test");
    expect(JSON.parse(init.body as string)).toEqual({ from: "A <a@example.test>", to: ["o@example.test"], subject: "s", text: "t", html: "h" });
  });

  it("say what is wrong and what to do; HTML is escaped", () => {
    const m = problemEmail("https://app.example/", { connection_id: "c1", problem_message: "Sign-in expired <x>", problem_code: "auth_expired", provider_id: "ga4", account: "Licena", company: "Acme" });
    expect(m.subject).toBe("Acme: Google Analytics 4 needs attention");
    expect(m.text).toContain("press Reconnect");
    expect(m.text).toContain("https://app.example/app/connections/c1");
    expect(m.html).toContain("Sign-in expired &lt;x&gt;");
  });
});

describe("Reconnect goes straight to the provider's sign-in", () => {
  it("Google connectors open Google's sign-in for this company", () => {
    expect(reconnectHref("ga4", "co-1")).toBe("/api/oauth/google/start?provider=ga4&company=co-1");
    expect(reconnectHref("google_search_console", "co-1")).toBe("/api/oauth/google/start?provider=google_search_console&company=co-1");
    expect(reconnectHref("bing_webmaster", "co-1", { bingOAuth: true })).toBe("/api/oauth/bing/start?company=co-1");
    expect(reconnectHref("stripe", "co-1")).toBe("/app/connections/stripe");
  });
});
