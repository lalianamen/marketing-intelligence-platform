import { errorFromStatus, errorMessage, requestJson, StudioError, type FetchLike } from "./http";

// Managing a connected YouTube channel from Ad Studio: channel look (description, keywords, banner,
// watermark, trailer), videos (details, privacy, scheduled release, thumbnail), playlists, comments,
// and statistics (YouTube Analytics). Every call uses the channel's own short-lived access token.
// Creating a channel, renaming it and changing its @handle are not offered by YouTube's API.

const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3";
const ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";

export const YT_MANAGE_RECONNECT = "youtube: reconnect this channel to allow managing it (Ad Studio → Accounts → I have a channel: Connect)";

export function youtubeManageError(status: number, body: string): StudioError {
  const msg = `youtube: ${errorMessage(body) || `error ${status}`}`;
  if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(body)) return new StudioError("permission", YT_MANAGE_RECONNECT);
  if (/quotaExceeded|rateLimitExceeded/.test(body)) return new StudioError("rate", "youtube: today's YouTube limit for this platform is used up; try again tomorrow");
  if (/youtube\.thumbnail|forbidden.*thumbnail|thumbnails.*forbidden/i.test(body) || (status === 403 && /thumbnail/i.test(body)))
    return new StudioError("permission", "youtube: custom thumbnails need a verified channel (YouTube Studio → Settings → Channel → Feature eligibility)");
  if (/bannerAlbumFull|imageTooSmall|imageFormatUnsupported|bannerImageTooSmall|invalidBannerImage/i.test(body))
    return new StudioError("invalid", "youtube: the banner must be a JPG or PNG, at least 2048×1152 and under 6 MB");
  return errorFromStatus(status, msg);
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const get = (f: FetchLike, token: string, url: string) => requestJson(f, url, { headers: bearer(token) }, youtubeManageError);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const clean = (s: string, max: number) => s.replace(/[<>]/g, "").slice(0, max);

// ---------------------------------------------------------------------------
// Channel
// ---------------------------------------------------------------------------

export interface YouTubeChannel {
  id: string;
  title: string;
  handle: string;
  picture: string;
  subscribers: number;
  views: number;
  videos: number;
  hiddenSubscribers: boolean;
  description: string;
  keywords: string;
  country: string;
  trailer: string;
  banner: string;
  uploadsPlaylist: string;
}

export async function getChannel(f: FetchLike, token: string, channelId: string): Promise<YouTubeChannel> {
  const j = await get(f, token, `${API}/channels?part=snippet,statistics,brandingSettings,contentDetails&id=${encodeURIComponent(channelId)}`);
  const c = obj(((j.items as unknown[]) ?? [])[0]);
  if (!c.id) throw new StudioError("invalid", "youtube: the channel was not found; connect it again");
  const sn = obj(c.snippet), st = obj(c.statistics), br = obj(obj(c.brandingSettings).channel), img = obj(obj(c.brandingSettings).image);
  return {
    id: str(c.id),
    title: str(sn.title),
    handle: str(sn.customUrl),
    picture: str(obj(obj(sn.thumbnails).default).url),
    subscribers: num(st.subscriberCount),
    views: num(st.viewCount),
    videos: num(st.videoCount),
    hiddenSubscribers: st.hiddenSubscriberCount === true,
    description: str(br.description ?? sn.description),
    keywords: str(br.keywords),
    country: str(br.country ?? sn.country),
    trailer: str(br.unsubscribedTrailer),
    banner: str(img.bannerExternalUrl),
    uploadsPlaylist: str(obj(obj(c.contentDetails).relatedPlaylists).uploads),
  };
}

/**
 * YouTube replaces the whole brandingSettings part on update, so the current values are read first
 * and only the fields given here change.
 */
export async function updateChannelLook(
  f: FetchLike,
  token: string,
  channelId: string,
  change: { description?: string; keywords?: string; country?: string; trailer?: string; bannerUrl?: string },
): Promise<void> {
  const j = await get(f, token, `${API}/channels?part=brandingSettings&id=${encodeURIComponent(channelId)}`);
  const cur = obj(obj(((j.items as unknown[]) ?? [])[0]).brandingSettings);
  const channel = { ...obj(cur.channel) };
  if (change.description !== undefined) channel.description = clean(change.description, 1000);
  if (change.keywords !== undefined) channel.keywords = clean(change.keywords, 500);
  if (change.country !== undefined) {
    if (change.country && !/^[A-Z]{2}$/.test(change.country)) throw new StudioError("invalid", "youtube: country must be a 2-letter code, e.g. US");
    if (change.country) channel.country = change.country;
    else delete channel.country;
  }
  if (change.trailer !== undefined) {
    if (change.trailer && !/^[A-Za-z0-9_-]{6,20}$/.test(change.trailer)) throw new StudioError("invalid", "youtube: choose a trailer from your videos");
    if (change.trailer) channel.unsubscribedTrailer = change.trailer;
    else delete channel.unsubscribedTrailer;
  }
  const body: Record<string, unknown> = { id: channelId, brandingSettings: { ...cur, channel } };
  if (change.bannerUrl) (body.brandingSettings as Record<string, unknown>).image = { bannerExternalUrl: change.bannerUrl };
  await requestJson(f, `${API}/channels?part=brandingSettings`, { method: "PUT", headers: bearer(token), json: body }, youtubeManageError);
}

async function uploadMedia(f: FetchLike, token: string, url: string, bytes: Buffer, mime: string): Promise<Record<string, unknown>> {
  return requestJson(f, url, { method: "POST", headers: { ...bearer(token), "content-type": mime }, body: new Uint8Array(bytes), timeoutMs: 120_000 }, youtubeManageError);
}

/** Banner: upload the picture, then point the channel at it. */
export async function setChannelBanner(f: FetchLike, token: string, channelId: string, image: { bytes: Buffer; mime: string; width: number | null; height: number | null }): Promise<void> {
  if (!/^image\/(jpeg|png)$/.test(image.mime)) throw new StudioError("invalid", "youtube: the banner must be a JPG or PNG");
  if (image.bytes.length > 6 * 1024 * 1024) throw new StudioError("invalid", "youtube: the banner must be under 6 MB");
  if (image.width && image.height && (image.width < 2048 || image.height < 1152)) throw new StudioError("invalid", "youtube: the banner must be at least 2048×1152 pixels (2560×1440 is best)");
  const up = await uploadMedia(f, token, `${UPLOAD}/channelBanners/insert?uploadType=media&channelId=${encodeURIComponent(channelId)}`, image.bytes, image.mime);
  const url = str(up.url);
  if (!url) throw new StudioError("unavailable", "youtube: the banner upload returned no address");
  await updateChannelLook(f, token, channelId, { bannerUrl: url });
}

/** Watermark (the small "subscribe" picture shown on every video), for the whole length of videos. */
export async function setWatermark(f: FetchLike, token: string, channelId: string, image: { bytes: Buffer; mime: string }): Promise<void> {
  if (!/^image\/(jpeg|png|gif|bmp)$/.test(image.mime)) throw new StudioError("invalid", "youtube: the watermark must be a PNG, JPG, GIF or BMP");
  if (image.bytes.length > 1024 * 1024) throw new StudioError("invalid", "youtube: the watermark must be under 1 MB (150×150 is best)");
  const boundary = `mip${Date.now().toString(36)}`;
  const meta = JSON.stringify({ timing: { type: "offsetFromStart", offsetMs: 0 }, position: { type: "corner", cornerPosition: "bottomRight" } });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\ncontent-type: ${image.mime}\r\n\r\n`),
    image.bytes,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  await uploadMedia(f, token, `${UPLOAD}/watermarks/set?uploadType=multipart&channelId=${encodeURIComponent(channelId)}`, body, `multipart/related; boundary=${boundary}`);
}

export async function removeWatermark(f: FetchLike, token: string, channelId: string): Promise<void> {
  await requestJson(f, `${API}/watermarks/unset?channelId=${encodeURIComponent(channelId)}`, { method: "POST", headers: bearer(token) }, youtubeManageError);
}

// ---------------------------------------------------------------------------
// Videos and playlists
// ---------------------------------------------------------------------------

export interface YouTubeVideo {
  id: string;
  title: string;
  description: string;
  tags: string[];
  thumbnail: string;
  privacy: "public" | "unlisted" | "private";
  publishAt: string | null;
  publishedAt: string;
  views: number;
  likes: number;
  comments: number;
}

function toVideo(v: Record<string, unknown>): YouTubeVideo {
  const sn = obj(v.snippet), st = obj(v.status), stats = obj(v.statistics), th = obj(sn.thumbnails);
  const privacy = str(st.privacyStatus);
  return {
    id: str(v.id),
    title: str(sn.title),
    description: str(sn.description),
    tags: Array.isArray(sn.tags) ? (sn.tags as unknown[]).map(str) : [],
    thumbnail: str(obj(th.medium).url || obj(th.default).url),
    privacy: privacy === "public" || privacy === "unlisted" ? privacy : "private",
    publishAt: str(st.publishAt) || null,
    publishedAt: str(sn.publishedAt),
    views: num(stats.viewCount),
    likes: num(stats.likeCount),
    comments: num(stats.commentCount),
  };
}

/** Latest uploads (including private and scheduled ones), newest first. */
export async function listVideos(f: FetchLike, token: string, uploadsPlaylist: string, pageToken?: string): Promise<{ videos: YouTubeVideo[]; next: string | null }> {
  if (!uploadsPlaylist) return { videos: [], next: null };
  const p = await get(f, token, `${API}/playlistItems?part=contentDetails&maxResults=25&playlistId=${encodeURIComponent(uploadsPlaylist)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`);
  const ids = ((p.items as unknown[]) ?? []).map((i) => str(obj(obj(i).contentDetails).videoId)).filter(Boolean);
  if (ids.length === 0) return { videos: [], next: null };
  const v = await get(f, token, `${API}/videos?part=snippet,status,statistics&id=${ids.join(",")}`);
  const byId = new Map(((v.items as unknown[]) ?? []).map((x) => [str(obj(x).id), toVideo(obj(x))]));
  return { videos: ids.map((id) => byId.get(id)).filter((x): x is YouTubeVideo => Boolean(x)), next: str(p.nextPageToken) || null };
}

const WRITABLE_STATUS = ["privacyStatus", "publishAt", "embeddable", "license", "publicStatsViewable", "selfDeclaredMadeForKids", "containsSyntheticMedia"];

/**
 * Change a video's title, description, tags, privacy and release time. YouTube replaces the whole
 * snippet and status parts, so the current values are read first and kept where not changed.
 */
export async function updateVideo(
  f: FetchLike,
  token: string,
  videoId: string,
  change: { title: string; description: string; tags: string[]; privacy: "public" | "unlisted" | "private"; publishAt: string | null },
): Promise<void> {
  const title = clean(change.title.trim(), 100);
  if (!title) throw new StudioError("invalid", "youtube: the title cannot be empty");
  const j = await get(f, token, `${API}/videos?part=snippet,status&id=${encodeURIComponent(videoId)}`);
  const cur = obj(((j.items as unknown[]) ?? [])[0]);
  if (!cur.id) throw new StudioError("invalid", "youtube: the video was not found");
  const sn = obj(cur.snippet);
  const tags = change.tags.map((t) => clean(t.trim(), 100)).filter(Boolean);
  if (tags.join(",").length > 500) throw new StudioError("invalid", "youtube: tags may be 500 characters in total");
  const status: Record<string, unknown> = {};
  for (const k of WRITABLE_STATUS) if (obj(cur.status)[k] !== undefined) status[k] = obj(cur.status)[k];
  status.privacyStatus = change.privacy;
  delete status.publishAt;
  if (change.publishAt) {
    const at = new Date(change.publishAt);
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 60_000) throw new StudioError("invalid", "youtube: the release time must be in the future");
    status.privacyStatus = "private"; // YouTube's rule: a scheduled video stays private until its time
    status.publishAt = at.toISOString();
  }
  await requestJson(
    f,
    `${API}/videos?part=snippet,status`,
    {
      method: "PUT",
      headers: bearer(token),
      json: {
        id: videoId,
        snippet: { title, description: clean(change.description, 5000), tags, categoryId: str(sn.categoryId) || "22", ...(sn.defaultLanguage ? { defaultLanguage: sn.defaultLanguage } : {}) },
        status,
      },
    },
    youtubeManageError,
  );
}

export async function setThumbnail(f: FetchLike, token: string, videoId: string, image: { bytes: Buffer; mime: string }): Promise<void> {
  if (!/^image\/(jpeg|png)$/.test(image.mime)) throw new StudioError("invalid", "youtube: the thumbnail must be a JPG or PNG");
  if (image.bytes.length > 2 * 1024 * 1024) throw new StudioError("invalid", "youtube: the thumbnail must be under 2 MB (1280×720 is best)");
  await uploadMedia(f, token, `${UPLOAD}/thumbnails/set?uploadType=media&videoId=${encodeURIComponent(videoId)}`, image.bytes, image.mime);
}

export interface YouTubePlaylist {
  id: string;
  title: string;
  count: number;
  privacy: string;
}

export async function listPlaylists(f: FetchLike, token: string): Promise<YouTubePlaylist[]> {
  const j = await get(f, token, `${API}/playlists?part=snippet,contentDetails,status&mine=true&maxResults=50`);
  return ((j.items as unknown[]) ?? []).map((x) => {
    const p = obj(x);
    return { id: str(p.id), title: str(obj(p.snippet).title), count: num(obj(p.contentDetails).itemCount), privacy: str(obj(p.status).privacyStatus) };
  });
}

export async function createPlaylist(f: FetchLike, token: string, title: string, privacy: "public" | "unlisted" | "private"): Promise<string> {
  const t = clean(title.trim(), 150);
  if (!t) throw new StudioError("invalid", "youtube: give the playlist a name");
  const j = await requestJson(f, `${API}/playlists?part=snippet,status`, { method: "POST", headers: bearer(token), json: { snippet: { title: t }, status: { privacyStatus: privacy } } }, youtubeManageError);
  return str(j.id);
}

export async function addToPlaylist(f: FetchLike, token: string, playlistId: string, videoId: string): Promise<void> {
  await requestJson(
    f,
    `${API}/playlistItems?part=snippet`,
    { method: "POST", headers: bearer(token), json: { snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } } },
    youtubeManageError,
  );
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

export interface YouTubeComment {
  threadId: string;
  commentId: string;
  videoId: string;
  author: string;
  text: string;
  at: string;
  likes: number;
  replies: { author: string; text: string; at: string }[];
}

export async function listComments(f: FetchLike, token: string, channelId: string): Promise<YouTubeComment[]> {
  const j = await get(f, token, `${API}/commentThreads?part=snippet,replies&maxResults=30&order=time&textFormat=plainText&allThreadsRelatedToChannelId=${encodeURIComponent(channelId)}`);
  return ((j.items as unknown[]) ?? []).map((x) => {
    const th = obj(x), sn = obj(th.snippet), top = obj(sn.topLevelComment), ts = obj(top.snippet);
    return {
      threadId: str(th.id),
      commentId: str(top.id),
      videoId: str(sn.videoId),
      author: str(ts.authorDisplayName),
      text: str(ts.textDisplay ?? ts.textOriginal),
      at: str(ts.publishedAt),
      likes: num(ts.likeCount),
      replies: ((obj(th.replies).comments as unknown[]) ?? []).map((r) => {
        const rs = obj(obj(r).snippet);
        return { author: str(rs.authorDisplayName), text: str(rs.textDisplay ?? rs.textOriginal), at: str(rs.publishedAt) };
      }),
    };
  });
}

export async function replyToComment(f: FetchLike, token: string, parentId: string, text: string): Promise<void> {
  const t = text.trim().slice(0, 10_000);
  if (!t) throw new StudioError("invalid", "youtube: write a reply first");
  await requestJson(f, `${API}/comments?part=snippet`, { method: "POST", headers: bearer(token), json: { snippet: { parentId, textOriginal: t } } }, youtubeManageError);
}

/** Hide = "hold for review": the comment disappears from the video until approved in YouTube Studio. */
export async function hideComment(f: FetchLike, token: string, commentId: string): Promise<void> {
  await requestJson(f, `${API}/comments/setModerationStatus?id=${encodeURIComponent(commentId)}&moderationStatus=heldForReview`, { method: "POST", headers: bearer(token) }, youtubeManageError);
}

// ---------------------------------------------------------------------------
// Statistics (YouTube Analytics)
// ---------------------------------------------------------------------------

export interface YouTubeStats {
  totals: { views: number; minutes: number; avgSeconds: number; gained: number; lost: number };
  daily: { day: string; views: number }[];
  topVideos: { videoId: string; views: number; minutes: number }[];
  sources: { source: string; views: number }[];
}

async function report(f: FetchLike, token: string, q: Record<string, string>): Promise<{ headers: string[]; rows: unknown[][] }> {
  const u = new URL(ANALYTICS);
  u.search = new URLSearchParams({ ids: "channel==MINE", ...q }).toString();
  const j = await get(f, token, u.toString());
  return { headers: ((j.columnHeaders as unknown[]) ?? []).map((h) => str(obj(h).name)), rows: ((j.rows as unknown[][]) ?? []) };
}

export async function getStats(f: FetchLike, token: string, startDate: string, endDate: string): Promise<YouTubeStats> {
  const range = { startDate, endDate };
  const [tot, day, top, src] = await Promise.all([
    report(f, token, { ...range, metrics: "views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost" }),
    report(f, token, { ...range, metrics: "views", dimensions: "day", sort: "day" }),
    report(f, token, { ...range, metrics: "views,estimatedMinutesWatched", dimensions: "video", sort: "-views", maxResults: "10" }),
    report(f, token, { ...range, metrics: "views", dimensions: "insightTrafficSourceType", sort: "-views" }),
  ]);
  const t = tot.rows[0] ?? [];
  return {
    totals: { views: num(t[0]), minutes: num(t[1]), avgSeconds: num(t[2]), gained: num(t[3]), lost: num(t[4]) },
    daily: day.rows.map((r) => ({ day: str(r[0]), views: num(r[1]) })),
    topVideos: top.rows.map((r) => ({ videoId: str(r[0]), views: num(r[1]), minutes: num(r[2]) })),
    sources: src.rows.map((r) => ({ source: str(r[0]), views: num(r[1]) })),
  };
}

/** Titles for a list of video ids (for the top-videos list). */
export async function videoTitles(f: FetchLike, token: string, ids: string[]): Promise<Map<string, string>> {
  const clean = ids.filter((id) => /^[A-Za-z0-9_-]{6,20}$/.test(id)).slice(0, 50);
  if (clean.length === 0) return new Map();
  const j = await get(f, token, `${API}/videos?part=snippet&id=${clean.join(",")}`);
  return new Map(((j.items as unknown[]) ?? []).map((x) => [str(obj(x).id), str(obj(obj(x).snippet).title)]));
}
