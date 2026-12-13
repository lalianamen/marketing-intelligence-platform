// Ad Studio's own sub-menu: Library, Publish, Ads, Accounts.
const TABS = [
  { href: "/app/studio", label: "Library" },
  { href: "/app/studio/publish", label: "Publish" },
  { href: "/app/studio/ads", label: "Ads" },
  { href: "/app/studio/accounts", label: "Accounts" },
];

export function StudioTabs({ current, companyName }: { current: string; companyName: string }) {
  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-2xl font-semibold">Ad Studio — {companyName}</h1>
        <p className="text-sm text-gray-600">Your ad pictures and videos in one place. Post them to your pages, or turn them into paid ads with a daily budget and dates.</p>
      </div>
      <nav aria-label="Ad Studio" className="flex flex-wrap gap-1 border-b border-gray-200">
        {TABS.map((t) => (
          <a
            key={t.href}
            href={t.href}
            aria-current={t.href === current ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${t.href === current ? "border-brand-600 text-brand-700" : "border-transparent text-gray-600 hover:text-gray-900"}`}
          >
            {t.label}
          </a>
        ))}
      </nav>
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
  published: "Published",
  active: "Running",
  paused: "Ready, switched off",
  partial: "Partly published",
  publishing: "Publishing…",
  working: "Publishing…",
  creating: "Building…",
  pending: "Waiting",
  scheduled: "Scheduled",
  failed: "Failed",
  cancelled: "Cancelled",
  ended: "Ended",
};
