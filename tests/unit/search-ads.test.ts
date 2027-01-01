import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { blocks, cleanKeyword, LIMITS, ownPhrases, parseSearchDraft, readPlan, searchOutcome, searchPrompt, simpleDraft, withOwnPhrases, type DraftFacts } from "@/lib/studio/searchAds";
import { forecastClick, TRADES, type PriceInput } from "@/lib/studio/clickPrice";
import { DEFAULT_FINE, fineOf, readFine } from "@/lib/studio/searchFine";
import { DEFAULT_TARGETING } from "@/lib/studio/targeting";
import { adsErrorReasons } from "@/server/studio/google";
import { buildSearchCampaign, ownClickPrice, searchOperations, searchStats } from "@/server/studio/googleSearch";
import { checkPlaces } from "@/server/studio/googleSearch";
import { usCityPoint } from "@/server/geo/places";
import { parsePage, readSitePage } from "@/server/studio/siteText";
import { adLink, adPhone } from "@/server/studio/place";
import type { CampaignJob } from "@/server/studio/types";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const group = { name: "AC repair", keywords: ["ac repair glendale", "ac repair near me"], headlines: ["AC Repair in Glendale", "Same-Day Visits", "Cool Air HVAC"], descriptions: ["Tell us what is wrong with your AC.", "Call and ask about the price."] };
const raw = (over: Record<string, unknown> = {}, g: Record<string, unknown> = {}) => ({ groups: [{ ...group, ...g }], match: "PHRASE", negatives: "jobs\nfree", callouts: ["Licensed"], maxClick: "4,5", ...over });
const good = () => {
  const r = readPlan(raw());
  if (!r.ok) throw new Error(r.problem.text);
  return r.value;
};
const job = (over: Partial<CampaignJob["campaign"]> = {}): CampaignJob =>
  ({
    account: { id: "a", platform: "google_ads", external_id: "1234567890", name: "G", details: {}, token: "tok" },
    campaign: {
      id: "99999999-9999-4999-8999-999999999999", name: "Search · AC", goal: "calls", businessName: "Cool Air", headline: "", primaryText: "", linkUrl: "https://coolair.example/", phone: "+12135550100",
      dailyBudget: 25, currency: "USD", startAt: new Date(), endAt: null, targeting: { ...DEFAULT_TARGETING, area: "custom", places: [{ q: "Glendale, CA" }], radiusMiles: 12, schedule: { days: [1], fromHour: 8, toHour: 18 } }, budgetType: "daily", search: good(), ...over,
    },
    media: [], logo: null, youtubeIds: {}, state: {}, readFile: async () => Buffer.from(""),
  }) as CampaignJob;
const facts: DraftFacts = { own: [], company: "Cool Air", site: "https://coolair.example/", what: "AC repair, heating installation", place: "Glendale, CA", local: true, goal: "calls", language: "en", explainIn: "Russian", page: null, queries: ["ac repair burbank"] };
type Op = Record<string, { create: Record<string, unknown> }>;
const circle = { places: [], languages: [], circles: [{ lat: 34.1, lng: -118.2, miles: 12 }] };
const created = (list: Op[], name: string) => list.filter((o) => o[name]).map((o) => o[name]!.create);

describe("search ads: checking the plan", () => {
  it("cleans words, keeps the limit, reads text boxes and lists", () => {
    expect(cleanKeyword(' "AC Repair," [Glendale]! ')).toBe("ac repair glendale");
    const p = good();
    expect(p).toMatchObject({ match: "PHRASE", negatives: ["jobs", "free"], maxClick: 4.5 });
    expect(readPlan(raw({ maxClick: "" }))).toMatchObject({ ok: true, value: { maxClick: null } });
  });

  it("says what Google would refuse", () => {
    const text = (r: ReturnType<typeof readPlan>) => (r.ok ? "ok" : r.problem.text);
    expect(text(readPlan(raw({}, { headlines: ["x".repeat(31), "b", "c"] })))).toMatch(/longer than 30/);
    expect(text(readPlan(raw({}, { headlines: ["Call now!", "b", "c"] })))).toMatch(/“!”/);
    expect(text(readPlan(raw({}, { descriptions: ["Call (213) 555-0100 today", "b"] })))).toMatch(/phone number/);
    expect(text(readPlan(raw({}, { headlines: ["a", "b"] })))).toMatch(/at least 3/);
    expect(text(readPlan(raw({}, { keywords: "" })))).toMatch(/add the words/);
    expect(text(readPlan(raw({ negatives: "near me" })))).toMatch(/switches off your own/);
    expect(text(readPlan(null))).toMatch(/at least one group/);
  });

  it("gives groups different names; a stop word blocks whole words only", () => {
    const r = readPlan({ ...raw(), groups: [group, group] });
    expect(r.ok && r.value.groups.map((g) => g.name)).toEqual(["AC repair", "AC repair 2"]);
    expect(blocks("free", "freelance work")).toBe(false);
    expect(blocks("free", "free estimate")).toBe(true);
  });
});

describe("search ads: the draft", () => {

  it("keeps only what fits: long texts, phones and self-blocking stop words are left out", () => {
    const d = parseSearchDraft("Here: " + JSON.stringify({
      groups: [{ ...group, about: "Ищут ремонт", headlines: [...group.headlines, "y".repeat(40), "Call Today!", "213 555 0100 Call"] }, { name: "Empty", keywords: [], headlines: [], descriptions: [] }],
      negatives: ["jobs", "near me", "AC repair"], callouts: ["Licensed", "z".repeat(30)],
    }));
    expect(d!.groups).toHaveLength(1);
    expect(d!.groups[0]!.headlines).toEqual([...group.headlines, "Call Today"]);
    expect(d!.groups[0]!.about).toBe("Ищут ремонт");
    expect(d!.negatives).toEqual(["jobs"]);
    expect(d!.callouts).toEqual(["Licensed"]);
    expect(parseSearchDraft("no")).toBeNull();
    expect(parseSearchDraft('{"groups": "x"}')).toBeNull();
  });

  it("a draft without AI passes the same check, for any goal", () => {
    for (const goal of ["calls", "traffic", "conversions"] as const)
      for (const local of [true, false]) {
        const d = simpleDraft({ ...facts, goal, local })!;
        expect(d.groups.map((g) => g.name)).toEqual(["AC Repair", "Heating Installation"]);
        expect(readPlan({ ...d, match: "PHRASE", maxClick: "" })).toMatchObject({ ok: true });
      }
    expect(simpleDraft(facts)!.groups[0]!.keywords).toContain("ac repair burbank");
    expect(simpleDraft({ ...facts, what: "" })).toBeNull();
  });

  it("the request carries the limits, the facts and the owner's language", () => {
    const p = searchPrompt(facts);
    for (const s of [`at most ${LIMITS.headlineChars}`, "Glendale, CA", "in Russian", "phone calls", "ac repair burbank"]) expect(p).toContain(s);
  });

  it("reads a page without scripts, and the phone from its link", () => {
    const p = parsePage(`<html><head><title>Cool &amp; Air</title><meta name="description" content="AC repair"></head><body><script>var x="secret"</script><h1>AC <b>repair</b></h1><p>We come</p><a href="tel:+1 (213) 555-0100">Call</a></body></html>`);
    expect(p).toMatchObject({ title: "Cool & Air", description: "AC repair", headings: ["AC repair"], phone: "+12135550100" });
    expect(p.text).not.toContain("secret");
  });

  it("follows redirects only to public sites", async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: "https://127.0.0.1/admin" } }));
    expect(await readSitePage("https://coolair.example/", { fetch: f, check: async () => undefined })).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
    const g = vi.fn();
    expect(await readSitePage("https://coolair.example/", { fetch: g, check: async () => { throw new Error("not_public"); } })).toBeNull();
    expect(g).not.toHaveBeenCalled();
  });
});

describe("search ads: what goes to Google", () => {
  it("a switched-off campaign in Google search only, with place, hours, stop words, call button and texts", () => {
    const list = searchOperations(job(), good(), circle, { start: null, end: "2027-02-01" }) as Op[];
    const campaign = created(list, "campaignOperation")[0]!;
    expect(campaign).toMatchObject({
      status: "PAUSED", advertisingChannelType: "SEARCH", targetSpend: { cpcBidCeilingMicros: "4500000" }, aiMaxSetting: { enableAiMax: false }, endDateTime: "2027-02-01 23:59:59",
      networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false }, geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" },
    });
    const criteria = created(list, "campaignCriterionOperation");
    expect(criteria).toContainEqual(expect.objectContaining({ negative: true, keyword: { text: "jobs", matchType: "PHRASE" } }));
    expect(criteria.some((c) => c.proximity)).toBe(true);
    expect(criteria.some((c) => c.adSchedule)).toBe(true);
    expect(criteria.some((c) => c.language)).toBe(false);
    expect(created(list, "campaignAssetOperation").map((a) => a.fieldType)).toEqual(["CALL", "CALLOUT"]);
    expect(created(list, "assetOperation")[0]).toMatchObject({ callAsset: { countryCode: "US", phoneNumber: "2135550100" } });
    expect(created(list, "adGroupCriterionOperation")).toHaveLength(2);
    expect(created(list, "adGroupAdOperation")[0]).toMatchObject({ ad: { finalUrls: ["https://coolair.example/"], responsiveSearchAd: { headlines: group.headlines.map((text) => ({ text })) } } });
    const names = list.map((o) => Object.values(o)[0]!.create.resourceName).filter(Boolean).map((r) => String(r).split("/").pop());
    expect(new Set(names).size).toBe(names.length);
  });

  it("sign-ups: Google sets the price; without a place nothing is built", () => {
    expect(created(searchOperations(job({ goal: "conversions", phone: null }), good(), circle, { start: null, end: null }) as Op[], "campaignOperation")[0]).toMatchObject({ maximizeConversions: {} });
    expect(() => searchOperations(job(), good(), { places: [], languages: [] }, { start: null, end: null })).toThrow(/where to show/);
  });

  it("builds once and does not ask for the Demand Gen minimum", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ results: [{ customer: { currencyCode: "USD", timeZone: "America/Los_Angeles" } }] }))
      .mockResolvedValueOnce(json({ mutateOperationResponses: [{}, { campaignResult: { resourceName: "customers/1234567890/campaigns/77" } }] }));
    const r = await buildSearchCampaign({ apiVersion: "v26" }, { ...job({ dailyBudget: 3 }), fetch: f });
    expect(r).toMatchObject({ done: true, externalId: "customers/1234567890/campaigns/77", state: { campaign: "customers/1234567890/campaigns/77" } });
    expect(f).toHaveBeenCalledTimes(2);
    const again = vi.fn();
    await buildSearchCampaign({ apiVersion: "v26" }, { ...job(), state: { campaign: "customers/1/campaigns/2" }, fetch: again });
    expect(again).not.toHaveBeenCalled();
  });

  it("shows Google's real reason, not \"invalid argument\"", () => {
    const body = JSON.stringify({ error: { message: "Request contains an invalid argument.", details: [{ errors: [{ message: "A policy was violated.", trigger: { stringValue: "Best AC" }, details: { policyFindingDetails: { policyTopicEntries: [{ topic: "PUNCTUATION" }] } } }] }] } });
    expect(adsErrorReasons(body)).toBe('A policy was violated. ("Best AC") [PUNCTUATION]');
    expect(adsErrorReasons("<html>")).toBe("");
  });

  it("numbers and Google's check of the texts", async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) =>
      String(init?.body).includes("policy_summary") ? json({ results: [{ adGroupAd: { policySummary: { approvalStatus: "DISAPPROVED" } } }] }) : json({ results: [{ metrics: { impressions: "100", clicks: "4", costMicros: "9000000", conversions: 1 } }] }));
    expect(await searchStats(f, { apiVersion: "v26" }, { external_id: "1234567890", token: "t" }, "customers/1234567890/campaigns/77")).toEqual({ impressions: 100, clicks: 4, spend: 9, conversions: 1, review: "rejected" });
  });
});

describe("search ads: small things", () => {
  it("address, phone and the summary under the form", () => {
    expect(adLink("coolair.example/ac")).toBe("https://coolair.example/ac");
    expect(adLink(" ")).toBeNull();
    expect(() => adLink("http://")).toThrow();
    expect(adPhone("(213) 555-0100")).toBe("+12135550100");
    const texts = (x: Parameters<typeof searchOutcome>[0]) => searchOutcome(x).map((l) => l.text).join(" ");
    expect(texts({ goal: "calls", budget: 20, maxClick: 0, hours: false, phone: false })).toMatch(/No price limit.*phone number.*around the clock/);
  });
});

describe("search ads: finer settings", () => {
  const fine = (over: Record<string, unknown>) => {
    const r = readPlan(raw({ fine: over }));
    if (!r.ok) throw new Error(r.problem.text);
    return r.value;
  };

  it("nothing chosen = nobody is cut off; plans made before these settings work as before", () => {
    expect(readFine({ ...DEFAULT_FINE, exclude: "", resultPrice: "" })).toEqual({ ok: true, value: DEFAULT_FINE });
    expect(fineOf({})).toEqual(DEFAULT_FINE);
    const old = { ...good(), fine: undefined };
    const list = searchOperations(job(), old, circle, { start: null, end: null }) as Op[];
    expect(created(list, "adGroupCriterionOperation").every((c) => c.keyword)).toBe(true);
    expect(created(list, "campaignCriterionOperation").some((c) => c.device)).toBe(false);
  });

  it("says what is wrong", () => {
    expect(readFine({ ages: [] })).toMatchObject({ ok: false });
    expect(readFine({ incomes: ["nonsense"] })).toMatchObject({ ok: false });
    expect(readFine({ exclude: Array.from({ length: 31 }, (_, i) => `City ${i}`).join("\n") })).toMatchObject({ ok: false });
    expect(readFine({ interests: [{ id: "1; DROP", name: "x" }] })).toMatchObject({ ok: true, value: { interests: [] } });
  });

  it("sends age, gender, income, devices, places and interests to Google", () => {
    const plan = fine({ ages: ["25_34", "35_44", "45_54", "55_64", "65_UP"], gender: "male", incomes: ["90_UP", "80_90", "70_80", "60_70", "50_60"], unknown: true, devices: "mobile", interests: [{ id: "80432", name: "Education" }], fromAfar: true, partners: true });
    const list = searchOperations(job(), plan, { ...circle, exclude: ["geoTargetConstants/9"] }, { start: null, end: null }) as Op[];
    const who = created(list, "adGroupCriterionOperation").filter((c) => !c.keyword);
    expect(who.filter((c) => c.negative).map((c) => c.ageRange ?? c.gender ?? c.incomeRange)).toEqual([{ type: "AGE_RANGE_18_24" }, { type: "INCOME_RANGE_0_50" }, { type: "FEMALE" }]);
    expect(who.at(-1)).toMatchObject({ userInterest: { userInterestCategory: "customers/1234567890/userInterests/80432" } });
    expect(created(list, "adGroupOperation")[0]).toMatchObject({ targetingSetting: { targetRestrictions: [{ targetingDimension: "AUDIENCE", bidOnly: false }] } });
    const criteria = created(list, "campaignCriterionOperation");
    expect(criteria).toContainEqual(expect.objectContaining({ negative: true, location: { geoTargetConstant: "geoTargetConstants/9" } }));
    expect(criteria.filter((c) => c.device)).toEqual([expect.objectContaining({ device: { type: "DESKTOP" }, bidModifier: 0 })]);
    expect(created(list, "campaignOperation")[0]).toMatchObject({ networkSettings: { targetSearchNetwork: true, targetContentNetwork: false }, geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE_OR_INTEREST" } });
  });

  it("leaves out unknown people only when asked, and only where something is chosen", () => {
    const list = searchOperations(job(), fine({ gender: "female", unknown: false }), circle, { start: null, end: null }) as Op[];
    expect(created(list, "adGroupCriterionOperation").filter((c) => c.negative).map((c) => c.gender)).toEqual([{ type: "MALE" }, { type: "UNDETERMINED" }]);
  });

  it("sign-ups: the desired price goes to Google", () => {
    const list = searchOperations(job({ goal: "conversions" }), fine({ resultPrice: "12,5" }), circle, { start: null, end: null }) as Op[];
    expect(created(list, "campaignOperation")[0]).toMatchObject({ maximizeConversions: { targetCpaMicros: "12500000" } });
  });
});

describe("search ads: the price calculator", () => {
  const x: PriceInput = { trade: "education", own: null, goal: "traffic", match: "PHRASE", area: "california", hours: false, fine: DEFAULT_FINE, maxClick: 0, budget: 20 };

  it("starts from the published price and is a range", () => {
    const f = forecastClick(x);
    expect(f.from).toBe("trade");
    expect(f.low).toBeLessThan(TRADES.education.price);
    expect(f.high).toBeGreaterThan(TRADES.education.price);
    expect(f.steps).toEqual([]);
    expect(f.clicks).toEqual({ from: 2, to: 6 });
  });

  it("every setting that narrows moves the price, and says by how much", () => {
    const base = forecastClick(x).high;
    const changes: Partial<PriceInput>[] = [{ goal: "calls" }, { goal: "conversions" }, { match: "EXACT" }, { area: "los_angeles" }, { hours: true }, { fine: { ...DEFAULT_FINE, gender: "male" } }, { fine: { ...DEFAULT_FINE, ages: ["25_34"] } }, { fine: { ...DEFAULT_FINE, incomes: ["90_UP"] } }];
    for (const change of changes) {
      const f = forecastClick({ ...x, ...change });
      expect(f.steps).toHaveLength(1);
      expect(f.high).toBeCloseTo(base * (1 + f.steps[0]!.percent / 100), 6);
    }
    const one = forecastClick({ ...x, fine: { ...DEFAULT_FINE, ages: ["18_24", "25_34", "35_44", "45_54", "55_64"] } }).high;
    expect(one).toBeLessThan(forecastClick({ ...x, fine: { ...DEFAULT_FINE, ages: ["25_34"] } }).high);
    expect(forecastClick({ ...x, fine: { ...DEFAULT_FINE, partners: true } }).high).toBeLessThan(base);
  });

  it("never goes above the person's limit and warns when it is too low", () => {
    expect(forecastClick({ ...x, maxClick: 5 })).toMatchObject({ high: 5, limitTooLow: false });
    expect(forecastClick({ ...x, maxClick: 1 })).toMatchObject({ low: 1, high: 1, limitTooLow: true, clicks: { from: 20, to: 20 } });
    expect(forecastClick({ ...x, goal: "conversions", maxClick: 1 }).limitTooLow).toBe(false);
  });

  it("uses the account's own price once there are enough clicks", async () => {
    expect(forecastClick({ ...x, own: { clicks: 29, price: 2 } }).from).toBe("trade");
    expect(forecastClick({ ...x, own: { clicks: 30, price: 2 } })).toMatchObject({ from: "own", low: 1.6, high: 2.5 });
    const f = vi.fn().mockResolvedValue(json({ results: [{ metrics: { clicks: "10", costMicros: "30000000" } }, { metrics: { clicks: "30", costMicros: "50000000" } }] }));
    expect(await ownClickPrice(f, { apiVersion: "v26" }, { external_id: "1234567890", token: "t" })).toEqual({ clicks: 40, price: 2 });
    expect(await ownClickPrice(vi.fn().mockResolvedValue(json({})), { apiVersion: "v26" }, { external_id: "1234567890", token: "t" })).toBeNull();
  });
});

describe("typed places", () => {
  it("knows the big US cities however they are written", () => {
    const typed = "New York, NY;Chicago, IL;Philadelphia, PA;Indianapolis, IN;Washington, DC;Nashville, TN;Oklahoma City, OK;Louisville, KY;Kansas City, MO;St. Louis, MO;Saint Louis, MO;St. Paul, MN;St Paul, MN;Ft. Worth, TX;St. Petersburg, FL;Boise, ID;Winston-Salem, NC;Honolulu, HI;Augusta, GA;Riverside, CA;Minneapolis, MN".split(";");
    expect(typed.filter((q) => !usCityPoint(q))).toEqual([]);
    expect(usCityPoint("Nowhereville, CA")).toBeNull();
  });

  it("asks Google once for the rest and names the ones it does not know", async () => {
    const f = vi.fn().mockImplementation(async (_u: string, init: RequestInit) => {
      const names: string[] = JSON.parse(String(init.body)).locationNames.names;
      return json({ geoTargetConstantSuggestions: names.filter((n) => n !== "Nowhereville, CA").map((n) => ({ searchTerm: n, geoTargetConstant: { resourceName: "geoTargetConstants/1", status: "ENABLED", canonicalName: `${n},United States` } })) });
    });
    const r = await checkPlaces(f, { apiVersion: "v26" }, { external_id: "1234567890", token: "tok" }, ["Los Angeles, CA", "Nevada", "Nowhereville, CA", "90028"]);
    expect(r).toEqual({ cities: ["Los Angeles, CA"], whole: [{ q: "Nevada", name: "Nevada, United States" }, { q: "90028", name: "90028, United States" }], missing: ["Nowhereville, CA"] });
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe("the person's own searches", () => {
  it("reads commas and lines, in any language, and names the ones that are too long", () => {
    const r = ownPhrases("examen de práctica de leyes y negocios del CSLB, CSLB law and business\ncslb law and business; one two three four five six seven eight nine ten eleven");
    expect(r.phrases).toEqual(["examen de práctica de leyes y negocios del cslb", "cslb law and business"]);
    expect(r.long).toHaveLength(1);
  });

  it("every one is in the draft once, first, and no stop word switches it off", () => {
    const g = (name: string, keywords: string[]) => ({ ...group, name, about: "", keywords, headlines: [name, "B", "C"], descriptions: ["a", "b"] });
    const d = withOwnPhrases({ groups: [g("AC repair", ["ac repair", "fix ac"]), g("Heating", ["heating repair", "furnace"])], negatives: ["free", "jobs"], callouts: [] }, ["free furnace check", "fix ac"]);
    expect(d.groups.map((x) => x.keywords)).toEqual([["fix ac", "ac repair"], ["free furnace check", "heating repair", "furnace"]]);
    expect(d.negatives).toEqual(["jobs"]);
    expect(d.left).toBeUndefined();
  });

  it("says which ones had no room", () => {
    const own = Array.from({ length: 32 }, (_, i) => `ac repair ${i}`);
    const d = withOwnPhrases({ groups: [{ ...group, about: "" }], negatives: [], callouts: [] }, own);
    expect(d.groups[0]!.keywords).toHaveLength(30);
    expect(d.left).toEqual(["ac repair 30", "ac repair 31"]);
  });

  it("the AI is told to keep them as written", () => {
    expect(searchPrompt({ ...facts, own: ["examen cslb"] })).toMatch(/exactly as written[\s\S]*own phrases: examen cslb/);
    expect(searchPrompt(facts)).not.toContain("own phrases");
  });
});
