import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { ServerConfig } from "@/server/config";
import { encryptSecret } from "@/server/crypto";
import { DEFAULT_TARGETING } from "@/lib/studio/targeting";
import { cfg, createCompany, createVerifiedUser, pool } from "./helpers";

const adsCfg: ServerConfig = { ...cfg, google: { ...cfg.google, adsEnabled: true, clientId: "id", clientSecret: "s" } };
vi.mock("@/server/platformKeys", () => ({ loadConfigWithKeys: async () => adsCfg }));
import { changeSearchAd, openSearchAd } from "@/server/studio/changeSearchAd";

const C = "customers/1234567890";
const plan = { groups: [{ name: "AC", keywords: ["ac repair", "ac service"], headlines: ["H1", "H2", "H3"], descriptions: ["D1", "D2"] }, { name: "Heat", keywords: ["heater repair"], headlines: ["H1", "H2", "H3"], descriptions: ["D1", "D2"] }], match: "PHRASE", negatives: ["jobs"], callouts: ["Licensed"], maxClick: null };

/** Google with one built campaign; collects what is sent to change it. */
function fakeGoogle(over: { budget?: string; gone?: boolean; refuse?: boolean } = {}) {
  const real = globalThis.fetch;
  const sent: Record<string, { create?: Record<string, unknown>; update?: Record<string, unknown>; remove?: string; updateMask?: string }>[] = [];
  const word = (g: number, n: number, text: string, status = "ENABLED") => ({ adGroup: { resourceName: `${C}/adGroups/${g}` }, adGroupCriterion: { resourceName: `${C}/adGroupCriteria/${g}~${n}`, type: "KEYWORD", status, keyword: { text, matchType: "PHRASE" } } });
  const ad = (g: number) => ({ adGroup: { resourceName: `${C}/adGroups/${g}` }, adGroupAd: { ad: { resourceName: `${C}/ads/${g}0`, finalUrls: ["https://cool.example/?utm_content=x"], responsiveSearchAd: { headlines: [{ text: "H1", pinnedField: "HEADLINE_1" }, { text: "H2" }, { text: "H3" }], descriptions: [{ text: "D1" }, { text: "D2" }] } } } });
  const rows: Record<string, unknown[]> = {
    campaign: over.gone ? [] : [{ campaign: { resourceName: `${C}/campaigns/7`, status: "ENABLED", biddingStrategyType: "TARGET_SPEND", targetSpend: {}, networkSettings: {}, geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" } }, campaignBudget: { resourceName: `${C}/campaignBudgets/5`, amountMicros: over.budget ?? "12000000" } }],
    campaign_criterion: [
      { campaignCriterion: { resourceName: `${C}/campaignCriteria/7~1`, type: "LOCATION", location: { geoTargetConstant: "geoTargetConstants/21137" } } },
      { campaignCriterion: { resourceName: `${C}/campaignCriteria/7~2`, type: "KEYWORD", negative: true, keyword: { text: "jobs", matchType: "PHRASE" } } },
      { campaignCriterion: { resourceName: `${C}/campaignCriteria/7~3`, type: "KEYWORD", negative: true, keyword: { text: "ac repair manual", matchType: "EXACT" } } },
    ],
    campaign_asset: [{ campaignAsset: { resourceName: `${C}/campaignAssets/7~1~CALLOUT`, fieldType: "CALLOUT" }, asset: { calloutAsset: { calloutText: "Licensed" } } }],
    ad_group: [{ adGroup: { resourceName: `${C}/adGroups/1`, name: "AC" } }, { adGroup: { resourceName: `${C}/adGroups/2`, name: "Heat" } }],
    // "ac service" was put on pause by a tip.
    ad_group_criterion: [word(1, 1, "ac repair"), word(1, 2, "ac service", "PAUSED"), word(2, 3, "heater repair")],
    ad_group_ad: [ad(1), ad(2)],
    customer: [{ customer: { currencyCode: "USD", timeZone: "America/Los_Angeles" } }],
  };
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(input instanceof Request ? input.url : String(input));
    if (!/googleapis\.com$/.test(u.hostname)) return real(input, init);
    if (u.pathname.endsWith("/token")) return Response.json({ access_token: "a", expires_in: 3600 });
    const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string; mutateOperations?: (typeof sent)[number][] };
    if (u.pathname.endsWith("googleAds:search")) return Response.json({ results: rows[/FROM (\w+)/.exec(body.query!)![1]!] ?? [] });
    if (u.pathname.endsWith("googleAds:mutate")) {
      if (over.refuse) return Response.json({ error: { message: "bad", details: [{ errors: [{ message: "Too long" }] }] } }, { status: 400 });
      sent.push(...body.mutateOperations!);
      return Response.json({ mutateOperationResponses: [] });
    }
    throw new Error(`unexpected call ${u.pathname}`);
  });
  return sent;
}

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await pool.end();
});

async function setup(name: string, status = "active") {
  const u = await createVerifiedUser(name);
  const id = await createCompany(u, "Cool Air");
  const company = (await pool.query<{ id: string; workspace_id: string; timezone: string }>("select id, workspace_id, timezone from public.companies where id = $1", [id])).rows[0]!;
  const acc = crypto.randomUUID();
  await pool.query(`insert into public.studio_accounts (id, workspace_id, company_id, platform, external_id, name, details, ciphertext) values ($1, $2, $3, 'google_ads', '1234567890', 'Cool Air', '{"currency":"USD"}', $4)`, [acc, u.workspaceId, id, encryptSecret("r1", cfg.tokenEncryptionKey!, acc)]);
  const ad = (
    await pool.query<{ id: string }>(
      `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, link_url, daily_budget, start_at, area, targeting, search, status, state)
       values ($1, $2, $3, 'Search', 'traffic', '{}', 'https://cool.example/', 10, now() - interval '3 days', '{"id":"california"}', $4, $5, $6, $7) returning id`,
      [u.workspaceId, id, acc, { ...DEFAULT_TARGETING, area: "california", schedule: { days: [1], fromHour: 8, toHour: 18 } }, plan, status, status === "failed" ? {} : { campaign: `${C}/campaigns/7`, tracked: true, advice: [{ kind: "phrase", text: "ac service", done: "off" }] }],
    )
  ).rows[0]!.id;
  const ctx = { company, userId: u.id };
  const open = async (mode: "edit" | "copy" = "edit") => {
    const o = await openSearchAd(company, ad, mode);
    if (!o.ok) throw new Error(o.problem.text);
    return o;
  };
  const request = (o: Awaited<ReturnType<typeof open>>, f: Partial<typeof o.form> = {}) => {
    const x = { ...o.form, ...f };
    return { campaign: ad, stamp: o.stamp, account: o.account, link: x.link, goal: x.goal, phone: x.phone, budget: x.budget, end: x.end, where: x.where, plan: { groups: x.groups, match: x.match, negatives: x.negatives, callouts: x.callouts, maxClick: x.maxClick, fine: x.fine } };
  };
  const row = async () => (await pool.query("select status, daily_budget, search, state, error, end_at from public.studio_campaigns where id = $1", [ad])).rows[0];
  return { company, ad, ctx, open, request, row };
}

describe("changing a search ad", () => {
  it("shows the ad as it stands in Google; saving it untouched sends nothing", async () => {
    const s = await setup("adopen");
    const sent = fakeGoogle();
    const o = await s.open();
    expect(o.form).toMatchObject({ budget: "12", negatives: "jobs", callouts: "Licensed" });
    expect(o.form.groups.map((g) => g.keywords)).toEqual(["ac repair", "heater repair"]);
    expect(await changeSearchAd(s.ctx, s.request(o))).toMatchObject({ ok: true, done: "none" });
    expect(sent).toEqual([]);
  });

  it("sends only what differs, in place, and keeps the tips and the tag", async () => {
    const s = await setup("adchange");
    const sent = fakeGoogle();
    const o = await s.open();
    const [ac] = o.form.groups;
    const r = await changeSearchAd(s.ctx, s.request(o, {
      budget: "20", negatives: "free", end: "2035-05-01", maxClick: "3",
      groups: [{ ...ac!, keywords: "ac service\nac install", headlines: "H1\nH2\nNew one" }, { ref: null, name: "Ducts", keywords: "duct cleaning", headlines: "a\nb\nc", descriptions: "d\ne" }],
      where: { ...o.form.where, area: "united_states" },
    }));
    expect(r).toMatchObject({ ok: true, done: "changed" });
    const find = (kind: string) => sent.filter((x) => x[kind]).map((x) => x[kind]!);
    expect(find("campaignBudgetOperation")).toEqual([{ update: { resourceName: `${C}/campaignBudgets/5`, amountMicros: "20000000" }, updateMask: "amountMicros" }]);
    expect(find("campaignOperation")).toEqual([{ update: { resourceName: `${C}/campaigns/7`, endDateTime: "2035-05-01 23:59:59", targetSpend: { cpcBidCeilingMicros: "3000000" } }, updateMask: "endDateTime,targetSpend.cpcBidCeilingMicros" }]);
    // California out, the country in; "jobs" out, "free" in; the exact stop word of a tip and the hours are not touched.
    expect(find("campaignCriterionOperation").map((x) => x.remove ?? x.create)).toEqual([
      `${C}/campaignCriteria/7~1`, { campaign: `${C}/campaigns/7`, location: { geoTargetConstant: "geoTargetConstants/2840" } },
      `${C}/campaignCriteria/7~2`, { campaign: `${C}/campaigns/7`, negative: true, keyword: { text: "free", matchType: "PHRASE" } },
    ]);
    expect(find("adGroupOperation")[0]).toEqual({ remove: `${C}/adGroups/2` });
    const words = find("adGroupCriterionOperation");
    expect(words[0]).toEqual({ remove: `${C}/adGroupCriteria/1~1` });
    expect(words[1]).toEqual({ update: { resourceName: `${C}/adGroupCriteria/1~2`, status: "ENABLED" }, updateMask: "status" });
    expect(words.slice(2).map((w) => (w.create!.keyword as { text: string }).text)).toEqual(["ac install", "duct cleaning"]);
    // The text is changed in the same ad; the pinned headline stays pinned; the address is not touched.
    expect(find("adOperation")).toEqual([{ update: { resourceName: `${C}/ads/10`, responsiveSearchAd: { headlines: [{ text: "H1", pinnedField: "HEADLINE_1" }, { text: "H2" }, { text: "New one" }], descriptions: [{ text: "D1" }, { text: "D2" }] } }, updateMask: "responsiveSearchAd.headlines,responsiveSearchAd.descriptions" }]);
    expect(find("adGroupAdOperation")).toHaveLength(1);
    expect(await s.row()).toMatchObject({ status: "active", search: { groups: [{ name: "AC", keywords: ["ac service", "ac install"] }, { name: "Ducts" }] }, state: { tracked: true, advice: [{ text: "ac service" }] } });
  });

  it("does not save over a change made in Google meanwhile, nor when Google refuses", async () => {
    const s = await setup("adrace");
    fakeGoogle();
    const o = await s.open();
    vi.unstubAllGlobals();
    const sent = fakeGoogle({ budget: "50000000" });
    expect(await changeSearchAd(s.ctx, s.request(o, { budget: "20" }))).toMatchObject({ ok: false, problem: { text: expect.stringMatching(/changed in Google Ads while/) } });
    expect(sent).toEqual([]);
    vi.unstubAllGlobals();
    fakeGoogle({ refuse: true });
    expect(await changeSearchAd(s.ctx, s.request(o, { budget: "20" }))).toMatchObject({ ok: false, problem: { text: "google: Too long" } });
    expect(Number((await s.row()).daily_budget)).toBe(10);
  });

  it("an ended ad gets a new last day and waits for Switch on; a removed one can only be copied", async () => {
    const s = await setup("adended", "ended");
    fakeGoogle();
    const o = await s.open();
    expect(await changeSearchAd(s.ctx, s.request(o, { end: "2035-05-01" }))).toMatchObject({ ok: true });
    expect((await s.row()).status).toBe("paused");
    vi.unstubAllGlobals();
    fakeGoogle({ gone: true });
    expect(await openSearchAd(s.company, s.ad, "edit")).toMatchObject({ ok: false });
    const copy = await s.open("copy");
    expect(copy.form.groups.map((g) => [g.ref, g.keywords])).toEqual([[null, "ac repair"], [null, "heater repair"]]);
  });

  it("an ad that was never built is corrected and built again; another company's ad stays closed", async () => {
    const s = await setup("adfailed", "failed");
    const o = await s.open();
    expect(await changeSearchAd(s.ctx, s.request(o, { budget: "15" }))).toMatchObject({ ok: true, done: "building" });
    expect(await s.row()).toMatchObject({ status: "creating", error: null });
    const other = await setup("adother");
    expect(await openSearchAd(other.company, s.ad, "copy")).toMatchObject({ ok: false });
  });
});
