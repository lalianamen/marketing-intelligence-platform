import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { CHANNELS, channelOf } from "@/lib/journey";
import { buildCatalog } from "@/lib/metricCatalog";
import { optionFields, X_REPLIES } from "@/lib/studio/postOptions";
import { mediaProblem } from "@/lib/studio/platforms";
import { X_MAX, xHasLink, xLength } from "@/lib/studio/xText";
import { XConnector } from "@/server/connectors/xTwitter";
import { checkXKeys } from "@/server/platformCheck";
import type { PublishJob, StudioMedia } from "@/server/studio/types";
import { discoverXAccount, exchangeXCode, publishX, refreshX, xDialogUrl, xError, xPostNumbers } from "@/server/studio/x";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const APP = { clientId: "cid", clientSecret: "sec", redirectUri: "https://app.example/api/studio/oauth/x_twitter/callback" };
const url = (f: ReturnType<typeof vi.fn>, i: number) => new URL(String(f.mock.calls[i]![0]));
const init = (f: ReturnType<typeof vi.fn>, i: number) => f.mock.calls[i]![1] as RequestInit;
const body = (f: ReturnType<typeof vi.fn>, i: number) => JSON.parse(String(init(f, i).body));

describe("X: how a text is counted", () => {
  it("a link is 23 characters, an emoji 2, Cyrillic 1", () => {
    expect(xLength("Привет")).toBe(6);
    expect(xLength("a 👍")).toBe(4);
    expect(xLength("👨‍👩‍👧")).toBe(2);
    expect(xLength("日本")).toBe(4);
    expect(xLength(`See https://example.com/${"x".repeat(300)}`)).toBe(27);
    expect(xLength("a".repeat(X_MAX))).toBe(280);
  });
  it("sees a bare address as a link too, because X does and charges for it", () => {
    expect(xHasLink("Book at coolair.com today")).toBe(true);
    expect(xHasLink("https://coolair.example/a")).toBe(true);
    expect(xHasLink("AC repair in Glendale. Call us, 3.5 stars")).toBe(false);
    expect(xHasLink("mail info@coolair.com")).toBe(false);
  });
});

describe("X: sign-in", () => {
  it("opens the X window with PKCE and spaces as %20", () => {
    const u = xDialogUrl(APP, "st", "ch");
    expect(u).toContain("https://x.com/i/oauth2/authorize?");
    expect(u).not.toContain("+");
    const q = new URL(u).searchParams;
    expect(q.get("scope")).toBe("tweet.read tweet.write users.read media.write offline.access");
    expect([q.get("code_challenge"), q.get("code_challenge_method"), q.get("state")]).toEqual(["ch", "S256", "st"]);
  });
  it("trades the code for a sign-in and finds the account", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ access_token: "a", refresh_token: "r", expires_in: 7200 })).mockResolvedValueOnce(json({ data: { id: "42", username: "coolair" } }));
    const s = await exchangeXCode(f, APP, "code", "ver");
    expect(String(init(f, 0).body)).toContain("code_verifier=ver");
    expect((init(f, 0).headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("cid:sec").toString("base64")}`);
    const a = await discoverXAccount(f, s);
    expect(a).toMatchObject({ platform: "x_twitter", external_id: "42", name: "@coolair" });
    expect(JSON.parse(a.token)).toMatchObject({ access: "a", refresh: "r" });
  });
  it("tells an ended sign-in from wrong platform keys and an empty balance", async () => {
    await expect(refreshX(vi.fn().mockResolvedValue(json({ error: "invalid_request" }, 400)), APP, "old")).rejects.toMatchObject({ kind: "auth" });
    await expect(refreshX(vi.fn().mockResolvedValue(json({ error: "invalid_client" }, 401)), APP, "r")).rejects.toMatchObject({ kind: "not_configured" });
    expect(xError(402, "{}")).toMatchObject({ kind: "permission", message: expect.stringMatching(/balance is empty/) });
    expect(xError(403, JSON.stringify({ detail: "Not allowed" }))).toMatchObject({ kind: "permission", message: "x: Not allowed" });
  });
  it("Platform setup: a known app is accepted, an unknown one is not", async () => {
    expect((await checkXKeys("c", "s", "u", vi.fn().mockResolvedValue(json({ error: "invalid_request" }, 400)))).ok).toBe(true);
    expect((await checkXKeys("c", "s", "u", vi.fn().mockResolvedValue(json({ error: "invalid_client" }, 401)))).ok).toBe(false);
    expect((await checkXKeys("c", "s", "u", vi.fn().mockResolvedValue(json({}, 503)))).ok).toBe(false);
  });
});

const file = (over: Partial<StudioMedia> = {}): StudioMedia => ({
  id: "11111111-1111-4111-8111-111111111111", kind: "image", mime: "image/jpeg", size_bytes: 1000, file_name: "a.jpg", storage_path: "c/a.jpg", width: 100, height: 100, url: "https://app.example/f/1", ...over,
});
const job = (over: Partial<PublishJob>): PublishJob => ({
  account: { id: "a", platform: "x_twitter", external_id: "42", name: "@coolair", details: {}, token: "acc" },
  media: [file()], caption: "Hello", title: "", state: {}, readFile: async () => Buffer.from("x"), ...over,
});
/** A fake X: remembers the calls, answers uploads and posts. */
function fakeX(opts: { finalize?: unknown; status?: unknown[]; post?: () => Response } = {}) {
  let n = 100;
  const status = [...(opts.status ?? [])];
  const f = vi.fn(async (input: string | URL | Request, req?: RequestInit) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/initialize")) return json({ data: { id: String(++n) } });
    if (u.pathname.endsWith("/append")) return json({ data: {} });
    if (u.pathname.endsWith("/finalize")) return json({ data: opts.finalize ?? {} });
    if (u.pathname === "/2/media/upload") return json({ data: status.shift() ?? {} });
    if (u.pathname === "/2/tweets" && req?.method === "POST") return opts.post ? opts.post() : json({ data: { id: "900" } }, 201);
    throw new Error(`unexpected ${u}`);
  });
  const names = () => f.mock.calls.map((c) => new URL(String(c[0])).pathname.split("/").pop());
  return { f, names };
}
async function run(j: PublishJob) {
  let state = j.state;
  for (let i = 0; i < 20; i++) {
    const r = await publishX({ ...j, state });
    if (r.done) return r;
    state = JSON.parse(JSON.stringify(r.state));
  }
  throw new Error("never finished");
}

describe("X: posting", () => {
  it("uploads the pictures and posts them once, with the chosen repliers", async () => {
    const x = fakeX();
    const r = await run(job({ media: [file(), file({ id: "2" })], options: { xReplies: "following" }, fetch: x.f as never }));
    expect(r).toMatchObject({ done: true, externalId: "900", url: "https://x.com/i/status/900" });
    expect(x.names()).toEqual(["initialize", "append", "finalize", "initialize", "append", "finalize", "tweets"]);
    expect(body(x.f, 6)).toEqual({ text: "Hello", media: { media_ids: ["101", "102"] }, reply_settings: "following" });
  });
  it("sends a video in parts, waits until X has prepared it, then posts", async () => {
    const x = fakeX({ finalize: { processing_info: { state: "pending", check_after_secs: 5 } }, status: [{ processing_info: { state: "in_progress", check_after_secs: 9 } }, { processing_info: { state: "succeeded" } }] });
    const ranges: unknown[] = [];
    const size = 9 * 1024 * 1024;
    const j = job({ media: [file({ kind: "video", mime: "video/mp4", size_bytes: size })], fetch: x.f as never, readFile: async (_m, range) => { ranges.push(range); return Buffer.from("p"); } });
    await run(j);
    expect(ranges).toEqual([{ start: 0, end: 4194303 }, { start: 4194304, end: 8388607 }, { start: 8388608, end: size - 1 }]);
    expect(x.names()).toEqual(["initialize", "append", "append", "append", "finalize", "upload", "upload", "tweets"]);
    expect(body(x.f, 0)).toEqual({ media_type: "video/mp4", total_bytes: size, media_category: "tweet_video" });
  });
  it("makes a too heavy picture lighter before sending", async () => {
    const noise = Buffer.alloc(1800 * 1800 * 3, 0).map(() => Math.floor(Math.random() * 256));
    const png = await sharp(noise, { raw: { width: 1800, height: 1800, channels: 3 } }).png().toBuffer();
    expect(png.length).toBeGreaterThan(5_000_000);
    const x = fakeX();
    await run(job({ media: [file({ mime: "image/png", size_bytes: png.length })], fetch: x.f as never, readFile: async () => png }));
    expect(body(x.f, 0).media_type).toBe("image/jpeg");
    expect(body(x.f, 0).total_bytes).toBeLessThanOrEqual(5_000_000);
  });
  it("does not post again by itself when X's answer never came", async () => {
    const x = fakeX({ post: () => json({}, 503) });
    await expect(run(job({ fetch: x.f as never }))).rejects.toMatchObject({ kind: "invalid", message: expect.stringMatching(/Look at your X page/) });
    expect(x.names().filter((n) => n === "tweets")).toHaveLength(1);
  });
  it("uploads again when the kept upload is older than X keeps it", async () => {
    const x = fakeX();
    await run(job({ fetch: x.f as never, state: { ready: true, at: Date.now() - 30 * 3600_000, uploads: [{ id: "7", part: 0, sent: true }] } }));
    expect(body(x.f, x.f.mock.calls.length - 1).media.media_ids).toEqual(["101"]);
  });
  it("takes up to 4 pictures or one video", () => {
    expect(mediaProblem("x_twitter", ["image", "image", "image", "image"])).toBeNull();
    expect(mediaProblem("x_twitter", Array(5).fill("image"))).toMatch(/at most 4/);
    expect(optionFields("x_twitter")).toContain("xReplies");
    expect(Object.keys(X_REPLIES)).toEqual(["everyone", "following", "mentionedUsers"]);
  });
});

describe("X: numbers", () => {
  it("views and link clicks of single posts; older posts without clicks", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ data: [{ id: "1", public_metrics: { impression_count: 50 }, non_public_metrics: { url_link_clicks: 3 } }] }))
      .mockResolvedValueOnce(json({ data: [{ id: "2", public_metrics: { impression_count: 9 } }] }));
    expect(await xPostNumbers(f, { token: "t" }, ["1", "2", "bad"])).toEqual({
      "1": [{ channel: "x", views: 50, clicks: 3, spend: null }], "2": [{ channel: "x", views: 9, clicks: null, spend: null }],
    });
    expect(url(f, 1).searchParams.get("ids")).toBe("2");
  });
  it("still gives views when X refuses link clicks for the whole list", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ detail: "too old" }, 400)).mockResolvedValueOnce(json({ data: [{ id: "2", public_metrics: { impression_count: 9 } }] }));
    expect(await xPostNumbers(f, { token: "t" }, ["2"])).toMatchObject({ "2": [{ views: 9 }] });
  });

  const ctx = { window: { from: "2026-12-01", to: "2026-12-02" }, externalAccountId: "42", companyId: "c", companyTimezone: "UTC", credentials: { refreshToken: "acc" }, now: new Date("2026-12-03T18:00:00Z") };
  const api = (over: Record<string, () => Response> = {}) => vi.fn(async (input: string | URL | Request) => {
    const p = new URL(String(input)).pathname;
    if (over[p]) return over[p]();
    if (p === "/2/users/me") return json({ data: { id: "42", username: "coolair", public_metrics: { followers_count: 77 } } });
    if (p === "/2/users/42/tweets") return json({ data: [{ id: "1" }, { id: "2" }], meta: {} });
    const m = (impressions: number, retweets: number, day: string) => ({ timestamp: `${day}T00:00:00Z`, metrics: { impressions, url_clicks: 1, retweets, quote_tweets: 1 } });
    return json({ data: [{ id: "1", timestamped_metrics: [m(10, 2, "2026-12-01"), m(5, 0, "2026-12-02")] }, { id: "2", timestamped_metrics: [m(100, 0, "2026-12-02")] }] });
  });
  it("adds the posts up by day; followers only on the last day", async () => {
    const f = api();
    const out = await new XConnector({ fetch: f as never }).fetchDaily(ctx);
    expect(out.records.map((r) => [r.date, r.metrics.impressions, r.metrics.clicks, r.raw?.reposts, r.raw?.followers])).toEqual([
      ["2026-12-01", 10, 1, 3, null], ["2026-12-02", 105, 2, 2, 77],
    ]);
    expect(url(f, 1).searchParams.get("start_time")).toBe("2026-11-17T00:00:00Z");
  });
  it("stops on another account and on an empty balance", async () => {
    await expect(new XConnector({ fetch: api({ "/2/users/me": () => json({ data: { id: "9" } }) }) as never }).fetchDaily(ctx)).rejects.toMatchObject({ code: "auth_expired" });
    await expect(new XConnector({ fetch: api({ "/2/users/42/tweets": () => json({}, 402) }) as never }).fetchDaily(ctx)).rejects.toMatchObject({ message: expect.stringMatching(/balance is empty/) });
  });
  it("visits from X are told apart from other networks", () => {
    expect(["t.co", "x.com", "twitter", "x"].map((v) => channelOf(v, "referral"))).toEqual(Array(4).fill(CHANNELS.x));
    expect(channelOf("reddit.com", "referral")).not.toBe(CHANNELS.x);
    expect(channelOf("netflix.com", "referral")).not.toBe(CHANNELS.x);
  });
  it("is in the metric list", () => {
    const keys = JSON.stringify(buildCatalog(["x_twitter"] as never));
    expect(keys).toContain("tw.views");
    expect(keys).toContain("tw.new_followers");
  });
});
