import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AD_OPTIONS, metaAdProblem, parseAdOptions, type AdOptions, type AdOptionsForm } from "@/lib/studio/adOptions";
import { adDefaultsFrom, vName } from "@/lib/studio/placeForm";
import { DEFAULT_TARGETING, META_ONLY, metaPlacementFields, parseTargeting, placementMode, type Targeting } from "@/lib/studio/targeting";
import { variantSettings } from "@/lib/studio/variantForm";
import { buildMetaCampaign, metaAudienceSize, metaCampaignStats, metaChoices, metaTargeting, metaUrlTags, searchMetaInterests } from "@/server/studio/meta";
import type { CampaignJob } from "@/server/studio/types";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const APP = { appId: "1", appSecret: "s", apiVersion: "v27.0", redirectUri: "https://x.example/cb" };
const opt = (over: Partial<AdOptions> = {}): AdOptions => ({ ...DEFAULT_AD_OPTIONS, ...over });
const form = (over: Partial<AdOptionsForm> = {}): AdOptionsForm => ({
  pixel: "", event: "", messageTo: "", button: "", resultPrice: "", category: "", interests: [], include: [], exclude: [], excludePlaces: "", widen: "", ...over,
});
const at = (over: Partial<Targeting> = {}): Targeting => ({ ...DEFAULT_TARGETING, ...over });

/** Runs a build from the campaign step on; answers every step with an id. */
async function build(campaign: Partial<CampaignJob["campaign"]>, state: Record<string, unknown> = { image_hash: "h" }) {
  const sent: Record<string, Record<string, never>> = {};
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const what = new URL(url).pathname.split("/").pop()!;
    if (init?.method === "POST") sent[what] = JSON.parse(String(init.body));
    return json(what === "search" ? { data: [{ type: "city", key: "77", name: "San Diego", region: "California", country_code: "US" }] } : { id: what });
  });
  await buildMetaCampaign(APP, {
    account: { id: "a", platform: "meta_ads", external_id: "act_9", name: "Ads", details: { page_id: "555", instagram_id: "777" }, token: "tok" },
    campaign: {
      id: "c", name: "AC", goal: "traffic", businessName: "B", headline: "H", primaryText: "T", linkUrl: "https://coolair.example/", phone: null, dailyBudget: 20, currency: "USD",
      startAt: new Date("2026-12-28T08:00:00Z"), endAt: null, targeting: DEFAULT_TARGETING, budgetType: "daily", ...campaign,
    },
    media: [{ id: "m", kind: "image", file_name: "a.jpg", url: "https://f.example/a" }], logo: null, youtubeIds: {}, state, fetch: f, readFile: async () => Buffer.from(""),
  } as unknown as CampaignJob);
  return sent as Record<string, Record<string, unknown>>;
}

describe("Meta ad settings: the form", () => {
  it("an untouched form gives the defaults", () => {
    expect(parseAdOptions(form())).toEqual({ ok: true, value: DEFAULT_AD_OPTIONS });
    expect(adDefaultsFrom({ goal: "traffic" }).options).toEqual(DEFAULT_AD_OPTIONS);
  });
  it("keeps only real ids and known values", () => {
    const r = parseAdOptions(form({
      pixel: "12x", event: "toString", button: "SIGN_UP", resultPrice: "4,5", category: "nope", widen: "1", excludePlaces: "San Diego, CA\n\n93535",
      interests: ['{"id":"6003","name":"Construction"}', '{"id":"6003","name":"again"}', '{"id":"<b>"}', "junk"],
    }));
    expect(r).toEqual({ ok: true, value: opt({ button: "SIGN_UP", resultPrice: 4.5, widen: true, excludePlaces: ["San Diego, CA", "93535"], interests: [{ id: "6003", name: "again" }] }) });
    expect(parseAdOptions(form({ resultPrice: "-1" }))).toMatchObject({ ok: false });
  });
  it("one variant's fields do not mix with another's", () => {
    const f = new FormData();
    f.set(vName("acc", 0, "area"), "california");
    f.set(vName("acc", 1, "area"), "united_states");
    f.set(vName("acc", 1, "placement_mode"), "instagram");
    f.append(vName("acc", 1, "interest"), '{"id":"5","name":"Tools"}');
    expect(variantSettings(f, "acc", 0)).toMatchObject({ ok: true, value: { targeting: { area: "california", placements: [] }, options: { interests: [] } } });
    expect(variantSettings(f, "acc", 1)).toMatchObject({ ok: true, value: { targeting: { area: "united_states", placements: META_ONLY.instagram }, options: { interests: [{ id: "5" }] } } });
  });
  it("only Facebook / only Instagram are remembered as such", () => {
    expect([placementMode([]), placementMode(META_ONLY.facebook), placementMode([...META_ONLY.instagram].reverse()), placementMode(["ig_feed"])]).toEqual(["auto", "facebook", "instagram", "choose"]);
    expect(metaPlacementFields(META_ONLY.instagram, "all")).toEqual({ publisher_platforms: ["instagram"], instagram_positions: ["stream", "story", "reels"] });
  });
  it("placements Meta has removed are dropped, also from saved settings", () => {
    const r = parseTargeting({ area: "la_radius", places: "", radius: "", ageMin: "", ageMax: "", gender: "", languages: [], devices: "", placementMode: "choose", placements: ["ig_explore", "messenger", "ig_feed"] });
    expect(r).toMatchObject({ ok: true, value: { placements: ["ig_feed"] } });
    expect(metaPlacementFields(["ig_explore" as never], "all")).toEqual({});
  });
  it("says beforehand what Meta would refuse", () => {
    const ig = { hasInstagram: true };
    expect(metaAdProblem("traffic", opt(), at(), ig)).toBeNull();
    expect(metaAdProblem("conversions", opt(), at(), ig)).toMatch(/pixel/);
    expect(metaAdProblem("messages", opt({ messageTo: "instagram" }), at(), { hasInstagram: false })).toMatch(/No Instagram/);
    expect(metaAdProblem("messages", opt({ messageTo: "instagram" }), at({ placements: META_ONLY.facebook }), ig)).toMatch(/appear on Instagram/);
    expect(metaAdProblem("calls", opt(), at({ ageMin: 16 }), ig)).toMatch(/18/);
    expect(metaAdProblem("awareness", opt({ resultPrice: 3 }), at(), ig)).toMatch(/price limit/);
    expect(metaAdProblem("traffic", opt({ category: "EMPLOYMENT" }), at({ ageMin: 25 }), ig)).toMatch(/18–65/);
    expect(metaAdProblem("traffic", opt({ category: "EMPLOYMENT" }), at(), ig)).toBeNull();
  });
});

describe("Meta ad settings: what is sent to Meta", () => {
  it("interests, own audiences and excluded places; followed exactly", async () => {
    const f = vi.fn(async () => json({ data: [{ type: "city", key: "77", name: "San Diego", region: "California", country_code: "US" }] }));
    const t = await metaTargeting(f, APP, "tok", at({ ageMin: 28, ageMax: 50 }), opt({ interests: [{ id: "5", name: "Tools" }], include: [{ id: "1", name: "Visitors" }], exclude: [{ id: "2", name: "Buyers" }], excludePlaces: ["San Diego, CA"] }));
    expect(t).toMatchObject({
      age_min: 28, age_max: 50, flexible_spec: [{ interests: [{ id: "5", name: "Tools" }] }], custom_audiences: [{ id: "1" }], excluded_custom_audiences: [{ id: "2" }],
      excluded_geo_locations: { cities: [{ key: "77", radius: 10, distance_unit: "mile" }] }, targeting_automation: { advantage_audience: 0 },
    });
  });
  it("as a hint: the ages become a suggestion inside Meta's limits", async () => {
    const t = await metaTargeting(vi.fn(), APP, "tok", at({ ageMin: 30, ageMax: 50 }), opt({ widen: true }));
    expect(t).toMatchObject({ age_min: 25, age_max: 65, age_range: [30, 50], targeting_automation: { advantage_audience: 1 } });
  });
  it("sign-ups count as leads, purchases as sales, both through the pixel", async () => {
    const buy = await build({ goal: "conversions", options: opt({ pixelId: "42" }) });
    expect(buy.campaigns).toMatchObject({ objective: "OUTCOME_SALES" });
    expect(buy.adsets).toMatchObject({ optimization_goal: "OFFSITE_CONVERSIONS", destination_type: "WEBSITE", promoted_object: { pixel_id: "42", custom_event_type: "PURCHASE" } });
    const signUp = await build({ goal: "conversions", options: opt({ pixelId: "42", event: "COMPLETE_REGISTRATION", button: "SIGN_UP" }) });
    expect(signUp.campaigns).toMatchObject({ objective: "OUTCOME_LEADS" });
    expect(signUp.adcreatives).toMatchObject({ object_story_spec: { link_data: { call_to_action: { type: "SIGN_UP", value: { link: "https://coolair.example/" } } } } });
  });
  it("messages open Messenger or Instagram, without a website", async () => {
    const m = await build({ goal: "messages", linkUrl: null, options: opt() });
    expect(m.adsets).toMatchObject({ optimization_goal: "CONVERSATIONS", destination_type: "MESSENGER", promoted_object: { page_id: "555" } });
    expect(m.adcreatives).toMatchObject({ object_story_spec: { link_data: { call_to_action: { type: "MESSAGE_PAGE", value: { app_destination: "MESSENGER" } } } } });
    expect(m.adcreatives!.url_tags).toBeUndefined();
    const i = await build({ goal: "messages", linkUrl: null, options: opt({ messageTo: "instagram" }) });
    expect(i.adsets).toMatchObject({ destination_type: "INSTAGRAM_DIRECT" });
    expect(i.adcreatives).toMatchObject({ object_story_spec: { link_data: { call_to_action: { type: "INSTAGRAM_MESSAGE", value: { app_destination: "INSTAGRAM_DIRECT" } } } } });
  });
  it("price limit and legal category", async () => {
    const r = await build({ options: opt({ resultPrice: 1.25, category: "FINANCIAL_PRODUCTS_SERVICES" }) });
    expect(r.campaigns).toMatchObject({ special_ad_categories: ["FINANCIAL_PRODUCTS_SERVICES"], special_ad_category_country: ["US"] });
    expect(r.adsets).toMatchObject({ bid_strategy: "COST_CAP", bid_amount: 125, daily_budget: "2000" });
  });
  it("the link is tagged for website analytics unless it already is", async () => {
    expect(metaUrlTags("https://a.example/?utm_source=x", false)).toBeUndefined();
    expect(metaUrlTags("https://a.example/", true)).toContain("utm_source=instagram&utm_medium=paid_social");
    expect((await build({})).adcreatives).toMatchObject({ url_tags: expect.stringContaining("utm_source={{site_source_name}}&utm_medium=paid_social") });
  });
});

describe("Meta: lists for the form and live numbers", () => {
  const acc = { external_id: "act_9", token: "tok", details: {} };
  it("pixels and audiences; one refused list does not hide the other", async () => {
    const f = vi.fn(async (u: string) => (u.includes("adspixels") ? json({ data: [{ id: "42", name: "Site", last_fired_time: "2026-12-20T00:00:00+0000" }] }) : json({ error: { code: 200, message: "terms not accepted" } }, 403)));
    expect(await metaChoices(f, APP, acc)).toEqual({ pixels: [{ id: "42", name: "Site", firedAt: "2026-12-20T00:00:00+0000" }], audiences: [], viewPrice: null, leads: { allowed: false, terms: null } });
    await expect(metaChoices(vi.fn(async () => json({ error: { code: 190 } }, 400)), APP, acc)).rejects.toMatchObject({ kind: "auth" });
  });
  it("interests by word", async () => {
    const f = vi.fn(async (_url: string) => json({ data: [{ id: "6003", name: "Строительство", path: ["Interests", "Construction", "Строительство"] }, { name: "no id" }] }));
    expect(await searchMetaInterests(f, APP, "tok", "стро", "ru_RU")).toEqual([{ id: "6003", name: "Строительство", path: "Interests › Construction" }]);
    expect(new URL(f.mock.calls[0]![0]).searchParams.get("locale")).toBe("ru_RU");
  });
  it("audience size; -1 means Meta gives no number", async () => {
    expect(await metaAudienceSize(vi.fn(async () => json({ data: { users_lower_bound: 1000, users_upper_bound: 2000 } })), APP, acc, at(), opt())).toEqual({ from: 1000, to: 2000 });
    expect(await metaAudienceSize(vi.fn(async () => json({ data: { users_lower_bound: -1, users_upper_bound: -1 } })), APP, acc, at(), opt())).toBeNull();
  });
  it("counts the goal's own result once, and shows why Meta rejected an ad", async () => {
    const f = vi.fn(async (u: string) => u.includes("/insights")
      ? json({ data: [{ spend: "30.5", impressions: "900", reach: "700", inline_link_clicks: "12", actions: [{ action_type: "purchase", value: "9" }, { action_type: "offsite_conversion.fb_pixel_purchase", value: "3" }] }] })
      : json({ effective_status: "DISAPPROVED", ad_review_feedback: { global: { "Personal attributes": "Rewrite the text." } } }));
    expect(await metaCampaignStats(f, APP, "tok", { campaign: "c", ad: "a" }, "conversions", "PURCHASE")).toEqual({
      spend: 30.5, impressions: 900, reach: 700, clicks: 12, results: 3, review: "rejected", reason: "Personal attributes: Rewrite the text.",
    });
    const empty = await metaCampaignStats(vi.fn(async () => json({ data: [] })), APP, "tok", { campaign: "c", ad: null }, "traffic", "PURCHASE");
    expect(empty).toMatchObject({ spend: 0, impressions: 0, results: null, review: null });
  });
});
