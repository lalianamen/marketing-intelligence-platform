import { describe, expect, it, vi } from "vitest";
import {
  getStats,
  hideComment,
  listVideos,
  setChannelBanner,
  setWatermark,
  updateChannelLook,
  updateVideo,
  youtubeManageError,
  YT_MANAGE_RECONNECT,
} from "@/server/studio/youtubeManage";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const sent = (f: ReturnType<typeof vi.fn>, i: number) => f.mock.calls[i]![1] as RequestInit;
const body = (f: ReturnType<typeof vi.fn>, i: number) => JSON.parse(String(sent(f, i).body));

describe("YouTube channel management", () => {
  it("channel look: keeps the other branding fields and changes only the given ones", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ items: [{ brandingSettings: { channel: { title: "Cool Air", description: "old", unsubscribedTrailer: "abcdefghijk", defaultLanguage: "en" }, image: { bannerExternalUrl: "https://lh3/x" } } }] }))
      .mockResolvedValueOnce(json({}));
    await updateChannelLook(f as never, "tok", "UC1", { description: "AC repair in LA <b>", keywords: "hvac \"los angeles\"", country: "US", trailer: "" });
    const b = body(f, 1);
    expect(sent(f, 1).method).toBe("PUT");
    expect(b.brandingSettings.channel).toEqual({ title: "Cool Air", description: "AC repair in LA b", keywords: "hvac \"los angeles\"", country: "US", defaultLanguage: "en" });
    expect(b.brandingSettings.image).toEqual({ bannerExternalUrl: "https://lh3/x" });
  });

  it("banner: checks the size, uploads, then points the channel at the new picture", async () => {
    const f = vi.fn();
    await expect(setChannelBanner(f as never, "tok", "UC1", { bytes: Buffer.from("x"), mime: "image/jpeg", width: 1000, height: 500 })).rejects.toThrow(/2048×1152/);
    f.mockResolvedValueOnce(json({ url: "https://yt3/banner" })).mockResolvedValueOnce(json({ items: [{ brandingSettings: { channel: {} } }] })).mockResolvedValueOnce(json({}));
    await setChannelBanner(f as never, "tok", "UC1", { bytes: Buffer.from("img"), mime: "image/png", width: 2560, height: 1440 });
    expect(String(f.mock.calls[0]![0])).toContain("/upload/youtube/v3/channelBanners/insert");
    expect(body(f, 2).brandingSettings.image).toEqual({ bannerExternalUrl: "https://yt3/banner" });
  });

  it("watermark: one multipart request with the position and the picture", async () => {
    const f = vi.fn().mockResolvedValue(json({}));
    await setWatermark(f as never, "tok", "UC1", { bytes: Buffer.from("PNGDATA"), mime: "image/png" });
    const init = sent(f, 0);
    expect(String((init.headers as Record<string, string>)["content-type"])).toMatch(/^multipart\/related; boundary=/);
    const raw = Buffer.from(init.body as Uint8Array).toString();
    expect(raw).toContain("\"cornerPosition\":\"bottomRight\"");
    expect(raw).toContain("PNGDATA");
  });

  it("video: keeps writable status fields, drops read-only ones; a release time makes it private until then", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ items: [{ id: "vid12345678", snippet: { title: "Old", categoryId: "26" }, status: { privacyStatus: "public", uploadStatus: "processed", embeddable: true, madeForKids: false, selfDeclaredMadeForKids: false } }] }))
      .mockResolvedValueOnce(json({}));
    const when = new Date(Date.now() + 86_400_000).toISOString();
    await updateVideo(f as never, "tok", "vid12345678", { title: "New title", description: "d", tags: ["ac", " repair "], privacy: "public", publishAt: when });
    const b = body(f, 1);
    expect(b.snippet).toEqual({ title: "New title", description: "d", tags: ["ac", "repair"], categoryId: "26" });
    expect(b.status).toEqual({ privacyStatus: "private", publishAt: when, embeddable: true, selfDeclaredMadeForKids: false });
    await expect(updateVideo(f as never, "tok", "vid12345678", { title: " ", description: "", tags: [], privacy: "public", publishAt: null })).rejects.toThrow(/title/);
  });

  it("videos keep the upload order", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ items: [{ contentDetails: { videoId: "bbbbbbbbbbb" } }, { contentDetails: { videoId: "aaaaaaaaaaa" } }], nextPageToken: "P2" }))
      .mockResolvedValueOnce(json({ items: [{ id: "aaaaaaaaaaa", snippet: { title: "A" }, status: { privacyStatus: "unlisted" } }, { id: "bbbbbbbbbbb", snippet: { title: "B" }, status: { privacyStatus: "public" }, statistics: { viewCount: "12" } }] }));
    const r = await listVideos(f as never, "tok", "UU1");
    expect(r.videos.map((v) => [v.title, v.privacy, v.views])).toEqual([["B", "public", 12], ["A", "unlisted", 0]]);
    expect(r.next).toBe("P2");
  });

  it("statistics: four Analytics reports turned into totals, days, top videos and sources", async () => {
    const f = vi.fn(async (url: string) => {
      const q = new URL(url).searchParams;
      expect(q.get("ids")).toBe("channel==MINE");
      if (!q.get("dimensions")) return json({ columnHeaders: [], rows: [[120, 300, 95, 7, 2]] });
      if (q.get("dimensions") === "day") return json({ rows: [["2026-12-01", 50], ["2026-12-02", 70]] });
      if (q.get("dimensions") === "video") return json({ rows: [["vid1", 100, 250]] });
      return json({ rows: [["YT_SEARCH", 80], ["SUGGESTED", 40]] });
    });
    const s = await getStats(f as never, "tok", "2026-12-01", "2026-12-02");
    expect(s.totals).toEqual({ views: 120, minutes: 300, avgSeconds: 95, gained: 7, lost: 2 });
    expect(s.daily).toHaveLength(2);
    expect(s.topVideos[0]).toEqual({ videoId: "vid1", views: 100, minutes: 250 });
    expect(s.sources.map((x) => x.source)).toEqual(["YT_SEARCH", "SUGGESTED"]);
  });

  it("an old sign-in without management access asks to reconnect", async () => {
    const e = youtubeManageError(403, JSON.stringify({ error: { message: "Request had insufficient authentication scopes.", errors: [{ reason: "insufficientPermissions" }] } }));
    expect(e.message).toBe(YT_MANAGE_RECONNECT);
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "Insufficient Permission", errors: [{ reason: "insufficientPermissions" }] } }), { status: 403 }));
    await expect(hideComment(f as never, "tok", "Ugx123456")).rejects.toThrow(/reconnect/);
  });
});
