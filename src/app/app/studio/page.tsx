import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, studioStorageConfigured } from "@/server/config";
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
  const media = shape ? ofKind.filter((m) => hasShape(m, shape)) : ofKind;
  const shapeCounts = Object.fromEntries(SHAPES.map((s) => [s, ofKind.filter((m) => hasShape(m, s)).length])) as Record<MediaShape, number>;
  const videos = ofShape.filter((m) => m.kind === "video").length;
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
      <StudioHeader section="content" title={`${t("Media library")} — ${ctx.company.name}`} subtitle={t("Upload pictures and videos. Under each file press Place: tick where to publish and where to advertise, set the budget, done.")} />
      <PageHelp id="studio" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {where && <Notice tone="blue">{t("Ad for {place}: pick a picture or video and press Place. The place is already filled in.", { place: where })}</Notice>}
      {!ready && <Notice tone="amber">{t("File storage is not set up on this server yet (the administrator adds the Supabase service key).")}</Notice>}
      {sp.removed && <Notice tone="blue">{t("The file was removed from the library.")}</Notice>}
      {ready && manage && <MediaUploader maxMb={cfg.studio.maxUploadMb} />}
      {all.length > 0 && <MediaFilter kind={kind} shape={shape} where={where} counts={{ all: ofShape.length, image: ofShape.length - videos, video: videos }} />}
      {(shape || SHAPES.some((s) => shapeCounts[s] > 0)) && <ShapeFilter kind={kind} shape={shape} where={where} counts={shapeCounts} />}
      {ready && all.length === 0 && (
        <EmptyState title={t("The library is empty")}>{t("Add your ad pictures and videos above. Then press Place under a file to publish it or turn it into an ad.")}</EmptyState>
      )}
      {all.length > 0 && media.length === 0 && (
        <EmptyState title={shape ? t("No files of this shape") : kind === "video" ? t("No videos yet") : t("No photos yet")}>
          <AppLink href={libraryHref(null, where)} className="font-medium text-brand-700 hover:underline">{t("Show all files")}</AppLink>
        </EmptyState>
      )}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" data-testid="media-grid">
        {media.map((m) => (
          <figure key={m.id} className="space-y-2 rounded-xl border border-gray-200 bg-white p-2 shadow-sm">
            <div className="relative">
              <MediaThumb kind={m.kind} url={urls.get(m.storage_path)} name={m.file_name} className="h-36" />
              <KindBadge kind={m.kind} seconds={m.duration_sec} />
            </div>
            <figcaption className="space-y-1 px-1 text-xs">
              <p className="truncate font-medium text-gray-900" title={m.file_name}>{m.file_name}</p>
              <p className="text-gray-500">
                {fmtSize(m.size_bytes)}
                {m.width && m.height ? ` · ${m.width}×${m.height}` : ""}
                {ratioLabel(m) ? ` · ${ratioLabel(m)}` : ""}
              </p>
              {(() => {
                const pl = placed(m.id);
                if (pl.where.length === 0 && pl.ads === 0) return null;
                return (
                  <p className="text-gray-600" data-testid="placed-summary">
                    {pl.where.length > 0 && <>{t("Posted:")} {pl.where.join(", ")}</>}
                    {pl.where.length > 0 && pl.ads > 0 && " · "}
                    {pl.ads > 0 && t("Ads: {n} (running: {r})", { n: pl.ads, r: pl.running })}
                  </p>
                );
              })()}
              <a href={`/app/studio/place?media=${m.id}${where ? `&where=${encodeURIComponent(where)}` : ""}`} className="mt-1 block rounded-xl bg-brand-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-brand-700 min-h-10" data-testid="place-btn">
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
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
