import type { TFunction } from "@/lib/i18n";
import { PRICES_CHECKED, SCREENS, SERVICES, type CostKind, type ScreenId } from "@/lib/help";
import { Badge } from "./ui";

const TONE: Record<CostKind, "green" | "blue" | "amber"> = { free: "green", ads: "blue", paid: "amber" };

/** The service's price in a few words. */
export function PriceBadge({ id, t }: { id: string; t: TFunction }) {
  const s = SERVICES[id];
  return s ? <Badge tone={TONE[s.kind]}>{t(s.price)}</Badge> : null;
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-semibold text-gray-900">{title}</dt>
      <dd className="text-gray-700">{children}</dd>
    </div>
  );
}

/** What it is, why, what it costs, with a link to the service's own price page. */
export function ServiceDetails({ id, t }: { id: string; t: TFunction }) {
  const s = SERVICES[id];
  if (!s) return null;
  return (
    <dl className="space-y-2 text-sm">
      <Row title={t("What it is")}>{t(s.what)}</Row>
      <Row title={t("Why you need it")}>{t(s.why)}</Row>
      <Row title={t("What it costs")}>
        {s.cost.map((c) => <span key={c} className="block">{t(c)}</span>)}
        {s.url.startsWith("https:") && (
          <span className="mt-1 block text-xs text-gray-500">
            <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 underline">{t("On the service's site")} ↗</a> · {t("prices checked {date}", { date: PRICES_CHECKED })}
          </span>
        )}
      </Row>
    </dl>
  );
}

/** Next to every service that can be connected: the price at once, the rest on a tap. */
export function ServiceInfo({ id, t, open = false }: { id: string; t: TFunction; open?: boolean }) {
  if (!SERVICES[id]) return null;
  return (
    <details open={open} className="group/info mt-3 rounded-xl bg-gray-50 px-3 text-sm ring-1 ring-gray-200" data-testid={`info-${id}`}>
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 py-2 [&::-webkit-details-marker]:hidden">
        <PriceBadge id={id} t={t} />
        <span className="font-medium text-brand-700">{t("What is it and why?")}</span>
        <span className="ml-auto text-gray-400 transition group-open/info:rotate-180" aria-hidden>▾</span>
      </summary>
      <div className="pb-3"><ServiceDetails id={id} t={t} /></div>
    </details>
  );
}

/** Under a page title: what the page is for, how to use it, what it costs. */
export function PageHelp({ id, t }: { id: ScreenId; t: TFunction }) {
  const s = SCREENS[id];
  return (
    <details className="group/help rounded-xl border border-gray-200 bg-white px-4 text-sm" data-testid={`page-help-${id}`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 font-medium text-gray-700 [&::-webkit-details-marker]:hidden">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-gray-500 ring-1 ring-gray-300" aria-hidden>?</span>
        {t("What is this page for?")}
        <span className="ml-auto text-gray-400 transition group-open/help:rotate-180" aria-hidden>▾</span>
      </summary>
      <dl className="max-w-3xl space-y-2 pb-4">
        <Row title={t("What it is")}>{t(s.what)}</Row>
        <Row title={t("How to use it")}>
          <ul className="list-disc space-y-0.5 pl-5">{s.how.map((h) => <li key={h}>{t(h)}</li>)}</ul>
        </Row>
        <Row title={t("What it costs")}>{t(s.cost)}</Row>
      </dl>
    </details>
  );
}
