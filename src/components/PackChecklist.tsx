import type { TFunction } from "@/lib/i18n";
import type { BusinessPack, PackSource } from "@/lib/packs";
import { Badge } from "@/components/ui";
import { ServiceInfo } from "@/components/ServiceInfo";

type Conn = { provider_id: string; mode: string; status: string };

/** Where one step of the pack stands for this company. */
export function sourceState(s: PackSource, connections: Conn[]): "connected" | "problem" | "soon" | "todo" {
  const c = connections.find((x) => x.provider_id === s.provider && x.mode === "live");
  if (c) return c.status === "connected" ? "connected" : "problem";
  return s.soon ? "soon" : "todo";
}

/**
 * "Your set": what this kind of business should connect, in order, and what is done.
 * Steps not built yet say so and link to the way to get the same numbers today.
 */
export function PackChecklist({ pack, connections, canManage, t }: { pack: BusinessPack; connections: Conn[]; canManage: boolean; t: TFunction }) {
  const steps = pack.sources.filter((s) => s.provider !== "manual");
  const done = steps.filter((s) => sourceState(s, connections) === "connected").length;
  const ready = steps.filter((s) => !s.soon).length;
  return (
    <section className="rounded-xl border border-brand-200 bg-brand-50 p-4" data-testid="pack-checklist">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-gray-900">{t("Set for: {pack}", { pack: t(pack.label) })}</h2>
        <span className="text-sm text-gray-600">{t("Connected {n} of {total}", { n: done, total: ready })}</span>
      </div>
      <p className="text-xs text-gray-600">{t("What is worth connecting for this kind of business, most useful first.")}</p>
      <ol className="mt-3 space-y-2">
        {pack.sources.map((s, i) => {
          const st = s.provider === "manual" ? "todo" : sourceState(s, connections);
          return (
            <li key={s.provider} className="rounded-lg bg-white p-3 text-sm" data-testid="pack-step">
              <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-gray-900">{i + 1}. {t(s.label)}</p>
                <p className="text-xs text-gray-500">{t(s.why)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {st === "connected" && <Badge tone="green">{t("Connected")}</Badge>}
                {st === "problem" && <Badge tone="red">{t("Needs attention")}</Badge>}
                {st === "soon" && <Badge tone="gray">{t("Coming soon")}</Badge>}
                {canManage && st === "todo" && (
                  <a href={s.href} className="inline-flex items-center justify-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700 min-h-11">{t("Connect")}</a>
                )}
                {canManage && st === "soon" && s.meanwhile && (
                  <a href={s.meanwhile.href} className="text-xs text-brand-700 underline">{t("Meanwhile: {action}", { action: t(s.meanwhile.label) })}</a>
                )}
              </div>
              </div>
              {st !== "connected" && <ServiceInfo id={s.provider} t={t} />}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
