import { createHmac } from "node:crypto";
import { DEFAULT_TARGETING } from "@/lib/studio/targeting";
import { describe, expect, it, vi } from "vitest";
import { mediaProblem } from "@/lib/studio/platforms";
import { fileLink, fileLinkToken, verifyFileLinkToken } from "@/server/studio/fileLink";
import { buildMetaCampaign, discoverMetaAccounts, exchangeMetaStudioCode, grantedMetaPermissions, metaStudioDialogUrl, minorUnits, publishFacebookPage, publishInstagram, splitByPermission, switchMetaCampaign } from "@/server/studio/meta";
import { choosePrivacy, publishTikTok, tiktokChunks, tiktokDialogUrl } from "@/server/studio/tiktok";
import sharp from "sharp";
import { forInstagram } from "@/server/studio/pictures";
import { buildTikTokCampaign, tiktokTime } from "@/server/studio/tiktokAds";
import { buildGoogleCampaign, demandGenOperations, imageSlot, publishYouTube } from "@/server/studio/google";
import type { CampaignJob, PublishJob, StudioMedia } from "@/server/studio/types";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const APP = { appId: "123", appSecret: "app-secret", apiVersion: "v27.0", redirectUri: "https://app.example/api/oauth/meta/callback" };
const KEY = Buffer.alloc(32, 7).toString("base64");
const img = (id = "11111111-1111-4111-8111-111111111111", over: Partial<StudioMedia> = {}): StudioMedia => ({
  id, kind: "image", mime: "image/jpeg", size_bytes: 1000, file_name: "a.jpg", storage_path: `c/${id}/a.jpg`, width: 1080, height: 1080, url: `https://app.example/f/${id}`, ...over,
});
const vid = (over: Partial<StudioMedia> = {}): StudioMedia => img("22222222-2222-4222-8222-222222222222", { kind: "video", mime: "video/mp4", file_name: "v.mp4", size_bytes: 5000, ...over });
const body = (f: ReturnType<typeof vi.fn>, i: number) => JSON.parse(String((f.mock.calls[i]![1] as RequestInit).body));
const path = (f: ReturnType<typeof vi.fn>, i: number) => new URL(String(f.mock.calls[i]![0])).pathname;
const pub = (over: Partial<PublishJob>): PublishJob => ({
  account: { id: "a", platform: "facebook_page", external_id: "555", name: "Page", details: {}, token: "page-token" },
  media: [img()], caption: "Hello", title: "", state: {}, readFile: async () => Buffer.from("x"), ...over,
});

describe("Ad Studio: what each platform takes", () => {
  it("checks files against the platform before anything is sent", () => {
    expect(mediaProblem("youtube", ["image"])).toMatch(/videos only/);
    expect(mediaProblem("facebook_page", ["video", "video"])).toMatch(/one video/);
    expect(mediaProblem("facebook_page", ["video", "image"])).toMatch(/separately/);
    expect(mediaProblem("instagram", ["video", "image"])).toBeNull();
    expect(mediaProblem("instagram", Array(11).fill("image"))).toMatch(/at most 10/);
    expect(mediaProblem("tiktok_ads", ["image"])).toMatch(/videos only/);
    expect(mediaProblem("meta_ads", ["image", "image"])).toMatch(/at most 1/);
    expect(mediaProblem("tiktok", ["image", "image", "image"])).toBeNull();
  });
});

describe("Ad Studio: public file links", () => {
  it("are signed, expire, and cannot be changed to another file", () => {
    const now = Date.UTC(2026, 11, 13);
    const id = "11111111-1111-4111-8111-111111111111";
    const t = fileLinkToken(KEY, id, 3600, now);
    expect(verifyFileLinkToken(KEY, t, now)).toBe(id);
    expect(verifyFileLinkToken(KEY, t, now + 3601_000)).toBeNull();
    expect(verifyFileLinkToken(KEY, t.replace(id, "33333333-3333-4333-8333-333333333333"), now)).toBeNull();
    expect(verifyFileLinkToken(Buffer.alloc(32, 8).toString("base64"), t, now)).toBeNull();
    expect(fileLink("https://app.example/", KEY, { id, file_name: "My photo (1).JPG" })).toMatch(/^https:\/\/app\.example\/api\/studio\/file\/[^/]+\/My-photo-1-\.JPG$/);
  });
});

describe("Ad Studio: Meta", () => {
  it("asks to post and to read reports in one sign-in; ads only when asked", () => {
    const scope = (ads?: boolean) => new URL(metaStudioDialogUrl(APP, "st", ads)).searchParams.get("scope")!.split(",");
    expect(scope()).toEqual(expect.arrayContaining(["pages_manage_posts", "instagram_content_publish", "read_insights", "instagram_manage_insights", "ads_read"]));
    expect(scope()).not.toContain("ads_management");
    expect(scope(true)).toContain("ads_management");
    expect(new URL(metaStudioDialogUrl(APP, "st")).searchParams.get("redirect_uri")).toBe(APP.redirectUri);
  });

  it("remembers when the sign-in ends", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ access_token: "short" })).mockResolvedValueOnce(json({ access_token: "long", expires_in: 86400 }));
    const r = await exchangeMetaStudioCode(f, APP, "code");
    expect(r.token).toBe("long");
    expect(new Date(r.expiresAt!).getTime()).toBeGreaterThan(Date.now() + 86000_000);
  });

  it("keeps for posting only what the person allowed posting to; the rest still feeds reports", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ data: [
      { permission: "pages_manage_posts", status: "granted" }, { permission: "instagram_content_publish", status: "declined" },
      ...["instagram_basic", "instagram_manage_insights", "pages_read_engagement", "read_insights", "ads_read"].map((permission) => ({ permission, status: "granted" })),
    ] }));
    const granted = await grantedMetaPermissions(f, APP, "t");
    const found = (["facebook_page", "instagram", "meta_ads"] as const).map((platform) => ({ platform, external_id: "1", name: "x", details: {}, token: "t" }));
    const r = splitByPermission(found, granted);
    expect(r.publish.map((a) => a.platform)).toEqual(["facebook_page"]);
    expect(r.data.map((a) => a.platform)).toEqual(["facebook_page", "instagram", "meta_ads"]);
    expect(r.refused).toBe("instagram");
    expect(splitByPermission(found.slice(2), granted).refused).toBeNull();
  });

  it("finds Pages (with their own tokens), linked Instagram accounts and active ad accounts", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ data: [{ id: "555", name: "Cool Air", access_token: "page-token", instagram_business_account: { id: "777", username: "coolair" } }] }))
      .mockResolvedValueOnce(json({ data: [{ id: "act_9", name: "Ads", currency: "USD", timezone_name: "America/Los_Angeles", account_status: 1 }, { id: "act_8", name: "Closed", account_status: 101 }] }));
    const out = await discoverMetaAccounts(f, APP, "user-token");
    expect(out.map((a) => [a.platform, a.external_id, a.name, a.token])).toEqual([
      ["facebook_page", "555", "Cool Air", "page-token"],
      ["instagram", "777", "@coolair", "page-token"],
      ["meta_ads", "act_9", "Ads (USD)", "user-token"],
    ]);
    expect(out[2]!.details).toMatchObject({ currency: "USD", page_id: "555", instagram_id: "777" });
    expect(new URL(String(f.mock.calls[0]![0])).searchParams.get("appsecret_proof")).toBe(createHmac("sha256", "app-secret").update("user-token").digest("hex"));
  });

  it("shows Pages even when the ad accounts could not be read, and says so only when nothing could be", async () => {
    const refuse = () => json({ error: { code: 200, message: "no ads_read" } }, 403);
    const onlyPages = vi.fn(async (u: string) => (u.includes("/me/adaccounts") ? refuse() : json({ data: [{ id: "555", name: "Cool Air", access_token: "p" }] })));
    expect((await discoverMetaAccounts(onlyPages as never, APP, "t")).map((a) => a.platform)).toEqual(["facebook_page"]);
    await expect(discoverMetaAccounts(vi.fn(async () => refuse()) as never, APP, "t")).rejects.toMatchObject({ kind: "permission" });
  });

  it("posts one picture, or several pictures as one post", async () => {
    const one = vi.fn().mockResolvedValueOnce(json({ id: "1", post_id: "555_1" }));
    const r1 = await publishFacebookPage(APP, pub({ fetch: one }));
    expect(path(one, 0)).toBe("/v27.0/555/photos");
    expect(body(one, 0)).toEqual({ url: img().url, message: "Hello" });
    expect(r1).toMatchObject({ done: true, externalId: "555_1", url: "https://www.facebook.com/555_1" });

    const many = vi.fn().mockResolvedValueOnce(json({ id: "p1" })).mockResolvedValueOnce(json({ id: "p2" })).mockResolvedValueOnce(json({ id: "555_9" }));
    const r2 = await publishFacebookPage(APP, pub({ fetch: many, media: [img(), img("33333333-3333-4333-8333-333333333333")] }));
    expect(body(many, 0)).toMatchObject({ published: false });
    expect(path(many, 2)).toBe("/v27.0/555/feed");
    expect(body(many, 2).attached_media).toEqual([{ media_fbid: "p1" }, { media_fbid: "p2" }]);
    expect(r2.done && r2.externalId).toBe("555_9");
  });

  it("Instagram: waits for the container, then publishes once", async () => {
    const ig = { id: "a", platform: "instagram" as const, external_id: "777", name: "@coolair", details: {}, token: "page-token" };
    const f = vi.fn().mockResolvedValueOnce(json({ id: "c1" })).mockResolvedValueOnce(json({ status_code: "IN_PROGRESS" }));
    const first = await publishInstagram(APP, pub({ account: ig, media: [vid()], fetch: f }));
    expect(body(f, 0)).toMatchObject({ media_type: "REELS", video_url: vid().url, caption: "Hello" });
    expect(first).toEqual({ done: false, wait: 15, state: { container: "c1" } });
    const g = vi.fn().mockResolvedValueOnce(json({ status_code: "FINISHED" })).mockResolvedValueOnce(json({ id: "m1" })).mockResolvedValueOnce(json({ permalink: "https://instagram.com/p/x" }));
    const second = await publishInstagram(APP, pub({ account: ig, media: [vid()], fetch: g, state: first.done ? {} : first.state }));
    expect(path(g, 1)).toBe("/v27.0/777/media_publish");
    expect(body(g, 1)).toEqual({ creation_id: "c1" });
    expect(second).toMatchObject({ done: true, externalId: "m1", url: "https://instagram.com/p/x" });
  });

  it("Instagram: a picture of any format goes through our JPEG version", async () => {
    const ig = { id: "a", platform: "instagram" as const, external_id: "777", name: "@x", details: {}, token: "t" };
    const f = vi.fn().mockResolvedValueOnce(json({ id: "c1" })).mockResolvedValueOnce(json({ status_code: "IN_PROGRESS" }));
    await publishInstagram(APP, pub({ account: ig, media: [img(undefined, { mime: "image/png" })], fetch: f }));
    expect(body(f, 0).image_url).toBe(`${img().url}?for=instagram`);
  });

  it("Instagram pictures: JPEG, allowed shape, at most 1440 px wide; a good JPEG is left as it is", async () => {
    const make = (width: number, height: number, png = true) => {
      const s = sharp({ create: { width, height, channels: 4, background: { r: 200, g: 10, b: 10, alpha: 0.5 } } });
      return (png ? s.png() : s.flatten().jpeg()).toBuffer();
    };
    for (const [w, h] of [[1080, 1920], [3000, 1000], [2000, 2000], [100, 100], [1001, 777]] as const) {
      const m = await sharp(await forInstagram(await make(w, h))).metadata();
      expect(m.format).toBe("jpeg");
      expect(m.width! / m.height!).toBeGreaterThanOrEqual(0.8);
      expect(m.width! / m.height!).toBeLessThanOrEqual(1.91);
      expect(m.width).toBeGreaterThanOrEqual(320);
      expect(m.width).toBeLessThanOrEqual(1440);
    }
    const good = await make(1080, 1080, false);
    expect(await forInstagram(good)).toBe(good);
    // A tall phone photo stored on its side is turned upright.
    const side = await sharp(await make(1200, 1000, false)).withMetadata({ orientation: 6 }).toBuffer();
    const m = await sharp(await forInstagram(side)).metadata();
    expect([m.width, m.height]).toEqual([1000, 1200]);
  });

  const campaign = (over: Partial<CampaignJob["campaign"]> = {}): CampaignJob["campaign"] => ({
    id: "99999999-9999-4999-8999-999999999999", name: "AC repair", goal: "traffic", businessName: "Cool Air", headline: "Same-day AC repair", primaryText: "Call today",
    linkUrl: "https://coolair.example/", phone: null, dailyBudget: 20.5, currency: "USD", startAt: new Date("2026-12-14T08:00:00Z"), endAt: null,
    targeting: { ...DEFAULT_TARGETING, area: "la_radius", radiusMiles: 12 }, budgetType: "daily", ...over,
  });
  const metaJob = (over: Partial<CampaignJob>): CampaignJob => ({
    account: { id: "a", platform: "meta_ads", external_id: "act_9", name: "Ads", details: { page_id: "555", instagram_id: "777", currency: "USD" }, token: "user-token" },
    campaign: campaign(), media: [img()], logo: null, youtubeIds: {}, state: {}, readFile: async () => Buffer.from("png-bytes"), ...over,
  });

  it("builds a campaign switched off: picture → campaign (daily budget in cents) → ad set → creative → ad", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ images: { "a.jpg": { hash: "h1" } } }))
      .mockResolvedValueOnce(json({ id: "cmp" }))
      .mockResolvedValueOnce(json({ id: "set" }))
      .mockResolvedValueOnce(json({ id: "cre" }))
      .mockResolvedValueOnce(json({ id: "ad" }));
    const r = await buildMetaCampaign(APP, metaJob({ fetch: f }));
    expect(f.mock.calls.map((_, i) => path(f, i))).toEqual(["/v27.0/act_9/adimages", "/v27.0/act_9/campaigns", "/v27.0/act_9/adsets", "/v27.0/act_9/adcreatives", "/v27.0/act_9/ads"]);
    expect(body(f, 0).bytes).toBe(Buffer.from("png-bytes").toString("base64"));
    expect(body(f, 1)).toMatchObject({ objective: "OUTCOME_TRAFFIC", status: "PAUSED", is_adset_budget_sharing_enabled: false, special_ad_categories: ["NONE"] });
    expect(body(f, 2)).toMatchObject({
      campaign_id: "cmp", daily_budget: "2050", bid_strategy: "LOWEST_COST_WITHOUT_CAP", optimization_goal: "LINK_CLICKS", status: "PAUSED", start_time: "2026-12-14T08:00:00.000Z",
      targeting: { geo_locations: { custom_locations: [{ latitude: 34.0522, longitude: -118.2437, radius: 12, distance_unit: "mile" }] }, age_min: 18 },
    });
    expect(body(f, 3).object_story_spec).toMatchObject({ page_id: "555", instagram_user_id: "777", link_data: { image_hash: "h1", link: "https://coolair.example/", call_to_action: { type: "LEARN_MORE" } } });
    expect(body(f, 4)).toMatchObject({ adset_id: "set", creative: { creative_id: "cre" }, status: "PAUSED" });
    expect(r).toMatchObject({ done: true, externalId: "cmp", state: { campaign_id: "cmp", adset_id: "set", creative_id: "cre", ad_id: "ad" } });
  });

  it("phone-call ads use Meta's call setup; a retry never creates the same step twice", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ id: "set" })).mockResolvedValueOnce(json({ id: "cre" })).mockResolvedValueOnce(json({ id: "ad" }));
    await buildMetaCampaign(APP, metaJob({ fetch: f, campaign: campaign({ goal: "calls", phone: "+12135550100", linkUrl: null }), state: { image_hash: "h1", campaign_id: "cmp" } }));
    expect(path(f, 0)).toBe("/v27.0/act_9/adsets");
    expect(body(f, 0)).toMatchObject({ optimization_goal: "QUALITY_CALL", destination_type: "PHONE_CALL" });
    expect(body(f, 1).object_story_spec.link_data.call_to_action).toEqual({ type: "CALL_NOW", value: { link: "tel:+12135550100" } });
  });

  it("video ads wait until Meta has processed the video", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ id: "v1" })).mockResolvedValueOnce(json({ status: { video_status: "processing" } }));
    const r = await buildMetaCampaign(APP, metaJob({ fetch: f, media: [vid()] }));
    expect(body(f, 0)).toMatchObject({ file_url: vid().url });
    expect(r).toEqual({ done: false, wait: 20, state: { video_id: "v1" } });
  });

  it("switching on turns on the ad, ad set and campaign; off pauses the campaign", async () => {
    const f = vi.fn().mockImplementation(async () => json({ success: true }));
    const account = metaJob({}).account;
    await switchMetaCampaign(APP, { account, state: { campaign_id: "c", adset_id: "s", ad_id: "a" }, on: true, fetch: f });
    expect(f.mock.calls.map((_, i) => [path(f, i), body(f, i).status])).toEqual([["/v27.0/a", "ACTIVE"], ["/v27.0/s", "ACTIVE"], ["/v27.0/c", "ACTIVE"]]);
    f.mockClear();
    await switchMetaCampaign(APP, { account, state: { campaign_id: "c", adset_id: "s", ad_id: "a" }, on: false, fetch: f });
    expect(f.mock.calls.map((_, i) => [path(f, i), body(f, i).status])).toEqual([["/v27.0/c", "PAUSED"]]);
  });

  it("money in the smallest unit", () => {
    expect(minorUnits(20.5, "USD")).toBe(2050);
    expect(minorUnits(1000, "JPY")).toBe(1000);
  });
});

describe("Ad Studio: TikTok", () => {
  const APPT = { clientKey: "ck", clientSecret: "cs", redirectUri: "https://app.example/cb", audited: false };
  it("sign-in asks only for posting", () => {
    expect(new URL(tiktokDialogUrl(APPT, "s")).searchParams.get("scope")).toBe("user.info.basic,video.publish");
  });
  it("posts are private until TikTok approves the app", () => {
    expect(choosePrivacy(["PUBLIC_TO_EVERYONE", "SELF_ONLY"], false)).toBe("SELF_ONLY");
    expect(choosePrivacy(["PUBLIC_TO_EVERYONE", "SELF_ONLY"], true)).toBe("PUBLIC_TO_EVERYONE");
    expect(choosePrivacy(["SELF_ONLY"], true)).toBe("SELF_ONLY");
  });
  it("uploads in parts TikTok accepts", () => {
    expect(tiktokChunks(50 * 1024 * 1024)).toEqual({ chunkSize: 50 * 1024 * 1024, count: 1 });
    expect(tiktokChunks(105 * 1024 * 1024)).toEqual({ chunkSize: 10 * 1024 * 1024, count: 10 });
  });
  it("video: creator info → init → upload → status until complete", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ data: { privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"] }, error: { code: "ok" } }))
      .mockResolvedValueOnce(json({ data: { publish_id: "pub1", upload_url: "https://upload.tiktok.example/x" }, error: { code: "ok" } }))
      .mockResolvedValueOnce(new Response("", { status: 201 }));
    const job = pub({ account: { id: "a", platform: "tiktok", external_id: "open", name: "tt", details: {}, token: "acc" }, media: [vid()], fetch: f });
    const r1 = await publishTikTok(APPT, job);
    expect(body(f, 1)).toMatchObject({ post_info: { privacy_level: "SELF_ONLY", title: "Hello" }, source_info: { source: "FILE_UPLOAD", video_size: 5000, chunk_size: 5000, total_chunk_count: 1 } });
    expect((f.mock.calls[2]![1] as RequestInit).headers).toMatchObject({ "content-range": "bytes 0-4999/5000" });
    expect(r1).toMatchObject({ done: false, state: { publish_id: "pub1" } });
    const g = vi.fn().mockResolvedValueOnce(json({ data: { status: "PUBLISH_COMPLETE", publicaly_available_post_id: [7123] }, error: { code: "ok" } }));
    const r2 = await publishTikTok(APPT, { ...job, fetch: g, state: r1.done ? {} : r1.state });
    expect(r2).toMatchObject({ done: true, externalId: "7123" });
  });
});

describe("Ad Studio: TikTok ads", () => {
  const job = (f: ReturnType<typeof vi.fn>, state = {}): CampaignJob => ({
    account: { id: "a", platform: "tiktok_ads", external_id: "700", name: "TT ads", details: {}, token: "tok" },
    campaign: {
      id: "99999999-9999-4999-8999-999999999999", name: "AC", goal: "traffic", businessName: "Cool Air", headline: "H", primaryText: "Fast AC repair", linkUrl: "https://coolair.example/",
      phone: null, dailyBudget: 50, currency: "USD", startAt: new Date("2026-12-14T08:00:00Z"), endAt: new Date("2026-12-20T07:59:00Z"), targeting: { ...DEFAULT_TARGETING, area: "california" }, budgetType: "daily",
    },
    media: [vid()], logo: null, youtubeIds: {}, state, fetch: f as never, readFile: async () => Buffer.from(""),
  });
  const ok = (data: unknown) => json({ code: 0, message: "OK", data });
  it("needs the TikTok account linked to the ad account", async () => {
    const f = vi.fn().mockResolvedValueOnce(ok({ identity_list: [] }));
    await expect(buildTikTokCampaign(job(f))).rejects.toThrow(/Identities/);
  });
  it("builds video → cover → campaign → ad group (switched off) → ad", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(ok({ identity_list: [{ identity_id: "idt", identity_type: "TT_USER" }] }))
      .mockResolvedValueOnce(ok([{ video_id: "v9" }]))
      .mockResolvedValueOnce(ok({ list: [{ poster_url: "https://p.example/c.jpg" }] }))
      .mockResolvedValueOnce(ok({ image_id: "img9" }))
      .mockResolvedValueOnce(ok({ campaign_id: "c9" }))
      .mockResolvedValueOnce(ok({ adgroup_id: "g9" }))
      .mockResolvedValueOnce(ok({ ad_ids: ["a9"] }));
    const r = await buildTikTokCampaign(job(f));
    expect(body(f, 4)).toMatchObject({ objective_type: "TRAFFIC", operation_status: "DISABLE" });
    expect(body(f, 5)).toMatchObject({ location_ids: ["5332921"], budget_mode: "BUDGET_MODE_DAY", budget: 50, schedule_type: "SCHEDULE_START_END", schedule_start_time: "2026-12-14 08:00:00", operation_status: "DISABLE" });
    expect(body(f, 6).creatives[0]).toMatchObject({ identity_id: "idt", identity_type: "TT_USER", video_id: "v9", image_ids: ["img9"], landing_page_url: "https://coolair.example/" });
    expect(r).toMatchObject({ done: true, externalId: "c9" });
    expect((f.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ "access-token": "tok" });
  });
  it("time format", () => expect(tiktokTime(new Date("2026-01-02T03:04:05.678Z"))).toBe("2026-01-02 03:04:05"));
});

describe("Ad Studio: YouTube and Google Ads", () => {
  it("YouTube: resumable upload, public, finishes with the video link", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 200, headers: { location: "https://upload.youtube.example/s1" } }))
      .mockResolvedValueOnce(json({ id: "yt123" }));
    const job = pub({ account: { id: "a", platform: "youtube", external_id: "UCxxxxxxxxxxxx", name: "ch", details: {}, token: "acc" }, media: [vid()], title: "AC tips", fetch: f });
    const r = await publishYouTube(job);
    expect(body(f, 0)).toMatchObject({ snippet: { title: "AC tips", description: "Hello" }, status: { privacyStatus: "public" } });
    expect((f.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ "x-upload-content-length": "5000" });
    expect((f.mock.calls[1]![1] as RequestInit).headers).toMatchObject({ "content-range": "bytes 0-4999/5000" });
    expect(r).toMatchObject({ done: true, externalId: "yt123", url: "https://www.youtube.com/watch?v=yt123" });
  });

  const gJob = (over: Partial<CampaignJob> = {}): CampaignJob => ({
    account: { id: "a", platform: "google_ads", external_id: "1234567890", name: "G", details: {}, token: "acc" },
    campaign: {
      id: "99999999-9999-4999-8999-999999999999", name: "AC", goal: "traffic", businessName: "Cool Air HVAC", headline: "Same-day AC repair", primaryText: "Licensed techs",
      linkUrl: "https://coolair.example/", phone: null, dailyBudget: 25, currency: "USD", startAt: new Date(), endAt: null, targeting: { ...DEFAULT_TARGETING, area: "los_angeles" }, budgetType: "daily",
    },
    media: [vid()], logo: img("44444444-4444-4444-8444-444444444444", { width: 512, height: 512 }), youtubeIds: { [vid().id]: "yt123" }, state: {}, readFile: async () => Buffer.from("x"), ...over,
  });

  it("Demand Gen: one paused campaign with budget, place, logo and the YouTube video", () => {
    const ops = demandGenOperations(gJob(), { logo: "TE9HTw==" }) as Record<string, { create: Record<string, unknown> }>[];
    expect(ops[0]!.campaignBudgetOperation!.create).toMatchObject({ amountMicros: "25000000", explicitlyShared: false });
    expect(ops[1]!.campaignOperation!.create).toMatchObject({ status: "PAUSED", advertisingChannelType: "DEMAND_GEN", containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING" });
    expect(ops.find((o) => o.campaignCriterionOperation)!.campaignCriterionOperation!.create).toMatchObject({ location: { geoTargetConstant: "geoTargetConstants/1013962" } });
    expect(ops.some((o) => (o.assetOperation?.create.youtubeVideoAsset as { youtubeVideoId?: string } | undefined)?.youtubeVideoId === "yt123")).toBe(true);
    expect(ops.at(-1)!.adGroupAdOperation!.create).toMatchObject({ ad: { finalUrls: ["https://coolair.example/"], demandGenVideoResponsiveAd: { businessName: { text: "Cool Air HVAC" }, headlines: [{ text: "Same-day AC repair" }] } } });
  });

  it("explains what is missing instead of failing at Google", async () => {
    const cfg = { apiVersion: "v26" };
    await expect(buildGoogleCampaign(cfg, gJob({ youtubeIds: {} }))).rejects.toThrow(/YouTube channel from Ad Studio first/);
    await expect(buildGoogleCampaign(cfg, gJob({ logo: null }))).rejects.toThrow(/logo/);
    await expect(buildGoogleCampaign(cfg, gJob({ media: [img(undefined, { width: 1000, height: 700 })] }))).rejects.toThrow(/1\.91:1/);
  });

  it("picture slots by shape", () => {
    expect(imageSlot(1200, 628)).toBe("marketingImages");
    expect(imageSlot(1080, 1080)).toBe("squareMarketingImages");
    expect(imageSlot(960, 1200)).toBe("portraitMarketingImages");
    expect(imageSlot(1000, 700)).toBeNull();
  });
});
