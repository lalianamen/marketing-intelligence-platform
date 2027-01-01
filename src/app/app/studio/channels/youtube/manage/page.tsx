import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getLocale, getT } from "@/server/i18n";
import { INTL_TAG, tk, type TFunction } from "@/lib/i18n";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { listStudioAccounts, usableAccount } from "@/server/studio/accounts";
import { listMedia, type MediaItem } from "@/server/studio/data";
import { StudioError } from "@/server/studio/http";
import {
  getChannel,
  getStats,
  listComments,
  listPlaylists,
  listVideos,
  videoTitles,
  YT_MANAGE_RECONNECT,
  type YouTubeChannel,
} from "@/server/studio/youtubeManage";
import { KpiCard } from "@/components/Kpi";
import { BarList, LineChart } from "@/components/Charts";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Badge, Card, Notice } from "@/components/ui";
import {
  addToPlaylistAction,
  createPlaylistAction,
  hideCommentAction,
  removeWatermarkAction,
  replyCommentAction,
  saveChannelLookAction,
  setBannerAction,
  setThumbnailAction,
  setWatermarkAction,
  updateVideoAction,
} from "./actions";

export const dynamic = "force-dynamic";

const VIEWS = [
  { id: "stats", label: tk("Statistics") },
  { id: "look", label: tk("Channel look") },
  { id: "videos", label: tk("Videos and playlists") },
  { id: "comments", label: tk("Comments") },
] as const;
type View = (typeof VIEWS)[number]["id"];

const SOURCES: Record<string, string> = {
  YT_SEARCH: tk("YouTube search"),
  SUGGESTED: tk("Suggested videos"),
  BROWSE: tk("Home and subscriptions"),
  EXT_URL: tk("Other websites"),
  NO_LINK_OTHER: tk("Direct or unknown"),
  SHORTS: tk("Shorts feed"),
  PLAYLIST: tk("Playlists"),
  YT_CHANNEL: tk("Channel pages"),
  NOTIFICATION: tk("Notifications"),
  SUBSCRIBER: tk("Subscriptions"),
  YT_OTHER_PAGE: tk("Other YouTube pages"),
  ADVERTISING: tk("YouTube ads"),
  END_SCREEN: tk("End screens"),
  HASHTAGS: tk("Hashtags"),
  RELATED_VIDEO: tk("Related videos"),
};

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";

function Hidden({ account, view }: { account: string; view: View }) {
  return (
    <>
      <input type="hidden" name="account" value={account} />
      <input type="hidden" name="view" value={view} />
    </>
  );
}

function ImagePicker({ images, t, name = "media", hint }: { images: MediaItem[]; t: TFunction; name?: string; hint?: (m: MediaItem) => string }) {
  return (
    <select name={name} required className={input} defaultValue="">
      <option value="" disabled>
        {images.length ? t("Choose a picture from the library") : t("No pictures in the library yet")}
      </option>
      {images.map((m) => (
        <option key={m.id} value={m.id}>
          {m.file_name}
          {m.width && m.height ? ` · ${m.width}×${m.height}` : ""}
          {hint ? hint(m) : ""}
        </option>
      ))}
    </select>
  );
}

function localInput(iso: string | null, tz: string): string {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const g = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}

// Ad Studio → YouTube: manage a connected channel (statistics, look, videos and playlists, comments).
export default async function YouTubePage({ searchParams }: { searchParams: Promise<{ ch?: string; view?: string; ok?: string; error?: string; page?: string; days?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCompanyContext("studio");
  const t = await getT();
  const tag = INTL_TAG[await getLocale()];
  const n = (v: number) => v.toLocaleString(tag);
  const db = getPool();
  const channels = (await listStudioAccounts(db, ctx.company.id)).filter((a) => a.platform === "youtube");
  const manage = ctx.access === "manage";
  const view: View = (VIEWS.some((v) => v.id === sp.view) ? sp.view : "stats") as View;

  if (channels.length === 0) {
    return (
      <div className="space-y-5">
        <a href="/app/studio/channels" className="text-sm text-brand-700 hover:underline">← {t("Connectors")}</a>
        <Card title={t("No YouTube channel connected yet")}>
          <p className="text-sm text-gray-600">{t("Connect your channel or create a new one; then you can manage it here.")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href="/app/studio/channels" className="min-h-11 inline-flex items-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700">{t("Connect YouTube")}</a>
            <a href="/app/studio/channels/youtube" className="min-h-11 inline-flex items-center rounded-xl bg-white px-4 py-2 text-[15px] font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-50">{t("Create a new channel")}</a>
          </div>
        </Card>
      </div>
    );
  }

  const account = channels.find((c) => c.id === sp.ch) ?? channels[0]!;
  const cfg = await loadConfigWithKeys(db);
  let channel: YouTubeChannel | null = null;
  let token = "";
  let loadError = "";
  try {
    const acc = await usableAccount(db, cfg, ctx.company.id, account.id);
    token = acc.token;
    channel = await getChannel(fetch, token, acc.external_id);
  } catch (e) {
    loadError = e instanceof StudioError ? e.message.replace(/^youtube: /, "") : t("YouTube did not answer. Please try again.");
  }
  const href = (q: Record<string, string>) => `/app/studio/channels/youtube/manage?${new URLSearchParams({ ch: account.id, ...q })}`;
  const reconnect = (msg: string) => msg === YT_MANAGE_RECONNECT.replace(/^youtube: /, "") || /reconnect|sign-in expired/i.test(msg);

  return (
    <div className="space-y-5">
      <a href="/app/studio/channels" className="text-sm text-brand-700 hover:underline">← {t("Connectors")}</a>
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && (
        <Notice tone="red">
          {t(sp.error)}
          {reconnect(sp.error) && (
            <a href={`/api/studio/oauth/google/start?company=${ctx.company.id}`} className="ml-2 font-medium underline">{t("Reconnect now")}</a>
          )}
        </Notice>
      )}

      {channels.length > 1 && (
        <form className="flex items-center gap-2 text-sm">
          <span className="text-gray-600">{t("Channel")}</span>
          <select name="ch" defaultValue={account.id} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
            {channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input type="hidden" name="view" value={view} />
          <button className="inline-flex items-center justify-center min-h-11 rounded-xl px-4 py-2 text-[15px] text-brand-700 ring-1 ring-gray-300">{t("Open")}</button>
        </form>
      )}

      {loadError || !channel ? (
        <Notice tone="red">
          {t(loadError)}
          {reconnect(loadError) && (
            <a href={`/api/studio/oauth/google/start?company=${ctx.company.id}`} className="ml-2 font-medium underline">{t("Reconnect now")}</a>
          )}
        </Notice>
      ) : (
        <>
          <section className="flex flex-wrap items-center gap-4 rounded-xl border border-gray-200 bg-white p-4" data-testid="yt-channel">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {channel.picture && <img src={channel.picture} alt="" className="h-14 w-14 rounded-full" />}
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold text-gray-900">{channel.title}</p>
              <p className="text-sm text-gray-500">{channel.handle}</p>
            </div>
            <div className="flex gap-6 text-sm">
              <span><b>{channel.hiddenSubscribers ? "—" : n(channel.subscribers)}</b> {t("subscribers")}</span>
              <span><b>{n(channel.views)}</b> {t("views")}</span>
              <span><b>{n(channel.videos)}</b> {t("videos")}</span>
            </div>
            <a href={`https://studio.youtube.com/channel/${channel.id}`} target="_blank" rel="noopener noreferrer" className="text-sm text-brand-700 hover:underline">YouTube Studio ↗</a>
          </section>

          <nav className="flex flex-wrap gap-2" aria-label="YouTube">
            {VIEWS.map((v) => (
              <a key={v.id} href={href({ view: v.id })} aria-current={v.id === view ? "page" : undefined}
                className={`rounded-full px-3 py-1 text-sm ${v.id === view ? "bg-red-600 text-white" : "bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50"}`}>
                {t(v.label)}
              </a>
            ))}
          </nav>

          {view === "stats" && <StatsView t={t} n={n} token={token} days={sp.days === "90" ? 90 : sp.days === "7" ? 7 : 28} href={href} />}
          {view === "look" && <LookView t={t} token={token} channel={channel} account={account.id} manage={manage} images={(await listMedia(db, ctx.company.id)).filter((m) => m.kind === "image")} />}
          {view === "videos" && (
            <VideosView t={t} n={n} token={token} channel={channel} account={account.id} manage={manage} tz={ctx.company.timezone} page={sp.page} href={href}
              images={(await listMedia(db, ctx.company.id)).filter((m) => m.kind === "image")} />
          )}
          {view === "comments" && <CommentsView t={t} token={token} channel={channel} account={account.id} manage={manage} tag={tag} />}
        </>
      )}
    </div>
  );
}

async function StatsView({ t, n, token, days, href }: { t: TFunction; n: (v: number) => string; token: string; days: number; href: (q: Record<string, string>) => string }) {
  const end = new Date(Date.now() - 86_400_000);
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  const d = (x: Date) => x.toISOString().slice(0, 10);
  let stats;
  try {
    stats = await getStats(fetch, token, d(start), d(end));
  } catch (e) {
    const msg = e instanceof StudioError ? e.message.replace(/^youtube: /, "") : t("YouTube did not answer. Please try again.");
    return <Notice tone="red">{t(msg)}</Notice>;
  }
  const titles = await videoTitles(fetch, token, stats.topVideos.map((v) => v.videoId)).catch(() => new Map<string, string>());
  const s = stats.totals;
  return (
    <div className="space-y-4" data-testid="yt-stats">
      <div className="flex gap-2 text-sm">
        {[7, 28, 90].map((x) => (
          <a key={x} href={href({ view: "stats", days: String(x) })} className={`rounded-lg px-2.5 py-1 ${x === days ? "bg-gray-900 text-white" : "bg-white ring-1 ring-gray-200"}`}>
            {t("{n} days", { n: x })}
          </a>
        ))}
        <span className="self-center text-xs text-gray-500">{t("YouTube statistics arrive with a delay of 1–2 days.")}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label={tk("Views")} value={n(s.views)} />
        <KpiCard label={tk("Watch time, hours")} value={n(Math.round(s.minutes / 60))} />
        <KpiCard label={tk("Average view")} value={`${Math.floor(s.avgSeconds / 60)}:${String(Math.round(s.avgSeconds % 60)).padStart(2, "0")}`} />
        <KpiCard label={tk("Subscribers")} value={`${s.gained - s.lost >= 0 ? "+" : ""}${n(s.gained - s.lost)}`} hint={t("+{g} new, −{l} left", { g: s.gained, l: s.lost })} />
      </div>
      <Card>
        <LineChart title={t("Views by day")} points={stats.daily.map((x) => ({ x: x.day, y: x.views }))} format={n} />
        {stats.daily.length === 0 && <p className="text-sm text-gray-500">{t("No views in this period yet.")}</p>}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          {stats.topVideos.length ? (
            <BarList title={t("Top videos")} items={stats.topVideos.map((v) => ({ label: titles.get(v.videoId) ?? v.videoId, value: v.views, note: t("{h} h watched", { h: n(Math.round(v.minutes / 60)) }) }))} format={n} />
          ) : <p className="text-sm text-gray-500">{t("No views in this period yet.")}</p>}
        </Card>
        <Card>
          {stats.sources.length ? (
            <BarList title={t("Where viewers come from")} items={stats.sources.map((x) => ({ label: t(SOURCES[x.source] ?? x.source), value: x.views }))} format={n} />
          ) : <p className="text-sm text-gray-500">{t("No views in this period yet.")}</p>}
        </Card>
      </div>
    </div>
  );
}

async function LookView({ t, token, channel, account, manage, images }: { t: TFunction; token: string; channel: YouTubeChannel; account: string; manage: boolean; images: MediaItem[] }) {
  const recent = await listVideos(fetch, token, channel.uploadsPlaylist).then((r) => r.videos.filter((v) => v.privacy !== "private")).catch(() => []);
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="yt-look">
      <Card title={t("About the channel")}>
        <form action={saveChannelLookAction} className="space-y-3 text-sm">
          <Hidden account={account} view="look" />
          <label className="block">
            <span className="font-medium text-gray-800">{t("Description")}</span>
            <textarea name="description" rows={6} maxLength={1000} defaultValue={channel.description} disabled={!manage} className={input} />
            <span className="text-xs text-gray-500">{t("What the channel is about, your area and phone. Up to 1,000 characters.")}</span>
          </label>
          <label className="block">
            <span className="font-medium text-gray-800">{t("Keywords")}</span>
            <input name="keywords" maxLength={500} defaultValue={channel.keywords} disabled={!manage} className={input} placeholder="hvac &quot;los angeles&quot; ac repair" />
            <span className="text-xs text-gray-500">{t("Separate with spaces; put phrases in quotes.")}</span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="font-medium text-gray-800">{t("Country")}</span>
              <input name="country" maxLength={2} defaultValue={channel.country} disabled={!manage} className={input} placeholder="US" />
            </label>
            <label className="block">
              <span className="font-medium text-gray-800">{t("Trailer for new visitors")}</span>
              <select name="trailer" defaultValue={channel.trailer} disabled={!manage} className={input}>
                <option value="">{t("No trailer")}</option>
                {recent.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
              </select>
            </label>
          </div>
          <p className="text-xs text-gray-500">{t("The channel name and @handle are changed only in YouTube Studio (YouTube's rule).")}</p>
          {manage && <SubmitButton pendingText={t("Saving…")}>{t("Save on YouTube")}</SubmitButton>}
        </form>
      </Card>
      <div className="space-y-4">
        <Card title={t("Banner")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {channel.banner ? <img src={`${channel.banner}=w1060`} alt="" className="mb-3 w-full rounded-lg" /> : <p className="mb-3 text-sm text-gray-500">{t("No banner yet.")}</p>}
          {manage && (
            <form action={setBannerAction} className="space-y-2 text-sm">
              <Hidden account={account} view="look" />
              <ImagePicker images={images} t={t} hint={(m) => (m.width && m.height && (m.width < 2048 || m.height < 1152) ? ` · ${t("too small")}` : "")} />
              <p className="text-xs text-gray-500">{t("JPG or PNG, at least 2048×1152 (2560×1440 is best), under 6 MB. Upload it to the Library first.")}</p>
              <SubmitButton pendingText={t("Uploading…")}>{t("Set as banner")}</SubmitButton>
            </form>
          )}
        </Card>
        <Card title={t("Watermark")}>
          <p className="mb-3 text-sm text-gray-600">{t("A small picture (usually your logo) in the corner of every video; viewers click it to subscribe.")}</p>
          {manage && (
            <div className="space-y-2">
              <form action={setWatermarkAction} className="space-y-2 text-sm">
                <Hidden account={account} view="look" />
                <ImagePicker images={images} t={t} />
                <p className="text-xs text-gray-500">{t("Square PNG, 150×150 is best, under 1 MB.")}</p>
                <SubmitButton pendingText={t("Uploading…")}>{t("Set watermark")}</SubmitButton>
              </form>
              <ConfirmButton action={removeWatermarkAction} fields={{ account, view: "look" }} label={t("Remove watermark")} title={t("Remove the watermark?")} lines={[t("It disappears from all your videos.")]} confirmLabel={t("Remove")} pendingLabel={t("Removing…")} triggerClassName="text-xs text-red-700 hover:underline" />
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

async function VideosView({ t, n, token, channel, account, manage, tz, page, href, images }: {
  t: TFunction; n: (v: number) => string; token: string; channel: YouTubeChannel; account: string; manage: boolean; tz: string; page?: string; href: (q: Record<string, string>) => string; images: MediaItem[];
}) {
  const [{ videos, next }, playlists] = await Promise.all([listVideos(fetch, token, channel.uploadsPlaylist, page), listPlaylists(fetch, token).catch(() => [])]);
  const PRIV: Record<string, { tone: "green" | "amber" | "gray"; label: string }> = {
    public: { tone: "green", label: tk("Public") },
    unlisted: { tone: "amber", label: tk("Unlisted") },
    private: { tone: "gray", label: tk("Private") },
  };
  return (
    <div className="space-y-4" data-testid="yt-videos">
      <Card title={t("Videos")} actions={<a href="/app/studio" className="text-sm text-brand-700 hover:underline">{t("Upload a new video")} →</a>}>
        {videos.length === 0 && <p className="text-sm text-gray-500">{t("No videos yet. Upload one in Publish.")}</p>}
        <ul className="divide-y divide-gray-100">
          {videos.map((v) => (
            <li key={v.id} className="py-3" data-testid="yt-video">
              <div className="flex flex-wrap items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {v.thumbnail && <img src={v.thumbnail} alt="" className="h-16 w-28 rounded object-cover" />}
                <div className="min-w-0 flex-1">
                  <a href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noopener noreferrer" className="font-medium text-gray-900 hover:underline">{v.title}</a>
                  <p className="text-xs text-gray-500">
                    {n(v.views)} {t("views")} · {n(v.likes)} {t("likes")} · {n(v.comments)} {t("comments")}
                    {v.publishAt && ` · ${t("goes public {when}", { when: new Date(v.publishAt).toLocaleString("en-US", { timeZone: tz, dateStyle: "medium", timeStyle: "short" }) })}`}
                  </p>
                </div>
                <Badge tone={PRIV[v.privacy]!.tone}>{t(PRIV[v.privacy]!.label)}</Badge>
              </div>
              {manage && (
                <details className="mt-2 rounded-lg bg-gray-50 p-3 text-sm">
                  <summary className="cursor-pointer text-brand-700">{t("Edit")}</summary>
                  <form action={updateVideoAction} className="mt-3 space-y-2">
                    <Hidden account={account} view="videos" />
                    <input type="hidden" name="video" value={v.id} />
                    <label className="block"><span className="text-gray-700">{t("Title")}</span><input name="title" required maxLength={100} defaultValue={v.title} className={input} /></label>
                    <label className="block"><span className="text-gray-700">{t("Description")}</span><textarea name="description" rows={4} maxLength={5000} defaultValue={v.description} className={input} /></label>
                    <label className="block"><span className="text-gray-700">{t("Tags (comma separated)")}</span><input name="tags" defaultValue={v.tags.join(", ")} className={input} /></label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-gray-700">{t("Who can see it")}</span>
                        <select name="privacy" defaultValue={v.privacy} className={input}>
                          <option value="public">{t("Public")}</option>
                          <option value="unlisted">{t("Unlisted")}</option>
                          <option value="private">{t("Private")}</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="text-gray-700">{t("Go public at (optional, {tz})", { tz })}</span>
                        <input type="datetime-local" name="publish_at" defaultValue={localInput(v.publishAt, tz)} className={input} />
                      </label>
                    </div>
                    <p className="text-xs text-gray-500">{t("With a time set, the video stays private and YouTube makes it public at that time.")}</p>
                    <SubmitButton pendingText={t("Saving…")}>{t("Save on YouTube")}</SubmitButton>
                  </form>
                  <div className="mt-3 grid gap-3 border-t border-gray-200 pt-3 sm:grid-cols-2">
                    <form action={setThumbnailAction} className="space-y-2">
                      <Hidden account={account} view="videos" />
                      <input type="hidden" name="video" value={v.id} />
                      <span className="text-gray-700">{t("Thumbnail")}</span>
                      <ImagePicker images={images} t={t} />
                      <p className="text-xs text-gray-500">{t("JPG or PNG, 1280×720, under 2 MB. Needs a verified channel.")}</p>
                      <SubmitButton pendingText={t("Uploading…")}>{t("Set thumbnail")}</SubmitButton>
                    </form>
                    {playlists.length > 0 && (
                      <form action={addToPlaylistAction} className="space-y-2">
                        <Hidden account={account} view="videos" />
                        <input type="hidden" name="video" value={v.id} />
                        <span className="text-gray-700">{t("Add to playlist")}</span>
                        <select name="playlist" className={input}>{playlists.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select>
                        <SubmitButton pendingText={t("Adding…")}>{t("Add")}</SubmitButton>
                      </form>
                    )}
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
        {(page || next) && (
          <div className="mt-3 flex gap-3 text-sm">
            {page && <a href={href({ view: "videos" })} className="text-brand-700 hover:underline">← {t("Newest")}</a>}
            {next && <a href={href({ view: "videos", page: next })} className="text-brand-700 hover:underline">{t("Older")} →</a>}
          </div>
        )}
      </Card>
      <Card title={t("Playlists")}>
        <ul className="mb-3 space-y-1 text-sm">
          {playlists.map((p) => (
            <li key={p.id} className="flex items-center gap-2">
              <a href={`https://www.youtube.com/playlist?list=${p.id}`} target="_blank" rel="noopener noreferrer" className="text-gray-900 hover:underline">{p.title}</a>
              <span className="text-xs text-gray-500">{t("{n} videos", { n: p.count })}</span>
            </li>
          ))}
          {playlists.length === 0 && <li className="text-gray-500">{t("No playlists yet.")}</li>}
        </ul>
        {manage && (
          <form action={createPlaylistAction} className="flex flex-wrap items-end gap-2 text-sm">
            <Hidden account={account} view="videos" />
            <label className="block flex-1"><span className="text-gray-700">{t("New playlist")}</span><input name="title" required maxLength={150} className={input} placeholder={t("e.g. AC repair tips")} /></label>
            <select name="privacy" defaultValue="public" className="rounded-lg border border-gray-300 px-2 py-2 text-sm">
              <option value="public">{t("Public")}</option>
              <option value="unlisted">{t("Unlisted")}</option>
              <option value="private">{t("Private")}</option>
            </select>
            <SubmitButton pendingText={t("Creating…")}>{t("Create")}</SubmitButton>
          </form>
        )}
      </Card>
    </div>
  );
}

async function CommentsView({ t, token, channel, account, manage, tag }: { t: TFunction; token: string; channel: YouTubeChannel; account: string; manage: boolean; tag: string }) {
  let list;
  try {
    list = await listComments(fetch, token, channel.id);
  } catch (e) {
    const msg = e instanceof StudioError ? e.message.replace(/^youtube: /, "") : t("YouTube did not answer. Please try again.");
    return <Notice tone="red">{t(msg)}</Notice>;
  }
  return (
    <Card title={t("Latest comments")}>
      {list.length === 0 && <p className="text-sm text-gray-500">{t("No comments yet.")}</p>}
      <ul className="divide-y divide-gray-100" data-testid="yt-comments">
        {list.map((c) => (
          <li key={c.threadId} className="py-3 text-sm">
            <p className="text-xs text-gray-500">
              <b className="text-gray-800">{c.author}</b> · {new Date(c.at).toLocaleString(tag, { dateStyle: "medium", timeStyle: "short" })} ·{" "}
              <a href={`https://www.youtube.com/watch?v=${c.videoId}&lc=${c.commentId}`} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">{t("open")} ↗</a>
            </p>
            <p className="mt-1 whitespace-pre-line text-gray-900">{c.text}</p>
            {c.replies.length > 0 && (
              <ul className="mt-2 space-y-1 border-l-2 border-gray-200 pl-3">
                {c.replies.map((r, i) => <li key={i} className="text-gray-700"><b className="text-xs">{r.author}:</b> {r.text}</li>)}
              </ul>
            )}
            {manage && (
              <div className="mt-2 flex flex-wrap items-start gap-2">
                <form action={replyCommentAction} className="flex flex-1 gap-2">
                  <Hidden account={account} view="comments" />
                  <input type="hidden" name="comment" value={c.commentId} />
                  <input name="text" required maxLength={2000} placeholder={t("Write a reply…")} className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm" />
                  <SubmitButton pendingText={t("Sending…")}>{t("Reply")}</SubmitButton>
                </form>
                <ConfirmButton action={hideCommentAction} fields={{ account, view: "comments", comment: c.commentId }} label={t("Hide")} title={t("Hide this comment?")} lines={[t("It disappears from the video. You can bring it back in YouTube Studio → Comments → Held for review.")]} confirmLabel={t("Hide")} pendingLabel={t("Hiding…")} triggerClassName="text-xs text-red-700 hover:underline" />
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
