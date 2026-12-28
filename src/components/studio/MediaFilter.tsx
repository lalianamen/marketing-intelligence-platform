import { tk } from "@/lib/i18n";
import { type MediaKind, type MediaShape, SHAPES, fmtDuration, libraryHref } from "@/lib/studio/mediaFilter";
import { AppLink } from "@/components/AppLink";
import { getT } from "@/server/i18n";

function KindIcon({ kind, className = "size-5" }: { kind: MediaKind; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      {kind === "video" ? (
        <path d="M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 10l5-3v10l-5-3" />
      ) : (
        <path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 16l5-5 5 5 3-3 5 5M15.5 8.5h.01" />
      )}
    </svg>
  );
}

/** All / Photos / Videos, each with its number of files. */
export async function MediaFilter({ kind, shape, counts, where }: { kind: MediaKind | null; shape: MediaShape | null; counts: { all: number } & Record<MediaKind, number>; where: string }) {
  const t = await getT();
  const options = [
    { k: null, n: counts.all, label: tk("All") },
    { k: "image", n: counts.image, label: tk("Photos") },
    { k: "video", n: counts.video, label: tk("Videos") },
  ] as const;
  return (
    <nav aria-label={t("Photos and videos")} className="flex w-full gap-1 rounded-2xl bg-gray-200/70 p-1 sm:w-fit" data-testid="media-filter">
      {options.map((o) => (
        <AppLink
          key={o.label}
          href={libraryHref(o.k, where, shape)}
          scroll={false}
          aria-current={kind === o.k ? "page" : undefined}
          data-testid={`media-filter-${o.k ?? "all"}`}
          className={`flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 text-[15px] font-medium sm:flex-none sm:px-5 ${kind === o.k ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
        >
          {o.k && <KindIcon kind={o.k} />}
          {t(o.label)}
          <span className="text-sm font-normal text-gray-500">{o.n}</span>
        </AppLink>
      ))}
    </nav>
  );
}

const SHAPE_LABEL: Record<MediaShape, string> = { "9x16": "9:16", vertical: tk("Vertical"), square: tk("Square"), horizontal: tk("Horizontal") };
const SHAPE_BOX: Record<MediaShape, string> = { "9x16": "h-4 w-[9px]", vertical: "h-4 w-3", square: "size-3.5", horizontal: "h-2.5 w-4" };

/** Shape of the frame: 9:16, vertical, square, horizontal. Only shapes the library has are offered. */
export async function ShapeFilter({ kind, shape, counts, where }: { kind: MediaKind | null; shape: MediaShape | null; counts: Record<MediaShape, number>; where: string }) {
  const t = await getT();
  const pill = (on: boolean) =>
    `flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm font-medium ${on ? "border-brand-600 bg-brand-50 text-brand-700" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"}`;
  return (
    <nav aria-label={t("Shape")} className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap" data-testid="shape-filter">
      <AppLink href={libraryHref(kind, where)} scroll={false} aria-current={shape === null ? "page" : undefined} data-testid="shape-any" className={pill(shape === null)}>
        {t("Any shape")}
      </AppLink>
      {SHAPES.filter((s) => counts[s] > 0 || s === shape).map((s) => (
        <AppLink key={s} href={libraryHref(kind, where, s)} scroll={false} aria-current={s === shape ? "page" : undefined} data-testid={`shape-${s}`} className={pill(s === shape)}>
          <span aria-hidden className={`rounded-[3px] border-2 border-current ${SHAPE_BOX[s]}`} />
          {t(SHAPE_LABEL[s])}
          <span className="font-normal text-gray-500">{counts[s]}</span>
        </AppLink>
      ))}
    </nav>
  );
}

/** Label in the corner of a thumbnail: tells a video from a photo at a glance. */
export async function KindBadge({ kind, seconds }: { kind: MediaKind; seconds: number | null }) {
  const t = await getT();
  return (
    <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-lg bg-black/70 px-2 py-1 text-xs font-medium text-white" data-testid={`kind-${kind}`}>
      <KindIcon kind={kind} className="size-4" />
      {kind === "video" ? t("Video") : t("Photo")}
      {kind === "video" && seconds ? ` ${fmtDuration(seconds)}` : ""}
    </span>
  );
}
