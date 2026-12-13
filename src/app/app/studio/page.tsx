import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, studioStorageConfigured } from "@/server/config";
import { listMedia } from "@/server/studio/data";
import { signedDownloadUrls } from "@/server/studio/storage";
import { StudioTabs, MediaThumb, fmtSize } from "@/components/studio/StudioTabs";
import { MediaUploader } from "@/components/studio/MediaUploader";
import { ConfirmButton } from "@/components/ConfirmButton";
import { EmptyState, Notice } from "@/components/ui";
import { deleteMediaAction } from "./actions";

export const dynamic = "force-dynamic";

// Ad Studio → Library: every ad picture and video of the company, ready to post or advertise.
export default async function StudioLibraryPage({ searchParams }: { searchParams: Promise<{ removed?: string; kind?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCompanyContext();
  const cfg = loadConfig();
  const ready = studioStorageConfigured(cfg);
  const all = ready ? await listMedia(getPool(), ctx.company.id) : [];
  const kind = sp.kind === "image" || sp.kind === "video" ? sp.kind : null;
  const media = kind ? all.filter((m) => m.kind === kind) : all;
  const urls = ready ? await signedDownloadUrls(media.map((m) => m.storage_path)).catch(() => new Map<string, string>()) : new Map<string, string>();
  const manage = ctx.access === "manage";

  return (
    <div className="space-y-5">
      <StudioTabs current="/app/studio" companyName={ctx.company.name} />
      {!ready && <Notice tone="amber">File storage is not set up on this server yet (the administrator adds the Supabase service key).</Notice>}
      {sp.removed && <Notice tone="blue">The file was removed from the library.</Notice>}
      {ready && manage && <MediaUploader maxMb={cfg.studio.maxUploadMb} />}
      {ready && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-gray-600">{all.length} files</span>
          {[
            { k: null, label: "All" },
            { k: "image", label: "Pictures" },
            { k: "video", label: "Videos" },
          ].map((f) => (
            <a key={f.label} href={f.k ? `/app/studio?kind=${f.k}` : "/app/studio"} className={`rounded-full px-3 py-1 ${kind === f.k ? "bg-brand-50 font-medium text-brand-700" : "text-gray-600 hover:bg-gray-100"}`}>
              {f.label}
            </a>
          ))}
        </div>
      )}
      {ready && media.length === 0 && (
        <EmptyState title="The library is empty">Add your ad pictures and videos above. Then publish them on the Publish page or turn them into ads on the Ads page.</EmptyState>
      )}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" data-testid="media-grid">
        {media.map((m) => (
          <figure key={m.id} className="space-y-2 rounded-xl border border-gray-200 bg-white p-2 shadow-sm">
            <MediaThumb kind={m.kind} url={urls.get(m.storage_path)} name={m.file_name} className="h-36" />
            <figcaption className="space-y-1 px-1 text-xs">
              <p className="truncate font-medium text-gray-900" title={m.file_name}>{m.file_name}</p>
              <p className="text-gray-500">
                {m.kind === "video" ? "Video" : "Picture"} · {fmtSize(m.size_bytes)}
                {m.width && m.height ? ` · ${m.width}×${m.height}` : ""}
                {m.duration_sec ? ` · ${Math.round(m.duration_sec)} s` : ""}
              </p>
              {manage && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <a href={`/app/studio/publish?media=${m.id}`} className="font-medium text-brand-700 hover:underline">Publish</a>
                  <a href={`/app/studio/ads?media=${m.id}`} className="font-medium text-brand-700 hover:underline">Advertise</a>
                  <ConfirmButton
                    action={deleteMediaAction}
                    fields={{ media: m.id }}
                    label="Remove"
                    title="Remove this file?"
                    lines={["It is removed from the library and from storage.", "Posts already published stay on the platforms."]}
                    confirmLabel="Remove"
                    pendingLabel="Removing…"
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
