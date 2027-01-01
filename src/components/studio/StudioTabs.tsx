import { tk } from "@/lib/i18n";
import { AppLink } from "@/components/AppLink";
import { getT } from "@/server/i18n";

// Page header for the Media library. section: shows the two inner tabs Content · Connectors.
// back: a link shown above the title (e.g. "← Connectors").
const SECTIONS = [
  { key: "content", href: "/app/studio", label: tk("Content") },
  { key: "channels", href: "/app/studio/channels", label: tk("Connectors") },
] as const;

export async function StudioHeader({
  title,
  subtitle,
  back,
  section,
}: {
  title: string;
  subtitle?: string;
  back?: { href: string; label: string };
  section?: "content" | "channels";
}) {
  const t = await getT();
  return (
    <div className="space-y-3">
      {section && (
        <nav className="flex gap-1 border-b border-gray-200" aria-label={t("Media library")}>
          {SECTIONS.map((s) => (
            <AppLink
              key={s.key}
              href={s.href}
              data-testid={`studio-section-${s.key}`}
              aria-current={s.key === section ? "page" : undefined}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${s.key === section ? "border-brand-600 text-brand-700" : "border-transparent text-gray-600 hover:text-gray-900"}`}
            >
              {t(s.label)}
            </AppLink>
          ))}
        </nav>
      )}
      <div className="space-y-1">
      {back && (
        <AppLink href={back.href} className="text-sm text-brand-700 hover:underline">
          ← {t(back.label)}
        </AppLink>
      )}
      <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{title}</h1>
      {subtitle && <p className="text-sm text-gray-600">{subtitle}</p>}
      </div>
    </div>
  );
}

export function MediaThumb({ kind, url, name, className = "h-28" }: { kind: "image" | "video"; url: string | undefined; name: string; className?: string }) {
  if (!url) return <div className={`flex w-full items-center justify-center rounded-lg bg-gray-100 text-xs text-gray-500 ${className}`}>{kind}</div>;
  return kind === "image" ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={name} loading="lazy" className={`w-full rounded-lg bg-gray-100 object-cover ${className}`} />
  ) : (
    <video src={`${url}#t=0.5`} preload="metadata" muted playsInline className={`w-full rounded-lg bg-gray-900 object-cover ${className}`} />
  );
}

export function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const STATUS_TONE: Record<string, "green" | "amber" | "red" | "blue" | "gray"> = {
  published: "green",
  active: "green",
  paused: "gray",
  partial: "amber",
  publishing: "blue",
  working: "blue",
  creating: "blue",
  pending: "blue",
  scheduled: "blue",
  failed: "red",
  cancelled: "gray",
  ended: "gray",
};

export const STATUS_LABEL: Record<string, string> = {
  published: tk("Published"),
  active: tk("Running"),
  paused: tk("Ready, switched off"),
  partial: tk("Partly published"),
  publishing: tk("Publishing…"),
  working: tk("Publishing…"),
  creating: tk("Building…"),
  pending: tk("Waiting"),
  scheduled: tk("Scheduled"),
  failed: tk("Failed"),
  cancelled: tk("Cancelled"),
  ended: tk("Ended"),
};
