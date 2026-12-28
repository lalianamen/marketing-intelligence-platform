import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { DEFAULT_AD_OPTIONS, googleAdOptions } from "@/lib/studio/adOptions";
import { adOutcome, type OutcomeInput } from "@/lib/studio/adOutcome";
import { fileProblem } from "@/lib/studio/platforms";
import { cleanOptions } from "@/lib/studio/postOptions";
import { periodsFrom, profileChecks, simpleHours, type BusinessProfile } from "@/lib/studio/profileCheck";
import { DEFAULT_TARGETING, googleAges } from "@/lib/studio/targeting";
import { usCityPoint } from "@/server/geo/places";
import { buildGoogleCampaign, demandGenOperations, googleDates, searchGoogleInterests } from "@/server/studio/google";
import { discoverBusinessLocations, GBP_NOT_OPEN, loadBusinessProfile, postLanguage, publishGoogleBusiness, replyToReview, updateBusinessProfile } from "@/server/studio/googleBusiness";
import type { CampaignJob, PublishJob, StudioMedia } from "@/server/studio/types";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const sent = (f: ReturnType<typeof vi.fn>, i: number) => JSON.parse(String((f.mock.calls[i]![1] as RequestInit).body));
const LOC = "accounts/11/locations/22";
const media = (kind: "image" | "video") => ({ id: "m", kind, file_name: "a", url: "https://p.example/f/a.jpg", width: 1200, height: 1200 }) as unknown as StudioMedia;
const post = (over: Partial<PublishJob>): PublishJob =>
  ({ account: { id: "a", platform: "google_business", external_id: LOC, name: "Cool Air", details: {}, token: "tok" }, media: [media("image")], caption: "New AC in Glendale", title: "", state: {}, options: {}, ...over }) as PublishJob;

const campaign = (over: Partial<CampaignJob["campaign"]> = {}): CampaignJob =>
  ({
    account: { id: "a", platform: "google_ads", external_id: "1234567890", name: "G", details: {}, token: "tok" },
    campaign: {
      id: "99999999-9999-4999-8999-999999999999", name: "AC", goal: "traffic", businessName: "Cool Air", headline: "H", primaryText: "T", linkUrl: "https://coolair.example/", phone: null,
      dailyBudget: 25, currency: "USD", startAt: new Date("2027-01-05T08:00:00Z"), endAt: null, targeting: { ...DEFAULT_TARGETING, area: "los_angeles" }, budgetType: "daily", ...over,
    },
    media: [media("image")], logo: { ...media("image"), id: "logo" }, youtubeIds: {}, state: {}, readFile: async () => Buffer.from("x"),
  }) as CampaignJob;
type Op = Record<string, { create: Record<string, unknown> } | undefined>;
const ops = (c: Partial<CampaignJob["campaign"]>, ids?: Parameters<typeof demandGenOperations>[2], dates?: Parameters<typeof demandGenOperations>[3]) => demandGenOperations(campaign(c), { logo: "x", image: "y" }, ids, dates) as Op[];
const created = (list: Op[], name: string) => list.filter((o) => o[name]).map((o) => o[name]!.create);

describe("Google Ads: every setting of the form reaches Google", () => {
  it("age, gender and interests become one audience; strict unless asked otherwise", () => {
    const t = { ...DEFAULT_TARGETING, ageMin: 30, ageMax: 60, gender: "female" as const };
    const options = { ...DEFAULT_AD_OPTIONS, interests: [{ id: "80144", name: "HVAC" }] };
    const list = ops({ targeting: t, options });
    expect(created(list, "audienceOperation")[0]!.dimensions).toEqual([
      { age: { ageRanges: [{ minAge: 25, maxAge: 64 }], includeUndetermined: false } },
      { gender: { genders: ["FEMALE"], includeUndetermined: false } },
      { audienceSegments: { segments: [{ userInterest: { userInterestCategory: "customers/1234567890/userInterests/80144" } }] } },
    ]);
    expect(created(list, "adGroupOperation")[0]).toMatchObject({ optimizedTargetingEnabled: false });
    expect(created(ops({ targeting: t, options: { ...options, widen: true } }), "adGroupOperation")[0]).toMatchObject({ optimizedTargetingEnabled: true });
  });

  it("devices, radius, total budget, dates, goal and price limit", () => {
    const list = ops(
      { targeting: { ...DEFAULT_TARGETING, devices: "mobile" }, budgetType: "total", dailyBudget: 300, goal: "conversions", options: { ...DEFAULT_AD_OPTIONS, resultPrice: 12.5 } },
      { places: [], languages: [], circles: [{ lat: 34.1, lng: -118.2, miles: 20 }] },
      { start: "2027-01-05", end: "2027-01-19" },
    );
    expect(created(list, "campaignBudgetOperation")[0]).toMatchObject({ period: "CUSTOM_PERIOD", totalAmountMicros: "300000000" });
    expect(created(list, "campaignBudgetOperation")[0]).not.toHaveProperty("amountMicros");
    expect(created(list, "campaignOperation")[0]).toMatchObject({ status: "PAUSED", maximizeConversions: { targetCpaMicros: "12500000" }, startDateTime: "2027-01-05 00:00:00", endDateTime: "2027-01-19 23:59:59" });
    const criteria = created(list, "campaignCriterionOperation");
    expect(criteria).toContainEqual(expect.objectContaining({ device: { type: "DESKTOP" }, bidModifier: 0 }));
    expect(criteria).toContainEqual(expect.objectContaining({ proximity: expect.objectContaining({ radius: 20, radiusUnits: "MILES" }) }));
    expect(criteria.some((c) => c.location)).toBe(false);
    expect(created(ops({ options: { ...DEFAULT_AD_OPTIONS, resultPrice: 1 } }), "campaignOperation")[0]).toMatchObject({ targetCpc: { targetCpcMicros: "1000000" } });
  });

  it("age groups, city centres, the account's own days", () => {
    expect(googleAges(18, 65)).toBeNull();
    expect(googleAges(35, 65)).toEqual({ minAge: 35 });
    expect(usCityPoint("Glendale, CA")).toMatchObject({ lat: expect.closeTo(34.15, 0) });
    expect(usCityPoint("Glendale")).toBeNull();
    expect(usCityPoint("90028")).toBeNull();
    expect(googleDates(new Date("2027-01-05T08:00:00Z"), null, "America/Los_Angeles", new Date("2027-01-10T20:00:00Z"))).toEqual({ start: null, end: null });
  });

  it("says before building that the budget is too small or nothing is counted", async () => {
    const cfg = { apiVersion: "v26" };
    const customer = { results: [{ customer: { currencyCode: "USD", timeZone: "America/Los_Angeles" } }] };
    const min = { results: [{ currencyConstant: { demandGenInfo: { minimumBudgetPerDayMicros: "5000000" } } }] };
    const small = vi.fn().mockResolvedValueOnce(json(customer)).mockResolvedValueOnce(json(min));
    await expect(buildGoogleCampaign(cfg, { ...campaign({ dailyBudget: 3 }), fetch: small })).rejects.toThrow(/at least 5 USD a day/);
    const none = vi.fn().mockResolvedValueOnce(json(customer)).mockResolvedValueOnce(json(min)).mockResolvedValueOnce(json({}));
    await expect(buildGoogleCampaign(cfg, { ...campaign({ goal: "conversions" }), fetch: none })).rejects.toThrow(/does not count any actions/);
  });

  it("interests: ready to buy first, no way to break the query", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ results: [
      { userInterest: { userInterestId: "1", name: "Home", taxonomyType: "AFFINITY" } },
      { userInterest: { userInterestId: "2", name: "HVAC Services", taxonomyType: "IN_MARKET" } },
    ] }));
    const r = await searchGoogleInterests(f, { apiVersion: "v26" }, { external_id: "1234567890", token: "t" }, "ho'me%");
    expect(r.map((x) => x.id)).toEqual(["2", "1"]);
    expect(sent(f, 0).query).toContain("LIKE '%home%'");
  });

  it("only Google's own options are saved; the form warns about a small budget", () => {
    expect(googleAdOptions({ ...DEFAULT_AD_OPTIONS, button: "GET_OFFER", pixelId: "1" })).toEqual({ button: "LEARN_MORE", resultPrice: null, interests: [], widen: false });
    const x: OutcomeInput = { meta: false, google: true, currency: "USD", goal: "traffic", budget: 3, budgetType: "daily", start: "", end: "", price: 0, age: false, gender: false, languages: false, devices: false, hours: false, placements: false, interests: false, audience: false, widen: false };
    expect(adOutcome(x).some((l) => l.tone === "warn" && l.text.includes("$5"))).toBe(true);
    expect(adOutcome({ ...x, budget: 20 }).some((l) => l.tone === "warn")).toBe(false);
  });
});

describe("Google Business Profile: publishing", () => {
  it("a photo goes to the gallery first, then into a post, and is not added twice", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ name: `${LOC}/media/m1`, googleUrl: "https://g.example/1" })).mockResolvedValueOnce(json({ name: `${LOC}/localPosts/p1`, searchUrl: "https://g.example/p", state: "LIVE" }));
    const o = cleanOptions("google_business", { googleCategory: "AT_WORK", googleButton: "BOOK", googleLink: "coolair.example/book" });
    const one = await publishGoogleBusiness(post({ options: o, fetch: f }));
    expect(one).toMatchObject({ done: false, state: { media: `${LOC}/media/m1` } });
    expect(sent(f, 0)).toEqual({ mediaFormat: "PHOTO", locationAssociation: { category: "AT_WORK" }, sourceUrl: "https://p.example/f/a.jpg?for=google" });
    const two = await publishGoogleBusiness(post({ options: o, fetch: f, state: one.state }));
    expect(f).toHaveBeenCalledTimes(2);
    expect(sent(f, 1)).toMatchObject({ topicType: "STANDARD", summary: "New AC in Glendale", callToAction: { actionType: "BOOK", url: "https://coolair.example/book" } });
    expect(two).toMatchObject({ done: true, externalId: `${LOC}/media/m1`, url: "https://g.example/p" });
  });

  it("a video goes to the gallery only", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ name: `${LOC}/media/v1` }));
    expect(await publishGoogleBusiness(post({ media: [media("video")], fetch: f }))).toMatchObject({ done: true, externalId: `${LOC}/media/v1` });
    expect(sent(f, 0)).toMatchObject({ mediaFormat: "VIDEO", sourceUrl: "https://p.example/f/a.jpg" });
  });

  it("says what Google would refuse", () => {
    const v = { kind: "video" as const, size_bytes: 1000, width: 1920, height: 1080, duration_sec: 45 };
    expect(fileProblem("google_business", v)).toMatch(/30 seconds/);
    expect(fileProblem("google_business", { ...v, duration_sec: 30.4 })).toBeNull();
    expect(fileProblem("google_business", { ...v, duration_sec: 10, size_bytes: 80 * 1024 * 1024 })).toMatch(/75 MB/);
    expect(fileProblem("youtube", v)).toBeNull();
    expect(postLanguage("Ремонт")).toBe("ru");
  });

  it("no approval from Google: one plain sentence", async () => {
    const f = vi.fn().mockImplementation(async () => json({ error: { message: "Quota exceeded for quota metric 'Requests' and limit '0'", status: "RESOURCE_EXHAUSTED", details: [{ metadata: { quota_limit_value: "0" } }] } }, 429));
    await expect(publishGoogleBusiness(post({ fetch: f }))).rejects.toThrow(GBP_NOT_OPEN);
    await expect(discoverBusinessLocations(f, "a", "r")).rejects.toThrow(GBP_NOT_OPEN);
  });
});

describe("Google Business Profile: the profile", () => {
  const acc = { external_id: LOC, token: "tok" };
  const empty: BusinessProfile = { title: "Cool Air", description: "", website: "", phone: "", periods: [], specialDays: 0, mainCategory: "", moreCategories: 0, services: 0, hasPlace: false, open: true, mapsUrl: null, reviewUrl: null, photos: 0, videos: 0, lastPostAt: null, postsKnown: true, reviews: [], rating: null, reviewCount: 0 };

  it("finds what is missing; a part Google did not send is not blamed on the owner", () => {
    expect(profileChecks(empty).filter((c) => c.state === "fix")).toHaveLength(10);
    expect(profileChecks({ ...empty, photos: null, reviews: null, postsKnown: false }).filter((c) => c.state === "unknown").map((c) => c.id)).toEqual(["photos", "post", "reviews"]);
  });

  it("hours: simple days both ways, breaks are left to Google", () => {
    const p = [{ openDay: "MONDAY", openTime: { hours: 8 }, closeDay: "MONDAY", closeTime: { hours: 17, minutes: 30 } }];
    const days = simpleHours(p)!;
    expect(days[0]).toEqual({ day: "MONDAY", closed: false, open: "08:00", close: "17:30" });
    expect(days[1]!.closed).toBe(true);
    expect(periodsFrom(days)).toEqual({ ok: true, value: [{ openDay: "MONDAY", openTime: { hours: 8, minutes: 0 }, closeDay: "MONDAY", closeTime: { hours: 17, minutes: 30 } }] });
    expect(simpleHours([...p, ...p])).toBeNull();
    expect(periodsFrom([{ ...days[0]!, open: "19:00" }]).ok).toBe(false);
  });

  it("reads the page even when one part fails; sends only what changed; answers only own reviews", async () => {
    const f = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/locations/22?readMask")) return json({ title: "Cool Air", profile: { description: "AC" }, phoneNumbers: { primaryPhone: "555" } });
      if (url.includes("/media")) return json({ error: { message: "x" } }, 500);
      if (url.includes("/reviews")) return json({ averageRating: 4.5, totalReviewCount: 2, reviews: [{ name: `${LOC}/reviews/r1`, starRating: "TWO", comment: "Late" }] });
      return json({});
    });
    expect(await loadBusinessProfile(f, acc)).toMatchObject({ description: "AC", phone: "555", photos: null, rating: 4.5, reviews: [{ stars: 2, reply: null }] });

    const w = vi.fn().mockImplementation(async () => json({}));
    expect(await updateBusinessProfile(w, acc, {})).toBe(false);
    await updateBusinessProfile(w, acc, { website: "https://coolair.example" });
    expect(String(w.mock.calls[0]![0])).toContain("updateMask=websiteUri");
    expect(sent(w, 0)).toEqual({ websiteUri: "https://coolair.example" });
    await replyToReview(w, acc, `${LOC}/reviews/r1`, " Thank you ");
    expect(sent(w, 1)).toEqual({ comment: "Thank you" });
    await expect(replyToReview(w, acc, "accounts/11/locations/99/reviews/r1", "x")).rejects.toThrow(/choose a review/);
  });
});
