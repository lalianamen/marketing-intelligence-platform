import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { loadConfig, studioStorageConfigured } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { loadLibraryResults } from "@/server/studio/fileResults";
import { compareResults, librarySort, libraryView, SORT_COOKIE, VIEW_COOKIE } from "@/lib/studio/fileResults";
import { FileResultsBrief, FileResultsTable, ResultsNotes } from "@/components/studio/FileResults";
import { LibraryView } from "@/components/studio/LibraryView";
import { listCampaigns, listMedia, listPosts } from "@/server/studio/data";
import { signedDownloadUrls } from "@/server/studio/storage";
import { StudioHeader, MediaThumb, fmtSize } from "@/components/studio/StudioTabs";
import { PLATFORMS } from "@/lib/studio/platforms";
import { MediaUploader } from "@/components/studio/MediaUploader";
import { ConfirmButton } from "@/components/ConfirmButton";
import { EmptyState, Notice } from "@/components/ui";
import { deleteMediaAction } from "./actions";
import { getT } from "@/server/i18n";
import { AppLink } from "@/components/AppLink";
import { KindBadge, MediaFilter, ShapeFilter } from "@/components/studio/MediaFilter";
import { SHAPES, hasShape, libraryHref, mediaKind, mediaShape, ratioLabel, type MediaShape } from "@/lib/studio/mediaFilter";
import { MagicLink } from "@/components/studio/MagicLink";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";

// Media library: every ad picture and video of the company. Each file has one "Place" button:
// tick where to post and where to advertise (with budget and dates) on the next page.
export default async function StudioLibraryPage({ searchParams }: { searchParams: Promise<{ removed?: string; kind?: string; shape?: string; error?: string; where?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const cfg = loadConfig();
  const ready = studioStorageConfigured(cfg);
  const all = ready ? await listMedia(getPool(), ctx.company.id) : [];
  // From the reach map: "Advertise here" carries the place into Place.
  const where = (sp.where ?? "").trim().slice(0, 120);
  const kind = mediaKind(sp.kind);
  const shape = mediaShape(sp.shape);
  const ofKind = kind ? all.filter((m) => m.kind === kind) : all;
  const ofShape = shape ? all.filter((m) => hasShape(m, shape)) : all;
  const shapeCounts = Object.fromEntries(SHAPES.map((s) => [s, ofKind.filter((m) => hasShape(m, s)).length])) as Record<MediaShape, number>;
  const videos = ofShape.filter((m) => m.kind === "video").length;
  const saved = await cookies();
  const view = libraryView(saved.get(VIEW_COOKIE)?.value);
  const sort = librarySort(saved.get(SORT_COOKIE)?.value);
  // Asks the ad platforms and GA4, so the files show at once and the numbers arrive after them.
  // Only "Most money first" has to wait: without the numbers there is no order.
  const results = (all.length ? loadConfigWithKeys().then((c) => loadLibraryResults(getPool(), c, ctx.company.id)) : Promise.resolve(null)).catch((err) => {
    console.error(JSON.stringify({ level: "error", msg: "studio.results_failed", error: String((err as Error)?.message ?? "").slice(0, 200) }));
    return null;
  });
  const media = ofKind.filter((m) => !shape || hasShape(m, shape));
  if (sort === "money") {
    const files = (await results)?.files ?? {};
    media.sort((a, b) => compareResults(files[a.id], files[b.id]));
  }
  const [urls, posts, campaigns] = ready
    ? await Promise.all([
        signedDownloadUrls(media.map((m) => m.storage_path)).catch(() => new Map<string, string>()),
        listPosts(getPool(), ctx.company.id),
        listCampaigns(getPool(), ctx.company.id),
      ])
    : [new Map<string, string>(), [], []];
  // Where each file already is: platforms it was posted to, and its ads (running or not).
  const placed = (id: string) => {
    const where = new Set<string>();
    for (const p of posts) if (p.media_ids.includes(id) && p.status !== "cancelled") for (const tg of p.targets) where.add(PLATFORMS[tg.platform as keyof typeof PLATFORMS]?.label ?? tg.platform);
    const ads = campaigns.filter((c) => c.media_ids.includes(id));
    return { where: [...where], ads: ads.length, running: ads.filter((c) => c.status === "active").length };
  };
  const manage = ctx.access === "manage";

  return (
    <div className="space-y-5">
      <StudioHeader section="content" title={t("Media library")} subtitle={t("Upload pictures and videos. Under each file press “Ad with AI”: say what you want, check and publish. Or press Place and set everything up yourself.")} />
      <PageHelp id="studio" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {where && <Notice tone="blue">{t("Ad for {place}: pick a picture or video and press either button under it. The place is already filled in.", { place: where })}</Notice>}
      {!ready && <Notice tone="amber">{t("File storage is not set up on this server yet (the administrator adds the Supabase service key).")}</Notice>}
      {sp.removed && <Notice tone="blue">{t("The file was removed from the library.")}</Notice>}
      {ready && manage && <MediaUploader maxMb={cfg.studio.maxUploadMb} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
      {all.length > 0 && <MediaFilter kind={kind} shape={shape} where={where} counts={{ all: ofShape.length, image: ofShape.length - videos, video: videos }} />}
      {all.length > 0 && <LibraryView view={view} sort={sort} />}
      </div>
      {(shape || SHAPES.some((s) => shapeCounts[s] > 0)) && <ShapeFilter kind={kind} shape={shape} where={where} counts={shapeCounts} />}
      {all.length > 0 && <Suspense><ResultsNotes results={results} /></Suspense>}
      {ready && all.length === 0 && (
        <EmptyState title={t("The library is empty")}>{t("Add your ad pictures and videos above. Then press Place under a file to publish it or turn it into an ad.")}</EmptyState>
      )}
      {all.length > 0 && media.length === 0 && (
        <EmptyState title={shape ? t("No files of this shape") : kind === "video" ? t("No videos yet") : t("No photos yet")}>
          <AppLink href={libraryHref(null, where)} className="font-medium text-brand-700 hover:underline">{t("Show all files")}</AppLink>
        </EmptyState>
      )}
      <div className={view === "list" ? "space-y-3" : "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"} data-testid="media-grid" data-view={view}>
        {media.map((m) => {
          const pl = placed(m.id);
          const isPlaced = pl.where.length > 0 || pl.ads > 0;
          const thumb = (
            <div className="relative">
              <MediaThumb kind={m.kind} url={urls.get(m.storage_path)} name={m.file_name} className={view === "list" ? "h-32" : "h-36"} />
              <KindBadge kind={m.kind} seconds={m.duration_sec} />
            </div>
          );
          const about = (
            <>
              <p className={`truncate font-medium text-gray-900 ${view === "list" ? "text-base" : ""}`} title={m.file_name}>{m.file_name}</p>
              <p className="text-gray-500">
                {fmtSize(m.size_bytes)}
                {m.width && m.height ? ` · ${m.width}×${m.height}` : ""}
                {ratioLabel(m) ? ` · ${ratioLabel(m)}` : ""}
              </p>
              {isPlaced ? (
                <p className="text-gray-600" data-testid="placed-summary">
                  {pl.where.length > 0 && <>{t("Posted:")} {pl.where.join(", ")}</>}
                  {pl.where.length > 0 && pl.ads > 0 && " · "}
                  {pl.ads > 0 && t("Ads: {n} (running: {r})", { n: pl.ads, r: pl.running })}
                </p>
              ) : (
                <p className="text-gray-500">{t("Not placed anywhere yet")}</p>
              )}
            </>
          );
          const numbers = isPlaced && (
            <Suspense fallback={<p className="text-xs text-gray-500">{t("Counting views, clicks and sales…")}</p>}>
              {view === "list" ? <FileResultsTable id={m.id} results={results} /> : <FileResultsBrief id={m.id} results={results} />}
            </Suspense>
          );
          const buttons = (
            <>
              {manage && <MagicLink media={m.id} where={where} label={t("Ad with AI")} className="w-full" />}
              <a href={`/app/studio/place?media=${m.id}${where ? `&where=${encodeURIComponent(where)}` : ""}`} className="mt-1 block rounded-xl bg-white px-4 py-2 text-center text-[15px] font-semibold text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50 min-h-11" data-testid="place-btn">
                {manage ? t("Place") : t("Where it is placed")}
              </a>
              {manage && (
                <div className="flex items-center justify-end gap-2 pt-1">
                  <ConfirmButton
                    action={deleteMediaAction}
                    fields={{ media: m.id, kind: kind ?? "", shape: shape ?? "", where }}
                    label={t("Remove")}
                    title={t("Remove this file?")}
                    lines={[t("It is removed from the library and from storage."), t("Posts already published stay on the platforms.")]}
                    confirmLabel={t("Remove")}
                    pendingLabel={t("Removing…")}
                    triggerClassName="text-red-700 hover:underline"
                  />
                </div>
              )}
            </>
          );
          return view === "list" ? (
            <figure key={m.id} className="grid gap-4 rounded-xl border border-gray-200 bg-white p-3 shadow-sm sm:grid-cols-[180px_1fr] lg:grid-cols-[180px_1fr_150px]" data-testid="media-row">
              {thumb}
              <figcaption className="min-w-0 space-y-2 text-xs">
                <div className="space-y-1">{about}</div>
                {numbers}
              </figcaption>
              <div className="text-xs sm:col-start-2 lg:col-start-3">{buttons}</div>
            </figure>
          ) : (
            <figure key={m.id} className="flex flex-col gap-2 rounded-xl border border-gray-200 bg-white p-2 shadow-sm">
              {thumb}
              <figcaption className="flex flex-1 flex-col gap-1 px-1 text-xs">
                {about}
                {numbers}
                <div className="mt-auto">{buttons}</div>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
}
