import { getT } from "@/server/i18n";

/** Shown at once after a click, while the page's numbers are being collected. */
export default async function Loading() {
  const t = await getT();
  return (
    <div className="animate-pulse space-y-5" role="status" data-testid="page-loading">
      <span className="sr-only">{t("Loading…")}</span>
      <div className="h-9 w-56 rounded-xl bg-gray-200" />
      <div className="h-5 w-80 max-w-full rounded-lg bg-gray-200" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="h-36 rounded-2xl border border-gray-200 bg-white" />)}
      </div>
    </div>
  );
}
