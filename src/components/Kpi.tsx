import { fmtDelta } from "@/lib/format";
import { getT } from "@/server/i18n";

export async function KpiCard({ label, value, delta, hint, testId }: { label: string; value: string; delta?: number | null; hint?: string; testId?: string }) {
  const d = delta === undefined ? null : fmtDelta(delta);
  const t = await getT();
  const tone = d?.tone === "up" ? "text-green-700" : d?.tone === "down" ? "text-red-700" : "text-gray-500";
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4" data-testid={testId}>
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{t(label)}</p>
      <p className={`mt-1 break-words text-xl font-semibold tabular-nums sm:text-2xl ${value === "Not available" ? "text-base text-gray-400" : "text-gray-900"}`}>{t(value)}</p>
      {d && <p className={`mt-1 text-xs ${tone}`}>{t(d.text)} {t("vs previous period")}</p>}
      {hint && <p className="mt-1 text-xs text-gray-500">{t(hint)}</p>}
    </div>
  );
}
