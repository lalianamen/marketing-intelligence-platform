import { deflateRawSync, gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { aboutBing, makeT } from "@/lib/i18n";
import { DEFAULT_FINE } from "@/lib/studio/searchFine";
import { forBing, type SearchPlan } from "@/lib/studio/searchAds";
import { DEFAULT_TARGETING } from "@/lib/studio/targeting";
import { MicrosoftAdsConnector, reportDay } from "@/server/connectors/microsoftAds";
import type { FetchContext } from "@/server/connectors/types";
import { checkMicrosoftAdsKeys } from "@/server/platformCheck";
import { buildMicrosoftCampaign, microsoftPayment, microsoftSearchStats, switchMicrosoftCampaign } from "@/server/studio/microsoftAds";
import { discoverMicrosoftAccounts, exchangeMicrosoftCode, microsoftDialogUrl, msIds, refreshMicrosoft } from "@/server/studio/microsoftApi";
import { checkMicrosoftPlaces, forgetMicrosoftPlaces } from "@/server/studio/microsoftPlaces";
import type { CampaignJob, StepState } from "@/server/studio/types";
import { unzipFirst } from "@/server/unzip";

type Json = Record<string, unknown>;
type Answer = Json | Response | ((body: Json, method: string) => Json | Response);
const cfg = { clientId: "cid", clientSecret: "sec", developerToken: "dev-token", redirectUri: "https://p.example/api/studio/oauth/microsoft_ads/callback" };
const account = { external_id: "111~222", token: "tok" };

/** A ZIP with one deflated file, sizes only in the list at the end, as Microsoft's reports come. */
function zip(text: string): Buffer {
  const data = deflateRawSync(Buffer.from(text));
  const local = Buffer.alloc(30 + 5);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(5, 26);
  local.write("a.csv", 30);
  const entry = Buffer.alloc(46 + 5);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(data.length, 20);
  entry.writeUInt16LE(5, 28);
  entry.write("a.csv", 46);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt32LE(local.length + data.length, 16);
  return Buffer.concat([local, data, entry, end]);
}

const PLACES = [
  "Location Id,Bing Display Name,Location Type,Replaces,Status,AdWords Location Id",
  "190,United States,Country,,Active,2840",
  "4084,California|United States,State,,Active,21137",
  "4110,Nevada|United States,State,,Active,21166",
  "77001,Nevada|Missouri|United States,City,,Active,1",
  "88001,90210|California|United States,PostalCode,,Active,2",
  "99001,Springfield|Illinois|United States,City,,Active,3",
  "99002,Springfield|Ohio|United States,City,,Active,4",
  "99003,Oldtown|Ohio|United States,City,,Deprecated,5",
].join("\n");

/** Microsoft by the end of the path; every call is remembered. */
function fake(answers: Record<string, Answer>) {
  const calls: { path: string; method: string; body: Json; headers: Record<string, string> }[] = [];
  const f = async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace(/^https:\/\/[^/]+\/(?:CampaignManagement\/v13\/|CustomerManagement\/v13\/|Reporting\/v13\/)?/, "");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" && init.body.startsWith("{") ? (JSON.parse(init.body) as Json) : init?.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : {};
    calls.push({ path, method, body, headers: Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v])) });
    if (path === "places.gz") return new Response(new Uint8Array(gzipSync(PLACES)));
    if (path === "GeoLocationsFileUrl/Query") return Response.json({ FileUrl: "https://files.example/places.gz" });
    const a = answers[path];
    if (!a) throw new Error(`unexpected call ${path}`);
    const r = typeof a === "function" ? a(body, method) : a;
    return r instanceof Response ? r.clone() : Response.json(r);
  };
  return { f: f as typeof fetch, calls, paths: () => calls.map((c) => c.path) };
}

const plan = (over: Partial<SearchPlan> = {}): SearchPlan => ({
  groups: [{ name: "AC repair", keywords: ["ac repair glendale", "ac repair near me"], headlines: ["AC Repair", "Same-Day Visits", "Cool Air"], descriptions: ["Tell us what is wrong.", "Ask about the price."] }],
  match: "PHRASE", negatives: ["jobs"], callouts: ["Licensed", "Best #1"], maxClick: 4.5, ...over,
}) as SearchPlan;
const job = (f: typeof fetch, over: Partial<CampaignJob["campaign"]> = {}, state: StepState = {}): CampaignJob =>
  ({
    account: { id: "a", platform: "microsoft_ads", name: "M", details: {}, ...account },
    campaign: {
      id: "99999999-9999-4999-8999-999999999999", name: "Search · AC", goal: "calls", businessName: "Cool Air", headline: "", primaryText: "", linkUrl: "https://coolair.example/?utm_source=bing", phone: "+12135550100", dailyBudget: 25, currency: "USD", startAt: new Date(),
      endAt: new Date("2027-01-04T07:59:00Z"), targeting: { ...DEFAULT_TARGETING, area: "custom", places: [{ q: "Glendale, CA" }, { q: "Nevada" }], radiusMiles: 12, schedule: { days: [1], fromHour: 8, toHour: 18 } }, budgetType: "daily", search: plan(), ...over,
    },
    media: [], logo: null, youtubeIds: {}, state, readFile: async () => Buffer.from(""), fetch: f,
  }) as unknown as CampaignJob;

const good: Record<string, Answer> = {
  "Account/Query": { Account: { TimeZone: "PacificTimeUSCanadaTijuana" } },
  Campaigns: { CampaignIds: [900], PartialErrors: [] },
  CampaignCriterions: { CampaignCriterionIds: [1], NestedPartialErrors: [] },
  EntityNegativeKeywords: { NestedPartialErrors: [] },
  AdExtensions: { AdExtensionIdentities: [{ Id: 1 }, { Id: 2 }, null], NestedPartialErrors: [{ BatchErrors: [{ Code: 1, Index: 2, Message: "not allowed" }] }] },
  "AdExtensionsAssociations/Set": { PartialErrors: [] },
  AdGroups: { AdGroupIds: ["70"], PartialErrors: [] },
  Keywords: { KeywordIds: [5, null], PartialErrors: [{ Code: 1, Index: 1, Message: "refused word" }] },
  Ads: { AdIds: [6], PartialErrors: [] },
};

/** Runs the steps as the studio does, each from the state the last one saved. */
async function build(f: typeof fetch, over: Partial<CampaignJob["campaign"]> = {}) {
  let state: StepState = {};
  for (let i = 0; i < 20; i++) {
    const r = await buildMicrosoftCampaign(cfg, job(f, over, state));
    if (r.done) return r;
    state = JSON.parse(JSON.stringify(r.state)) as StepState;
  }
  throw new Error("never finished");
}

beforeEach(() => forgetMicrosoftPlaces());

describe("Microsoft Ads: sign-in and accounts", () => {
  it("asks only for ads, keeps a new refresh token and explains a refusal", async () => {
    const u = new URL(microsoftDialogUrl(cfg, "st", "ch"));
    expect(u.searchParams.get("scope")).toBe("https://ads.microsoft.com/msads.manage offline_access");
    expect(u.searchParams.get("code_challenge")).toBe("ch");
    const ok = fake({ "common/oauth2/v2.0/token": { access_token: "a", refresh_token: "r2" } });
    expect(await exchangeMicrosoftCode(ok.f, cfg, "code", "ver")).toEqual({ access: "a", refresh: "r2" });
    expect(ok.calls[0]!.body).toMatchObject({ grant_type: "authorization_code", code_verifier: "ver" });
    const same = fake({ "common/oauth2/v2.0/token": { access_token: "a" } });
    expect(await refreshMicrosoft(same.f, cfg, "r1")).toEqual({ access: "a", refresh: "r1" });
    const bad = (body: Json) => refreshMicrosoft(fake({ "common/oauth2/v2.0/token": Response.json(body, { status: 400 }) }).f, cfg, "r1");
    await expect(bad({ error: "invalid_grant" })).rejects.toMatchObject({ kind: "auth" });
    await expect(bad({ error: "invalid_client" })).rejects.toMatchObject({ kind: "not_configured" });
  });

  it("finds the ad accounts of the person, closed ones left out", async () => {
    const x = fake({
      "User/Query": { User: { Id: 5 } },
      "Accounts/Search": { Accounts: [{ Id: 111, ParentCustomerId: 222, Name: "Cool Air", CurrencyCode: "USD", Number: "F1", AccountLifeCycleStatus: "Active" }, { Id: 1, ParentCustomerId: 2, AccountLifeCycleStatus: "Inactive" }] },
    });
    expect(await discoverMicrosoftAccounts(x.f, cfg, { access: "a", refresh: "r" })).toEqual([{ platform: "microsoft_ads", external_id: "111~222", name: "Cool Air", details: { currency: "USD", number: "F1" }, token: "r" }]);
    expect(x.calls[0]!.headers).toMatchObject({ authorization: "Bearer a", developertoken: "dev-token" });
    expect(() => msIds("111")).toThrow(/unexpected account id/);
  });
});

describe("Microsoft Ads: places", () => {
  it("cities become circles, states and ZIP codes come from Microsoft's file, unclear names are said", async () => {
    const x = fake({});
    expect(await checkMicrosoftPlaces(x.f, cfg, account, ["Glendale, CA", "Nevada", "90210", "Springfield", "Oldtown, OH", "Nowhere"])).toEqual({
      cities: ["Glendale, CA"],
      whole: [{ q: "Nevada", name: "Nevada, United States" }, { q: "90210", name: "90210, California, United States" }],
      missing: ["Springfield", "Oldtown, OH", "Nowhere"],
    });
    await checkMicrosoftPlaces(x.f, cfg, account, ["California"]);
    // The file is asked for once a day.
    expect(x.paths().filter((p) => p === "places.gz")).toHaveLength(1);
  });
});

describe("Microsoft Ads: building a search ad", () => {
  it("makes a paused campaign piece by piece and remembers what Microsoft did not take", async () => {
    const x = fake(good);
    const r = await build(x.f);
    expect(r).toMatchObject({ done: true, externalId: "900", state: { campaign: "900", skipped: ["Best #1", "ac repair near me"] } });
    const body = (p: string) => x.calls.find((c) => c.path === p)!.body;
    expect(body("Campaigns").Campaigns).toEqual([expect.objectContaining({ Status: "Paused", CampaignType: "Search", DailyBudget: 25, BiddingScheme: { Type: "EnhancedCpc" }, AudienceAdsBidAdjustment: -100 })]);
    const where = body("CampaignCriterions").CampaignCriterions as { Criterion: Json }[];
    expect(where.map((c) => c.Criterion.Type)).toEqual(["LocationCriterion", "RadiusCriterion", "LocationIntentCriterion", "DayTimeCriterion"]);
    expect(where[0]!.Criterion.LocationId).toBe("4110");
    expect(where[1]!.Criterion).toMatchObject({ Radius: "12", RadiusUnit: "Miles" });
    expect(where[2]!.Criterion.IntentOption).toBe("PeopleIn");
    expect(body("AdGroups").AdGroups).toEqual([expect.objectContaining({ CpcBid: { Amount: 4.5 }, Network: "OwnedAndOperatedOnly", EndDate: { Day: 3, Month: 1, Year: 2027 } })]);
    expect(body("Keywords").Keywords).toHaveLength(2);
    expect(body("Ads").Ads).toEqual([expect.objectContaining({ Type: "ResponsiveSearch", FinalUrls: ["https://coolair.example/?utm_source=bing"] })]);
    // One campaign, never two.
    expect(x.paths().filter((p) => p === "Campaigns")).toHaveLength(1);
    expect(x.calls.find((c) => c.path === "Campaigns")!.headers).toMatchObject({ customerid: "222", customeraccountid: "111" });
  });

  it("a whole state, only phones, places left out", async () => {
    const x = fake(good);
    await build(x.f, { phone: null, targeting: { ...DEFAULT_TARGETING, area: "california" }, search: plan({ maxClick: null, callouts: [], fine: { ...DEFAULT_FINE, devices: "mobile", exclude: ["90210"], partners: true, fromAfar: true } }) });
    const body = (p: string) => x.calls.find((c) => c.path === p)!.body;
    expect((body("CampaignCriterions").CampaignCriterions as Json[]).map((c) => [c.Type, c.Criterion])).toEqual([
      ["BiddableCampaignCriterion", { Type: "LocationCriterion", LocationId: "4084" }],
      ["BiddableCampaignCriterion", { Type: "LocationIntentCriterion", IntentOption: "PeopleInOrSearchingForOrViewingPages" }],
      ["BiddableCampaignCriterion", { Type: "DeviceCriterion", DeviceName: "Computers" }],
      ["NegativeCampaignCriterion", { Type: "LocationCriterion", LocationId: "88001" }],
    ]);
    expect((body("Campaigns").Campaigns as Json[])[0]!.BiddingScheme).toEqual({ Type: "MaxClicks" });
    expect((body("AdGroups").AdGroups as Json[])[0]).toMatchObject({ Network: "OwnedAndOperatedAndSyndicatedSearch" });
    expect(x.paths()).not.toContain("AdExtensions");
  });

  it("removes the unfinished campaign when the ad is refused, keeps it when Microsoft is only busy", async () => {
    const campaigns: Answer = (_b, method) => (method === "DELETE" ? {} : { CampaignIds: [900] });
    const no = fake({ ...good, Campaigns: campaigns, Ads: { AdIds: [null], PartialErrors: [{ Code: 9, Message: "Bad text", DisapprovedText: "Best" }] } });
    await expect(build(no.f)).rejects.toMatchObject({ kind: "invalid", message: "microsoft ads: Bad text (“Best”)", state: {} });
    expect(no.calls.at(-1)).toMatchObject({ path: "Campaigns", method: "DELETE", body: { CampaignIds: ["900"] } });
    const busy = fake({ ...good, Campaigns: campaigns, Ads: Response.json({}, { status: 503 }) });
    const err = await build(busy.f).catch((e: unknown) => e as { kind: string; state?: unknown });
    expect(err).toMatchObject({ kind: "unavailable" });
    expect((err as { state?: unknown }).state).toBeUndefined();
    expect(busy.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("stops when no phrase is taken; nothing is built for a place that does not exist", async () => {
    const x = fake({ ...good, Keywords: { PartialErrors: [{ Index: 0, Message: "no" }, { Index: 1, Message: "no" }] } });
    await expect(build(x.f)).rejects.toMatchObject({ kind: "invalid" });
    const y = fake(good);
    await expect(build(y.f, { targeting: { ...DEFAULT_TARGETING, area: "custom", places: [{ q: "Nowhere" }] } })).rejects.toThrow(/not found: Nowhere/);
  });

  it("a lost answer does not leave a second campaign: the first is removed and made again", async () => {
    const x = fake({
      ...good,
      Campaigns: (_b, m) => (m === "DELETE" ? {} : { CampaignIds: [null], PartialErrors: [{ Code: 1, ErrorCode: "CampaignServiceCampaignNameAlreadyExists", Message: "exists" }] }),
      "Campaigns/QueryByAccountId": { Campaigns: [{ Id: 901, Name: "Search · AC · 99999999" }, { Id: 1, Name: "Other" }] },
    });
    await expect(build(x.f)).rejects.toMatchObject({ kind: "unavailable" });
    expect(x.calls.filter((c) => c.method === "DELETE").map((c) => c.body.CampaignIds)).toEqual([["901"]]);
  });

  it("switches on and off, and says when Microsoft refuses", async () => {
    const x = fake({ Campaigns: { PartialErrors: [] } });
    const sw = { account: job(x.f).account, state: { campaign: "900" }, on: true, fetch: x.f } as unknown as Parameters<typeof switchMicrosoftCampaign>[1];
    await switchMicrosoftCampaign(cfg, sw);
    expect(x.calls[0]).toMatchObject({ method: "PUT", body: { Campaigns: [{ Id: "900", Status: "Active" }] } });
    await expect(switchMicrosoftCampaign(cfg, { ...sw, state: {} })).rejects.toThrow(/not built/);
    await expect(switchMicrosoftCampaign(cfg, { ...sw, fetch: fake({ Campaigns: { PartialErrors: [{ Code: 4, Message: "No" }] } }).f })).rejects.toThrow(/No/);
  });
});

describe("Microsoft Ads: numbers", () => {
  const report = (csv: string): Record<string, Answer> => ({
    "GenerateReport/Submit": { ReportRequestId: "rep" },
    "GenerateReport/Poll": { ReportRequestStatus: { Status: "Success", ReportDownloadUrl: "https://files.example/rep.zip" } },
    "rep.zip": new Response(new Uint8Array(zip(csv))),
  });

  it("reads a zipped report", () => {
    expect(unzipFirst(zip("\uFEFFa,b\n1,2"))).toBe("a,b\n1,2");
    expect(() => unzipFirst(Buffer.from("<html>"))).toThrow(/not a zip/);
    expect([reportDay("2026-12-05"), reportDay("12/5/2026"), reportDay("Total")]).toEqual(["2026-12-05", "2026-12-05", null]);
  });

  it("shows what one ad brought and whether its texts passed", async () => {
    const x = fake({
      ...report('CampaignId,Impressions,Clicks,Spend,ConversionsQualified\n900,"1,200",30,45.5,2'),
      "AdGroups/QueryByCampaignId": { AdGroups: [{ Id: 70 }] },
      "Ads/QueryByAdGroupId": { Ads: [{ EditorialStatus: "Inactive" }] },
    });
    expect(await microsoftSearchStats(x.f, cfg, account, "900", "2026-12-20", "2026-12-28")).toEqual({ impressions: 1200, clicks: 30, spend: 45.5, conversions: 2, review: "in_review" });
  });

  it("knows an account without a card and one stopped for a debt", async () => {
    const state = async (a: Json) => (await microsoftPayment(fake({ "Account/Query": { Account: a } }).f, cfg, account)).state;
    expect(await state({ AccountLifeCycleStatus: "Active", PaymentMethodId: 7 })).toBe("ok");
    expect(await state({ AccountLifeCycleStatus: "Active", PaymentMethodId: null })).toBe("not_set");
    expect(await state({ AccountLifeCycleStatus: "Pause", PauseReason: 2 })).toBe("payment_stopped");
    expect(await state({ AccountLifeCycleStatus: "Active", AccountFinancialStatus: "Hold", PaymentMethodId: 7 })).toBe("debt");
  });

  it("brings spend per campaign and day; a slow report is picked up at the next look", async () => {
    let saved: Json = {};
    const token: Record<string, Answer> = { "common/oauth2/v2.0/token": { access_token: "a", refresh_token: "r2" } };
    const kept: string[] = [];
    const ctx = {
      credentials: { refreshToken: "r1" }, externalAccountId: "111~222", window: { from: "2026-12-20", to: "2026-12-28" }, now: new Date("2026-12-28T12:00:00Z"), companyTimezone: "America/Los_Angeles",
      saveCredentials: async (t: string) => void kept.push(t), state: { get: async () => saved, set: async (s: Json) => void (saved = s) },
    } as unknown as FetchContext;
    const ask = (answers: Record<string, Answer>) => {
      const x = fake({ ...token, ...answers });
      return { x, run: () => new MicrosoftAdsConnector({ ...cfg, fetch: x.f }).fetchDaily(ctx) };
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const slow = ask({ "GenerateReport/Submit": { ReportRequestId: "rep" }, "GenerateReport/Poll": { ReportRequestStatus: { Status: "Pending" } } });
    const pending = expect(slow.run()).rejects.toMatchObject({ code: "report_pending" });
    await vi.advanceTimersByTimeAsync(70_000);
    await pending;
    vi.useRealTimers();
    expect(saved.microsoft_report).toMatchObject({ id: "rep" });

    const csv = "TimePeriod,AccountName,CampaignId,CampaignName,CurrencyCode,Impressions,Clicks,Spend,ConversionsQualified,Revenue\n2026-12-27,Cool Air,900,Search,USD,100,4,9.20,1,50\n2026-01-01,Cool Air,900,Search,USD,1,1,1,1,1";
    const ready = ask(report(csv));
    const r = await ready.run();
    expect(ready.x.paths()).not.toContain("GenerateReport/Submit");
    expect(r.records).toHaveLength(1);
    expect(r.records[0]).toMatchObject({ date: "2026-12-27", campaign_id: "900", currency: "USD", metrics: { spend: 9.2, clicks: 4, conversions: 1, attributed_revenue: 50 } });
    expect(saved.microsoft_report).toBeNull();
    expect(kept).toEqual(["r2", "r2"]);
  });
});

describe("Microsoft Ads: around the ads", () => {
  it("checks the platform keys without showing them", async () => {
    const id = "00001111-aaaa-2222-bbbb-3333cccc4444";
    const check = (secret: string, answer: Json, dev = "dev-token") => checkMicrosoftAdsKeys(id, secret, dev, cfg.redirectUri, fake({ "common/oauth2/v2.0/token": Response.json(answer, { status: 400 }) }).f);
    expect((await check("value", { error: "invalid_grant" })).ok).toBe(true);
    expect((await check("value", { error: "invalid_client" })).ok).toBe(false);
    expect((await check(id, {})).message).toMatch(/Secret ID/);
    expect((await check("value", {}, "x")).ok).toBe(false);
  });

  it("leaves out of a Google ad what Bing does not have, and says so", () => {
    const same = forBing("calls", plan());
    expect(same).toMatchObject({ goal: "calls", dropped: false });
    const cut = forBing("conversions", plan({ fine: { ...DEFAULT_FINE, gender: "female", devices: "mobile", exclude: ["Nevada"] } }));
    expect(cut).toMatchObject({ goal: "traffic", dropped: true, plan: { fine: { gender: "all", devices: "mobile", exclude: ["Nevada"] } } });
  });

  it("speaks of Bing in our own texts", () => {
    expect(aboutBing(makeT("en"))("Connect Google Ads")).toBe("Connect Microsoft Ads");
    expect(aboutBing(makeT("ru"))("Google Search")).toBe("Поиск Bing");
  });
});
