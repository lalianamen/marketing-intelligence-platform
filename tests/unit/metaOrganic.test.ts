import { describe, expect, it, vi } from "vitest";
import { buildCatalog } from "@/lib/metricCatalog";
import { reconnectHref } from "@/lib/reconnect";
import { FacebookPageConnector, InstagramConnector } from "@/server/connectors/metaOrganic";
import { metaTokenFor, packMetaTokens } from "@/server/oauth/metaGrant";

const APP = { appId: "1", appSecret: "s", apiVersion: "v27.0" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refuse = () => json({ error: { code: 100, message: "(#100) The value must be a valid insights metric" } }, 400);
const ctx = (id: string, from = "2026-12-01", to = "2026-12-02") => ({
  window: { from, to }, externalAccountId: id, companyId: "c", companyTimezone: "America/New_York",
  credentials: { refreshToken: "page-token" }, now: new Date("2026-12-03T18:00:00Z"),
});
/** Fake Graph API: one handler for the account, one for insights. */
const api = (info: unknown, insights: (u: URL) => Response) =>
  vi.fn(async (url: string | URL | Request) => {
    const u = new URL(String(url));
    return u.pathname.endsWith("/insights") ? insights(u) : json(info);
  });

describe("Facebook Page", () => {
  const values = (a: unknown, b: unknown) => [{ value: a, end_time: "2026-12-02T08:00:00+0000" }, { value: b, end_time: "2026-12-03T08:00:00+0000" }];

  it("a value belongs to the Pacific day that its end_time closes", async () => {
    const f = api({ name: "Cool Air" }, () => json({ data: [
      { name: "page_media_view", period: "day", values: values(100, 50) },
      { name: "page_total_actions", period: "day", values: values({ call: 2, website: 1 }, 0) },
      { name: "page_daily_follows_unique", period: "day", values: values(4, 0) },
    ] }));
    const out = await new FacebookPageConnector({ ...APP, fetch: f }).fetchDaily(ctx("11"));
    expect(out.records.map((r) => [r.date, r.metrics.impressions, r.metrics.clicks, r.raw.new_followers])).toEqual([["2026-12-01", 100, 3, 4], ["2026-12-02", 50, 0, 0]]);
    expect(out.records[0]!.raw.followers).toBeNull();
    const u = new URL(String(f.mock.calls[1]![0]));
    expect([u.searchParams.get("since"), u.searchParams.get("until")]).toEqual([String(Date.parse("2026-12-01T08:00:00Z") / 1000), String(Date.parse("2026-12-03T08:00:00Z") / 1000)]);
  });

  it("one retired metric does not lose the others; if all are refused the load fails", async () => {
    const some = api({ name: "P" }, (u) => (u.searchParams.get("metric")!.includes("page_video_views") ? refuse() : json({ data: [{ name: u.searchParams.get("metric"), period: "day", values: values(1, 1) }] })));
    const out = await new FacebookPageConnector({ ...APP, fetch: some }).fetchDaily(ctx("11"));
    expect(out.records).toHaveLength(2);
    expect(out.records[0]!.raw).toMatchObject({ views: 1, video_views: null });
    expect(out.notes).toEqual(["Meta no longer gives these numbers: page_video_views."]);
    await expect(new FacebookPageConnector({ ...APP, fetch: api({ name: "P" }, refuse) }).fetchDaily(ctx("11"))).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("asks for at most 90 days at a time", async () => {
    const f = api({ name: "P" }, () => json({ data: [] }));
    await new FacebookPageConnector({ ...APP, fetch: f }).fetchDaily(ctx("11", "2026-08-01", "2026-12-01"));
    const windows = f.mock.calls.map((c) => new URL(String(c[0]))).filter((u) => u.pathname.endsWith("/insights"));
    expect(windows).toHaveLength(2);
    for (const u of windows) expect((Number(u.searchParams.get("until")) - Number(u.searchParams.get("since"))) / 86400).toBeLessThanOrEqual(90);
  });
});

describe("Instagram", () => {
  const insights = (u: URL) => {
    if (u.searchParams.get("metric") === "follows_and_unfollows") {
      return json({ data: [{ name: "follows_and_unfollows", total_value: { breakdowns: [{ results: [{ dimension_values: ["FOLLOWER"], value: 5 }, { dimension_values: ["NON_FOLLOWER"], value: 2 }] }] } }] });
    }
    return json({ data: [{ name: "views", total_value: { value: 70 } }, { name: "reach", total_value: { value: 40 } }, { name: "profile_links_taps", total_value: { value: 3 } }] });
  };

  it("one total per day; follower count only on the newest day", async () => {
    const f = api({ username: "coolair", followers_count: 500 }, insights);
    const out = await new InstagramConnector({ ...APP, fetch: f }).fetchDaily(ctx("22"));
    expect(out.records.map((r) => [r.date, r.metrics.impressions, r.metrics.clicks, r.raw.viewers, r.raw.new_followers, r.raw.lost_followers, r.raw.followers])).toEqual([
      ["2026-12-01", 70, 3, 40, 5, 2, null],
      ["2026-12-02", 70, 3, 40, 5, 2, 500],
    ]);
    expect(out.records[0]!.account_name).toBe("@coolair");
    expect(out.apiCalls).toBe(5);
    const old = await new InstagramConnector({ ...APP, fetch: f }).fetchDaily(ctx("22", "2026-10-01", "2026-10-02"));
    expect(old.records.every((r) => r.raw.followers === null)).toBe(true);
  });

  it("under 100 followers: new followers are not asked and stay empty, not zero", async () => {
    const f = api({ username: "new", followers_count: 12 }, insights);
    const out = await new InstagramConnector({ ...APP, fetch: f }).fetchDaily(ctx("22"));
    expect(out.records[0]!.raw.new_followers).toBeNull();
    expect(f.mock.calls.some((c) => String(c[0]).includes("follows_and_unfollows"))).toBe(false);
  });

  it("a removed sign-in asks to reconnect", async () => {
    const f = vi.fn(async () => json({ error: { code: 190 } }, 400));
    await expect(new InstagramConnector({ ...APP, fetch: f }).fetchDaily(ctx("22"))).rejects.toMatchObject({ code: "auth_expired" });
  });
});

describe("Meta accounts on the platform", () => {
  it("each account keeps its own token", () => {
    const packed = packMetaTokens([{ id: "act_1" }, { id: "11" }], { act_1: "user", "11": "page" });
    expect([metaTokenFor(packed, "act_1"), metaTokenFor(packed, "11")]).toEqual(["user", "page"]);
    expect(() => metaTokenFor(packed, "99")).toThrow();
  });

  it("numbers are offered on the dashboard and do not count as ad spend or leads", () => {
    const cat = buildCatalog(["facebook_page", "instagram"]);
    expect(cat.map((m) => m.id)).toEqual(expect.arrayContaining(["fb.views", "fb.interactions", "fb.new_followers", "ig.views", "ig.interactions", "ig.new_followers"]));
    expect(cat.some((m) => m.id.startsWith("x."))).toBe(false);
    expect(reconnectHref("instagram", "c1")).toBe("/api/oauth/meta/start?company=c1");
  });
});
