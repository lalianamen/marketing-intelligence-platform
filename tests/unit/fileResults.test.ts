import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { addUp, byChannel, compareResults, emptyResult, parseTag, placementKey, returnPerOne, siteHost, tagCaption, tagUrl } from "@/lib/studio/fileResults";
import { ga4TagResults, joinResults, type NumbersById } from "@/server/studio/fileResults";
import { facebookPostNumbers, instagramPostNumbers, metaCampaignNumbers, metaUrlTags } from "@/server/studio/meta";
import { googleCampaignNumbers, youtubeViews } from "@/server/studio/google";
import { tiktokCampaignNumbers } from "@/server/studio/tiktokAds";

const ID = "1a2b3c4d-0000-4000-8000-000000000000";
const APP = { appId: "1", appSecret: "s", apiVersion: "v27.0", redirectUri: "https://x.example/cb" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("tags in links", () => {
  it("adds the tag, keeps the person's own utm tags, never overwrites", () => {
    expect(tagUrl("https://a.example/p?x=1", "facebook_page", ID, { paid: false, src: true })).toBe("https://a.example/p?x=1&utm_source=facebook&utm_medium=social&utm_content=fb-1a2b3c4d&src=fb-1a2b3c4d");
    expect(tagUrl("https://a.example/?utm_source=mine", "tiktok_ads", ID, { paid: true, src: false })).toBe("https://a.example/?utm_source=mine&utm_content=tt-1a2b3c4d");
    expect(tagUrl("https://a.example/?utm_content=mine", "tiktok_ads", ID, { paid: true, src: false })).toBeNull();
  });
  it("lets Meta fill in Facebook or Instagram", () => {
    expect(metaUrlTags("https://a.example/", false, { id: ID, src: true })).toMatch(/utm_content=\{\{site_source_name\}\}-1a2b3c4d&src=\{\{site_source_name\}\}-1a2b3c4d$/);
    expect(metaUrlTags("https://a.example/?utm_source=x", false, { id: ID, src: false })).toBe("utm_content={{site_source_name}}-1a2b3c4d");
    expect(metaUrlTags("https://a.example/?utm_content=x", false, { id: ID, src: false })).toBeUndefined();
  });
  it("reads tags back", () => {
    expect(parseTag("ig-1a2b3c4d")).toEqual({ channel: "instagram", key: placementKey(ID) });
    expect(parseTag("newsletter")).toBeNull();
  });
  it("tags only links to the company's own site, and only where a link can be tapped", () => {
    const host = siteHost("www.licena.us");
    const r = tagCaption("Go to https://licena.us/es. Or https://other.example/", host, "youtube", ID, { src: false, max: 5000 });
    expect(r).toEqual({ tracked: true, text: "Go to https://licena.us/es?utm_source=youtube&utm_medium=social&utm_content=yt-1a2b3c4d. Or https://other.example/" });
    expect(tagCaption("https://licena.us/", host, "instagram", ID, { src: false, max: 5000 }).tracked).toBe(false);
    expect(tagCaption("https://notlicena.us/", host, "youtube", ID, { src: false, max: 5000 }).tracked).toBe(false);
    expect(tagCaption("https://licena.us/", host, "youtube", ID, { src: false, max: 30 })).toEqual({ text: "https://licena.us/", tracked: false });
  });
});

describe("adding up", () => {
  const row = (o: Partial<ReturnType<typeof emptyResult>>) => ({ ...emptyResult("facebook", true), ...o });
  it("keeps unknown apart from zero and never mixes currencies", () => {
    expect(addUp([row({ views: 5 }), row({ views: null, sales: 0 })])).toMatchObject({ views: 5, sales: 0, clicks: null });
    expect(addUp([row({ spend: 5, spendCurrency: "USD" }), row({ spend: 5, spendCurrency: "EUR" })]).spend).toBeNull();
  });
  it("puts what brought money first and counts the return only in one currency", () => {
    expect(byChannel([row({ views: 100 }), row({ channel: "instagram", revenue: 9 })]).map((x) => x.channel)).toEqual(["instagram", "facebook"]);
    const t = addUp([row({ spend: 10, spendCurrency: "USD", revenue: 25 })]);
    expect(returnPerOne(t, "USD")).toBe(2.5);
    expect(returnPerOne(t, "EUR")).toBeNull();
    expect(compareResults(undefined, { channels: [], total: t, shared: false, untracked: false })).toBeGreaterThan(0);
  });
});

describe("one file: platforms + website", () => {
  const ad = { key: "1a2b3c4d", paid: true, platform: "meta_ads" as const, currency: "USD", media_ids: ["m1"], ref: "c1", tracked: true, account_id: "a1" };
  const ig = { key: "99999999", paid: false, platform: "instagram" as const, currency: null, media_ids: ["m1", "m2"], ref: "p1", tracked: false, account_id: "a2" };
  const numbers = new Map<string, NumbersById>([
    ["a1", { c1: [{ channel: "facebook", views: 1000, clicks: 40, spend: 12 }, { channel: "instagram", views: 500, clicks: 10, spend: 6 }] }],
    ["a2", { p1: [{ channel: "instagram", views: 70, clicks: null, spend: null }] }],
  ]);
  it("splits Facebook and Instagram, and leaves a dash where a sale cannot be seen", () => {
    const pay = { "fb-1a2b3c4d": { visits: null, leads: 4, sales: 2, revenue: 58 } };
    const r = joinResults([ad, ig], numbers, { visits: { "fb-1a2b3c4d": { visits: 30, leads: 0, sales: 0, revenue: 0 } }, sales: pay });
    expect(r.m1!.channels.map((c) => [c.channel, c.paid, c.views, c.visits, c.sales, c.revenue])).toEqual([
      ["facebook", true, 1000, 30, 2, 58],
      ["instagram", true, 500, 0, 0, 0],
      ["instagram", false, 70, null, null, null],
    ]);
    expect(r.m1!.total).toMatchObject({ views: 1570, clicks: 50, spend: 18, visits: 30, leads: 4, sales: 2, revenue: 58 });
    expect(r.m1).toMatchObject({ shared: true, untracked: true });
    expect(r.m2!.total).toMatchObject({ views: 70, sales: null });
  });
  it("a source that did not answer leaves dashes, not zeros", () => {
    const r = joinResults([ad], new Map(), { visits: null, sales: null });
    expect(r.m1!.total).toMatchObject({ views: null, spend: null, visits: null, revenue: null });
  });
});

describe("numbers from the platforms", () => {
  it("Meta ads: by Facebook and Instagram; an ad not shown yet is a zero", async () => {
    let asked = "";
    const f = async (u: string) => ((asked = u), json({ data: [{ campaign_id: "1", publisher_platform: "instagram", spend: "2.5", impressions: "90", inline_link_clicks: "3" }] }));
    const r = await metaCampaignNumbers(f, APP, { external_id: "act_9", token: "tok" }, ["1", "2"]);
    expect(new URL(asked).searchParams.get("breakdowns")).toBe("publisher_platform");
    expect(r).toEqual({ "1": [{ channel: "instagram", views: 90, clicks: 3, spend: 2.5 }], "2": [{ channel: "meta", views: 0, clicks: 0, spend: 0 }] });
  });
  it("Facebook posts: a video's numbers come from its post; one deleted post does not hide the rest", async () => {
    const f = async (u: string) => {
      const p = new URL(u).pathname;
      if (p.endsWith("/55")) return json({ post_id: "77" });
      if (p.includes("/9_77/insights")) return json({ data: [{ name: "post_media_view", values: [{ value: 12 }] }, { name: "post_clicks_by_type", values: [{ value: { "link clicks": 4, "other clicks": 9 } }] }] });
      return json({ error: { code: 100, message: "gone" } }, 400);
    };
    expect(await facebookPostNumbers(f, APP, { external_id: "9", token: "t" }, ["55", "9_1"])).toEqual({ "55": [{ channel: "facebook", views: 12, clicks: 4, spend: null }] });
    await expect(facebookPostNumbers(f, APP, { external_id: "9", token: "t" }, ["9_1"])).rejects.toThrow("gone");
  });
  it("Instagram, YouTube, TikTok ads, Google Ads", async () => {
    expect(await instagramPostNumbers(async () => json({ data: [{ name: "views", values: [{ value: 7 }] }] }), APP, { token: "t" }, ["1"])).toEqual({ "1": [{ channel: "instagram", views: 7, clicks: null, spend: null }] });
    expect(await youtubeViews(async () => json({ items: [{ id: "v", statistics: { viewCount: "31" } }] }), "t", ["v"])).toEqual({ v: [{ channel: "youtube", views: 31, clicks: null, spend: null }] });
    expect(await tiktokCampaignNumbers(async () => json({ code: 0, data: { list: [{ dimensions: { campaign_id: "5" }, metrics: { spend: "1.5", impressions: "20", clicks: "2" } }] } }), { external_id: "8", token: "t" }, ["5"])).toEqual({ "5": [{ channel: "tiktok", views: 20, clicks: 2, spend: 1.5 }] });
    const ref = "customers/1234567890/campaigns/42";
    expect(await googleCampaignNumbers(async () => json({ results: [{ campaign: { id: "42" }, metrics: { impressions: "10", clicks: "1", costMicros: "2500000" } }] }), { apiVersion: "v21" }, { external_id: "1234567890", token: "t" }, [ref])).toEqual({ [ref]: [{ channel: "google", views: 10, clicks: 1, spend: 2.5 }] });
  });
  it("GA4: visits, purchases and revenue per tag", async () => {
    const bodies: string[] = [];
    const f = async (u: string, init?: RequestInit) => {
      if (u.includes("oauth2")) return json({ access_token: "a" });
      bodies.push(String(init?.body));
      return json({ rows: [{ dimensionValues: [{ value: "fb-1a2b3c4d" }], metricValues: [{ value: "9" }, { value: "2" }, { value: "1" }, { value: "29.99" }] }], metadata: { currencyCode: "USD" } });
    };
    const r = await ga4TagResults(f, { clientId: "c", clientSecret: "s" }, "refresh", "123", ["fb-1a2b3c4d"], "2026-12-01");
    expect(r).toEqual({ currency: "USD", byTag: { "fb-1a2b3c4d": { visits: 9, leads: 2, sales: 1, revenue: 29.99 } } });
    expect(JSON.parse(bodies[0]!)).toMatchObject({ dateRanges: [{ startDate: "2026-12-01" }], dimensionFilter: { filter: { inListFilter: { values: ["fb-1a2b3c4d"] } } } });
  });
});
