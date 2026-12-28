import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  DEFAULT_TARGETING,
  googleChannels,
  metaPlacementFields,
  parseTargeting,
  targetingFromStored,
  targetingProblems,
  tiktokAgeGroups,
  tiktokPlacements,
  type Targeting,
  type TargetingForm,
} from "@/lib/studio/targeting";
import { metaGeo, metaTargeting, pickPlace, buildMetaCampaign } from "@/server/studio/meta";
import { tiktokTargeting } from "@/server/studio/tiktokAds";
import { demandGenOperations, googleTargetIds } from "@/server/studio/google";
import type { CampaignJob, StudioMedia } from "@/server/studio/types";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const APP = { appId: "1", appSecret: "s", apiVersion: "v27.0", redirectUri: "https://x.example/cb" };
const form = (over: Partial<TargetingForm> = {}): TargetingForm => ({
  area: "la_radius", places: "", radius: "15", ageMin: "18", ageMax: "65", gender: "all", languages: [], devices: "all", placementMode: "auto", placements: [], ...over,
});
const custom = (over: Partial<Targeting> = {}): Targeting => ({ ...DEFAULT_TARGETING, area: "custom", places: [{ q: "Los Angeles, CA" }, { q: "90028" }], ...over });

describe("Ad settings: reading the form", () => {
  it("defaults work without opening More", () => {
    expect(parseTargeting(form())).toEqual({ ok: true, value: DEFAULT_TARGETING });
  });
  it("typed places: one per line, duplicates dropped; needed for Other places", () => {
    const r = parseTargeting(form({ area: "custom", places: "Los Angeles, CA\n 90028 \n\n90028;Nevada" }));
    expect(r.ok && r.value.places).toEqual([{ q: "Los Angeles, CA" }, { q: "90028" }, { q: "Nevada" }]);
    expect(parseTargeting(form({ area: "custom", places: " " }))).toMatchObject({ ok: false });
    expect(parseTargeting(form({ area: "mars" }))).toMatchObject({ ok: false });
  });
  it("age range, gender, languages, devices, placements", () => {
    const r = parseTargeting(form({ ageMin: "25", ageMax: "44", gender: "female", languages: ["en", "es", "xx"], devices: "mobile", placementMode: "choose", placements: ["ig_reels", "nope"] }));
    expect(r).toEqual({ ok: true, value: { ...DEFAULT_TARGETING, ageMin: 25, ageMax: 44, gender: "female", languages: ["en", "es"], devices: "mobile", placements: ["ig_reels"] } });
    expect(parseTargeting(form({ ageMin: "50", ageMax: "30" }))).toMatchObject({ ok: false });
    expect(parseTargeting(form({ ageMin: "10" }))).toMatchObject({ ok: false });
    expect(parseTargeting(form({ placementMode: "choose", placements: [] }))).toMatchObject({ ok: false });
  });
  it("campaigns saved before these settings keep their area", () => {
    expect(targetingFromStored({ id: "california", radius_miles: 20 }, null)).toMatchObject({ area: "california", radiusMiles: 20, ageMin: 18 });
  });
  it("says what a platform cannot do", () => {
    expect(targetingProblems("google_ads", "Google Ads", DEFAULT_TARGETING, "daily", "video", "video_views")[0]).toMatch(/not available/);
    expect(targetingProblems("meta_ads", "Meta", DEFAULT_TARGETING, "daily", "image", "video_views")[0]).toMatch(/need a video/);
    expect(targetingProblems("tiktok_ads", "TikTok", { ...DEFAULT_TARGETING, devices: "desktop" }, "daily", "video", "traffic")[0]).toMatch(/phones only/);
    expect(targetingProblems("google_ads", "Google Ads", DEFAULT_TARGETING, "total", "image", "conversions")).toEqual([]);
    expect(targetingProblems("google_ads", "Google Ads", { ...DEFAULT_TARGETING, ageMin: 16 }, "daily", "image", "traffic")[0]).toMatch(/only from 18/);
    expect(targetingProblems("meta_ads", "Meta", DEFAULT_TARGETING, "total", "video", "video_views")).toEqual([]);
  });
});

describe("Ad settings: platform fields", () => {
  it("Meta placements add the feed that Stories, Marketplace and partner apps need", () => {
    expect(metaPlacementFields([], "all")).toEqual({});
    expect(metaPlacementFields(["fb_stories", "ig_reels"], "mobile")).toEqual({
      device_platforms: ["mobile"], publisher_platforms: ["facebook", "instagram"], facebook_positions: ["story", "feed"], instagram_positions: ["reels"],
    });
    expect(metaPlacementFields(["threads", "audience_network"], "all")).toMatchObject({
      publisher_platforms: ["facebook", "instagram", "threads", "audience_network"], threads_positions: ["threads_stream"], instagram_positions: ["stream"],
    });
  });
  it("TikTok ages, placements; Google channels", () => {
    expect(tiktokAgeGroups(18, 65)).toBeNull();
    expect(tiktokAgeGroups(25, 44)).toEqual(["AGE_25_34", "AGE_35_44"]);
    expect(tiktokAgeGroups(30, 65)).toEqual(["AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_100"]);
    expect(tiktokPlacements(["ig_feed"])).toBeNull();
    expect(tiktokPlacements(["tiktok", "pangle"])).toEqual(["PLACEMENT_TIKTOK", "PLACEMENT_PANGLE"]);
    expect(googleChannels([])).toBeNull();
    expect(googleChannels(["yt_shorts", "gmail"])).toEqual({ youtubeInStream: false, youtubeInFeed: false, youtubeShorts: true, discover: false, gmail: true, display: false, maps: false });
  });
  it("Meta finds typed places with its own search: city with the state hint, ZIP", async () => {
    expect(pickPlace([{ name: "Los Angeles", region: "Texas", key: "1" }, { name: "Los Angeles", region: "California", key: "2" }], "Los Angeles, Cali")).toMatchObject({ key: "2" });
    const f = vi.fn()
      .mockResolvedValueOnce(json({ data: [{ key: "2420379", name: "Los Angeles", type: "city", region: "California", country_code: "US" }] }))
      .mockResolvedValueOnce(json({ data: [{ key: "US:90028", name: "90028", type: "zip" }] }));
    const geo = await metaGeo(f, APP, "tok", custom({ radiusMiles: 5 }));
    expect(geo).toEqual({ cities: [{ key: "2420379", radius: 10, distance_unit: "mile" }], zips: [{ key: "US:90028" }] });
    expect(new URL(String(f.mock.calls[1]![0])).searchParams.get("location_types")).toBe('["zip"]');
  });
  it("Meta targeting: age, gender, languages by name, devices", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ data: [{ key: 1001, name: "English (All)" }, { key: 6, name: "English (US)" }] }));
    const t = await metaTargeting(f, APP, "tok", { ...DEFAULT_TARGETING, ageMin: 25, ageMax: 54, gender: "male", languages: ["en"], devices: "desktop" });
    expect(t).toMatchObject({ age_min: 25, age_max: 54, genders: [1], locales: [1001], device_platforms: ["desktop"], geo_locations: { custom_locations: [{ radius: 15 }] } });
  });
  it("TikTok targeting: typed places via targeting search, ZIP ids apart", async () => {
    const ok = (data: unknown) => json({ code: 0, data });
    const f = vi.fn()
      .mockResolvedValueOnce(ok({ languages: [{ code: "en" }] }))
      .mockResolvedValueOnce(ok({ targeting_tag_list: [{ name: "Los Angeles", geo: { geo_id: "5368361", geo_type: "CITY", description: "California, US" } }] }))
      .mockResolvedValueOnce(ok({ targeting_tag_list: [{ name: "90028", geo: { geo_id: "z90028", geo_type: "ZIP_CODE" } }] }));
    const t = await tiktokTargeting(f, "tok", "700", "TRAFFIC", custom({ languages: ["en", "hy"], gender: "female", ageMin: 25, ageMax: 34 }));
    expect(t).toEqual({
      placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"], location_ids: ["5368361"], zipcode_ids: ["z90028"],
      age_groups: ["AGE_25_34"], gender: "GENDER_FEMALE", languages: ["en"],
    });
    expect(JSON.parse(String((f.mock.calls[2]![1] as RequestInit).body))).toMatchObject({ search_type: "FUZZY_SEARCH", keywords: ["90028"], geo_types: ["ZIP_CODE"], region_codes: ["US"] });
  });
  it("Google: a city with its state is a circle, other places via suggestions, languages via the language list", async () => {
    const cfg = { apiVersion: "v22", developerToken: "dev", loginCustomerId: "" };
    const f = vi.fn()
      .mockResolvedValueOnce(json({ geoTargetConstantSuggestions: [{ geoTargetConstant: { resourceName: "geoTargetConstants/9031000", status: "ENABLED" } }] }))
      .mockResolvedValueOnce(json({ results: [{ languageConstant: { resourceName: "languageConstants/1000" } }] }));
    const ids = await googleTargetIds(f, cfg as never, "acc", "123", custom({ languages: ["en"] }));
    expect(ids).toEqual({ places: ["geoTargetConstants/9031000"], circles: [{ lat: expect.closeTo(34.05, 0), lng: expect.closeTo(-118.24, 0), miles: expect.any(Number) }], languages: ["languageConstants/1000"] });
    const vid: StudioMedia = { id: "11111111-1111-4111-8111-111111111111", kind: "video", file_name: "v.mp4", mime: "video/mp4", size_bytes: 1, width: 1080, height: 1920, duration_seconds: 10, url: "https://f.example/v" } as unknown as StudioMedia;
    const job = {
      account: { id: "a", platform: "google_ads", external_id: "123", name: "G", details: {}, token: "acc" },
      campaign: {
        id: "99999999-9999-4999-8999-999999999999", name: "AC", goal: "traffic", businessName: "Cool Air", headline: "H", primaryText: "T", linkUrl: "https://coolair.example/",
        phone: null, dailyBudget: 25, currency: "USD", startAt: new Date(), endAt: null, targeting: custom({ placements: ["yt_shorts"] }), budgetType: "daily",
      },
      media: [vid], logo: null, youtubeIds: { [vid.id]: "yt1" }, state: {}, readFile: async () => Buffer.from(""),
    } as CampaignJob;
    const ops = demandGenOperations(job, { logo: "TE9HTw==" }, ids) as Record<string, { create: Record<string, unknown> }>[];
    expect(ops.find((o) => o.adGroupOperation)!.adGroupOperation!.create).toMatchObject({ demandGenAdGroupSettings: { channelControls: { selectedChannels: { youtubeShorts: true, gmail: false } } } });
    // Google takes a radius only on the campaign, so all of it stands there.
    expect(ops.filter((o) => o.campaignCriterionOperation).map((o) => o.campaignCriterionOperation!.create)).toEqual([
      { campaign: "customers/123/campaigns/-2", location: { geoTargetConstant: "geoTargetConstants/9031000" } },
      { campaign: "customers/123/campaigns/-2", proximity: { geoPoint: { latitudeInMicroDegrees: expect.any(Number), longitudeInMicroDegrees: expect.any(Number) }, radius: ids.circles![0]!.miles, radiusUnits: "MILES" } },
      { campaign: "customers/123/campaigns/-2", language: { languageConstant: "languageConstants/1000" } },
    ]);
    expect(ops.some((o) => o.adGroupCriterionOperation || o.audienceOperation)).toBe(false);
  });
  it("Meta video views with a budget for the whole period", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ id: "cmp" })).mockResolvedValueOnce(json({ id: "set" })).mockResolvedValueOnce(json({ id: "cre" })).mockResolvedValueOnce(json({ id: "ad" }));
    const vid = { id: "v", kind: "video", file_name: "v.mp4", url: "https://f.example/v" } as unknown as StudioMedia;
    await buildMetaCampaign(APP, {
      account: { id: "a", platform: "meta_ads", external_id: "act_9", name: "Ads", details: { page_id: "555" }, token: "tok" },
      campaign: {
        id: "c", name: "AC", goal: "video_views", businessName: "B", headline: "H", primaryText: "T", linkUrl: "https://coolair.example/", phone: null, dailyBudget: 300, currency: "USD",
        startAt: new Date("2026-12-20T08:00:00Z"), endAt: new Date("2026-12-31T07:59:00Z"), targeting: DEFAULT_TARGETING, budgetType: "total",
      },
      media: [vid], logo: null, youtubeIds: {}, state: { video_id: "mv", thumbnail: "https://t.example/1.jpg" }, fetch: f, readFile: async () => Buffer.from(""),
    } as CampaignJob);
    const b = (i: number) => Object.fromEntries(new URLSearchParams(String((f.mock.calls[i]![1] as RequestInit).body ?? "")));
    const parsed = (i: number) => { try { return JSON.parse(String((f.mock.calls[i]![1] as RequestInit).body)); } catch { return b(i); } };
    expect(parsed(0)).toMatchObject({ objective: "OUTCOME_AWARENESS" });
    expect(parsed(1)).toMatchObject({ optimization_goal: "THRUPLAY", lifetime_budget: "30000", promoted_object: { page_id: "555" } });
    expect(parsed(1).daily_budget).toBeUndefined();
    expect(parsed(1).destination_type).toBeUndefined();
  });
});

describe("Place form: variants, channel gear, show time", () => {
  it("finds each ad account's variants and a channel's gear fields", async () => {
    const { variantIndexes, optionsFromForm, vName, optName } = await import("@/lib/studio/placeForm");
    const keys = [vName("acc", 0, "budget"), vName("acc", 3, "budget"), vName("acc", 3, "goal"), vName("other", 1, "budget"), "caption"];
    expect(variantIndexes(keys, "acc")).toEqual([0, 3]);
    const fd = new FormData();
    fd.set(optName("yt", "privacy"), "unlisted");
    fd.set(optName("yt", "tags"), "hvac, ac");
    fd.set("caption", "x");
    expect(optionsFromForm(fd, [...fd.keys()], "yt")).toEqual({ privacy: "unlisted", tags: "hvac, ac" });
  });
  it("keeps only the gear fields a platform uses", async () => {
    const { cleanOptions, tagList } = await import("@/lib/studio/postOptions");
    expect(cleanOptions("youtube", { privacy: "unlisted", playlist: "PL_abc-1", tags: "a, b", category: "27", madeForKids: "on", tiktokPrivacy: "SELF_ONLY", caption: " " })).toEqual({
      privacy: "unlisted", playlist: "PL_abc-1", tags: "a, b", category: "27", madeForKids: true,
    });
    expect(cleanOptions("tiktok", { _seen: "1", allowComments: "on", tiktokPrivacy: "FOLLOWER_OF_CREATOR" })).toEqual({
      tiktokPrivacy: "FOLLOWER_OF_CREATOR", allowComments: true, allowDuet: false, allowStitch: false,
    });
    expect(cleanOptions("facebook_page", { privacy: "private", caption: "Own" })).toEqual({ caption: "Own" });
    expect(tagList(" a, ,b<x> ")).toEqual(["a", "bx"]);
  });
  it("show time for each platform", async () => {
    const { metaSchedule, tiktokDayparting, googleSchedule } = await import("@/lib/studio/targeting");
    const s = { days: [1, 2], fromHour: 8, toHour: 10 };
    expect(metaSchedule(s)).toEqual([{ start_minute: 480, end_minute: 600, days: [1, 2], timezone_type: "ADVERTISER" }]);
    const dp = tiktokDayparting(s);
    expect(dp).toHaveLength(336);
    expect(dp.slice(16, 20)).toBe("1111"); // Monday 08:00–10:00
    expect(dp.slice(48 + 16, 48 + 20)).toBe("1111"); // Tuesday
    expect(dp.slice(96, 144)).toBe("0".repeat(48)); // Wednesday off
    expect(googleSchedule(s)[0]).toEqual({ dayOfWeek: "MONDAY", startHour: 8, startMinute: "ZERO", endHour: 10, endMinute: "ZERO" });
    expect(parseTargeting(form({ scheduleMode: "hours", days: ["1", "5"], fromHour: "9", toHour: "17" }))).toMatchObject({ ok: true, value: { schedule: { days: [1, 5], fromHour: 9, toHour: 17 } } });
    expect(parseTargeting(form({ scheduleMode: "hours", days: [], fromHour: "9", toHour: "17" }))).toMatchObject({ ok: false });
    expect(targetingProblems("meta_ads", "Meta", { ...DEFAULT_TARGETING, schedule: s }, "daily", "image", "traffic")[0]).toMatch(/whole period/);
  });
  it("TikTok privacy: the chosen one when TikTok allows it", async () => {
    const { choosePrivacy } = await import("@/server/studio/tiktok");
    expect(choosePrivacy(["PUBLIC_TO_EVERYONE", "SELF_ONLY"], true, "SELF_ONLY")).toBe("SELF_ONLY");
    expect(choosePrivacy(["PUBLIC_TO_EVERYONE"], true, "MUTUAL_FOLLOW_FRIENDS")).toBe("PUBLIC_TO_EVERYONE");
    expect(choosePrivacy(["PUBLIC_TO_EVERYONE"], false, "PUBLIC_TO_EVERYONE")).toBe("SELF_ONLY");
  });
});
