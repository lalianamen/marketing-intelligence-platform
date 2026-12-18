import { getCompanyContext } from "@/server/appContext";
import { getUser } from "@/server/supabase/server";
import { dataSpaceStatus, loadConnections, PROVIDER_LABEL, type SyncRunRow } from "@/server/companyStatus";
import { loadAnalytics } from "@/server/analyticsLoader";
import { sourceLabel } from "@/components/AnalyticsView";
import { BlockView, fmtValue } from "@/components/BoardBlock";
import { AutoRefresh } from "@/components/AutoRefresh";
import { EmptyState, Notice, SimulatedBanner } from "@/components/ui";
import { fmtDelta, fmtMoney, fmtNumber, fmtInt } from "@/lib/format";
import { getPool } from "@/server/db";
import { loadChecks } from "@/server/checks/view";
import { loadConfig } from "@/server/config";
import { getWarehouse } from "@/server/warehouse";
import { cachedWarehouseFor } from "@/server/warehouse/readCache";
import { loadBoardData, type BlockResult, type SeriesResult } from "@/server/analytics/engine";
import { getDashboard, listResults } from "@/server/dashboard/dashboard";
import { addDays, localDate } from "@/lib/dates";
import { resolveRange } from "@/server/metrics/dashboard";
import { type Block, WIDGET_GALLERY } from "@/lib/boards";
import type { MetricDef } from "@/lib/metricCatalog";
import { getT } from "@/server/i18n";
import type { TFunction } from "@/lib/i18n";
import type { PeriodSummary } from "@/lib/kpi";
import { dashboardAction, saveResultsAction } from "./dashboard-actions";
import { loadReachMap } from "@/server/reachMap";
import { ReachMap } from "@/components/ReachMap";
import { loadJourney } from "@/server/journey";
import { JourneyView } from "@/components/JourneyView";

// The company's home: a dashboard the agency builds from widgets ("spent on ads → money back",
// sales, leads, charts, a goal, a note), so the client sees the result of the work at a glance.

const PERIODS = ["this_month", "last_month", "7", "28", "90"] as const;
type Period = (typeof PERIODS)[number];

function periodRange(p: Period, tz: string): { from: string; to: string } {
  const today = localDate(new Date(), tz);
  const first = `${today.slice(0, 8)}01`;
  if (p === "this_month") {
    const yesterday = addDays(today, -1);
    return yesterday < first ? { from: first, to: first } : { from: first, to: yesterday };
  }
  if (p === "last_month") {
    const end = addDays(first, -1);
    return { from: `${end.slice(0, 8)}01`, to: end };
  }
  return resolveRange({ days: Number(p) }, tz);
}

const PERIOD_LABEL: Record<Period, string> = { this_month: "This month", last_month: "Last month", "7": "7 days", "28": "28 days", "90": "90 days" };

const SPAN: Record<Block["width"], string> = {
  quarter: "lg:col-span-3",
  third: "lg:col-span-4",
  half: "sm:col-span-2 lg:col-span-6",
  full: "sm:col-span-2 lg:col-span-12",
};

function change(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

function Delta({ s, t, invert = false }: { s: SeriesResult | { total: number | null; previousTotal: number | null }; t: TFunction; invert?: boolean }) {
  const d = fmtDelta(change(s.total, s.previousTotal));
  if (d.tone === "none") return null;
  const good = invert ? d.tone === "down" : d.tone === "up";
  return <span className={`text-xs ${d.tone === "flat" ? "text-gray-500" : good ? "text-green-700" : "text-red-700"}`}>{d.text} {t("vs previous period")}</span>;
}

/** "Spent on ads → money back → each $1 returned $X". */
/** Where a total comes from, e.g. "Google Ads + Meta Ads". */
function partsOf(expr: string, catalog: Map<string, MetricDef>, t: TFunction): string {
  const m = catalog.get(expr);
  if (!m) return expr;
  if (!m.sumOf) return `${t(m.label)} · ${t(m.source)}`;
  return [...new Set(m.sumOf.map((id) => t(catalog.get(id)?.source ?? id)))].join(" + ");
}

function Hero({ r, t, catalog }: { r: BlockResult; t: TFunction; catalog: Map<string, MetricDef> }) {
  const spent = r.series[0]!;
  const back = r.series[1]!;
  const roas = spent.total && back.total !== null ? back.total / spent.total : null;
  const roasPrev = spent.previousTotal && back.previousTotal !== null ? back.previousTotal / spent.previousTotal : null;
  const roi = roas === null ? null : (roas - 1) * 100;
  return (
    <div className="grid gap-5 sm:grid-cols-3" data-testid="hero-widget">
      <div className="space-y-1">
        <p className="text-sm text-gray-300">{t("Spent on ads")}</p>
        <p className="text-3xl font-semibold">{fmtValue(spent.total, spent.unit, spent.currency)}</p>
        <p className="text-xs text-gray-400">{partsOf(spent.expr, catalog, t)}</p>
      </div>
      <div className="space-y-1">
        <p className="text-sm text-gray-300">{t("Money back")}</p>
        <p className="text-3xl font-semibold text-green-300">{fmtValue(back.total, back.unit, back.currency)}</p>
        <p className="text-xs text-gray-400">{partsOf(back.expr, catalog, t)}</p>
      </div>
      <div className="space-y-1">
        <p className="text-sm text-gray-300">{t("Each $1 of ads returned")}</p>
        <p className="text-3xl font-semibold text-amber-200" data-testid="hero-roas">{roas === null ? "—" : fmtMoney(roas, back.currency ?? spent.currency ?? "USD")}</p>
        <p className="text-xs text-gray-400">
          {roi === null ? t("Needs both ad spend and money back in this period.") : t("ROI {roi}%", { roi: fmtNumber(roi, 0) })}
          {roasPrev !== null && roas !== null && <> · {t("before: {v}", { v: fmtMoney(roasPrev, back.currency ?? spent.currency ?? "USD") })}</>}
        </p>
      </div>
    </div>
  );
}

function Goal({ r, t, canEdit }: { r: BlockResult; t: TFunction; canEdit: boolean }) {
  const s = r.series[0]!;
  const target = r.block.target ?? null;
  const pct = target && s.total !== null ? Math.max(0, Math.min(100, (s.total / target) * 100)) : 0;
  return (
    <div className="space-y-2" data-testid="goal-widget">
      <p className="text-2xl font-semibold text-gray-900">
        {fmtValue(s.total, s.unit, s.currency)} <span className="text-base font-normal text-gray-500">{target ? `${t("of")} ${fmtValue(target, s.unit, s.currency)}` : ""}</span>
      </p>
      {target ? (
        <div className="h-3 rounded-full bg-gray-200" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={t(r.block.title)}>
          <div className="h-3 rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
        </div>
      ) : (
        <p className="text-xs text-gray-500">{canEdit ? t("Set the goal while customizing.") : t("No goal set.")}</p>
      )}
      {target ? <p className="text-xs text-gray-500">{t("{pct}% of the goal", { pct: fmtNumber(pct, 0) })}</p> : null}
    </div>
  );
}

function Sources({ current, t }: { current: PeriodSummary | null; t: TFunction }) {
  const single = current && current.currencies.length === 1 ? current.currencies[0]! : null;
  const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
  const rows = (current?.bySource ?? [])
    .map((s) => {
      const spend = sum(s.totals.spendByCurrency);
      const revenue = sum(s.totals.billedRevenueByCurrency) + sum(s.totals.attributedRevenueByCurrency);
      return { label: sourceLabel(s.origin, s.source), spend, leads: s.totals.leads ?? 0, revenue, sim: s.isSimulated };
    })
    .filter((r) => r.spend > 0 || r.leads > 0 || r.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue || b.spend - a.spend);
  if (!rows.length) return <p className="text-sm text-gray-500">{t("No data in this period.")}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-gray-500">
            <th className="py-1 pr-3 font-medium">{t("Channel")}</th>
            <th className="py-1 pr-3 text-right font-medium">{t("Spent")}</th>
            <th className="py-1 pr-3 text-right font-medium">{t("Leads")}</th>
            <th className="py-1 pr-3 text-right font-medium">{t("Money back")}</th>
            <th className="py-1 text-right font-medium">{t("$1 returned")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-gray-100">
              <td className="py-1.5 pr-3">{r.label}{r.sim ? ` (${t("simulated")})` : ""}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{r.spend ? fmtMoney(r.spend, single) : "—"}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{r.leads ? fmtInt(r.leads) : "—"}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{r.revenue ? fmtMoney(r.revenue, single) : "—"}</td>
              <td className="py-1.5 text-right tabular-nums">{r.spend && r.revenue ? fmtMoney(r.revenue / r.spend, single ?? "USD") : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!single && current && current.currencies.length > 1 && <p className="mt-2 text-xs text-amber-800">{t("Several currencies: amounts are added as they are.")}</p>}
      <p className="mt-2 text-xs text-gray-500">{t("Results entered by hand are not split by channel, so they are not in this table.")}</p>
    </div>
  );
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ password?: string; p?: string; days?: string; edit?: string; error?: string; notice?: string; reload?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("dashboard");
  const { supabase } = await getUser();
  const company = ctx.company;
  const db = getPool();
  const cfg = loadConfig();
  const period: Period = (PERIODS as readonly string[]).includes(sp.p ?? "") ? (sp.p as Period) : (PERIODS as readonly string[]).includes(sp.days ?? "") ? (sp.days as Period) : "28";
  const range = periodRange(period, company.timezone);
  const space = (await dataSpaceStatus(supabase, [company.id]))[company.id]!;
  const conns = await loadConnections(supabase, company.id);
  const dash = await getDashboard(db, ctx.userId, company.id);
  // "View as client" (ctx.access = read) hides editing even for the agency.
  const canEdit = dash.access === "manage" && ctx.access === "manage";
  const edit = canEdit && sp.edit === "1";
  // Warehouse reads are remembered until the company's data changes, and the parts load side by side:
  // each BigQuery query takes seconds, so one after another made every reload slow.
  const ready = space.status === "ready";
  const wh = await cachedWarehouseFor(db, company.id, (p) => getWarehouse(p, cfg));
  const needsSources = dash.blocks.some((b) => b.type === "sources");
  const needsMap = dash.blocks.some((b) => b.type === "map");
  const needsJourney = dash.blocks.some((b) => b.type === "journey");
  const [data, overview, reach, journey, results] = await Promise.all([
    ready ? loadBoardData(db, wh, ctx.userId, company.id, range, dash.blocks) : null,
    needsSources && ready ? loadAnalytics(ctx.userId, company, { from: range.from, to: range.to }, wh) : null,
    needsMap && ready ? loadReachMap(db, wh, ctx.userId, company.id, range) : null,
    needsJourney && ready ? loadJourney(db, wh, ctx.userId, company.id, range) : null,
    canEdit ? listResults(db, ctx.userId, company.id) : [],
  ]);
  const busy = space.status === "pending" || space.status === "preparing" || conns.runs.some((r) => r.status === "queued" || r.status === "running");

  // Connectors in one line (the details live on the Connectors tab).
  const lastRun = new Map<string, SyncRunRow>();
  for (const r of conns.runs) if (!lastRun.has(r.connection_id) && r.status !== "cancelled") lastRun.set(r.connection_id, r);
  const checks = await loadChecks(db, company.id);
  const broken = conns.connections.filter((c) => (c.status !== "connected" && c.status !== "disconnected") || ["failed", "dead"].includes(lastRun.get(c.id)?.status ?? "") || checks.get(c.id)?.status === "problem");
  const needsSetup = conns.connections.filter((c) => c.mode !== "manual" && !c.activated_at);
  const seeConnectors = ctx.tabs.includes("connections");

  const hidden = (extra: Record<string, string> = {}) => (
    <>
      <input type="hidden" name="company_id" value={company.id} />
      <input type="hidden" name="p" value={period} />
      {Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
    </>
  );
  const btn = "rounded-lg bg-white px-2.5 py-1 text-xs text-gray-900 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-40";
  const catalog = data?.catalog ?? [];
  const catalogMap = new Map(catalog.map((m) => [m.id, m]));
  const bySource = new Map<string, MetricDef[]>();
  for (const m of catalog) bySource.set(m.source, [...(bySource.get(m.source) ?? []), m]);
  const shown = (data?.blocks ?? []).filter((r) => r.available || edit);
  const hasSimulated = overview?.data.current?.hasSimulated ?? false;
  const thisMonth = localDate(new Date(), company.timezone).slice(0, 7);
  const widthLabel: Record<Block["width"], string> = { quarter: t("¼ width"), third: t("⅓ width"), half: t("½ width"), full: t("Full width") };

  return (
    <div className="space-y-5">
      {sp.password && <Notice tone="green">{t("Your password was updated.")}</Notice>}
      {sp.reload && <Notice tone="green">{t("Reloading these days. The check runs again when the load finishes.")}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.notice && <Notice tone="green">{t(sp.notice)}</Notice>}
      <AutoRefresh active={busy} />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("Dashboard")}</h1>
          <p className="text-sm text-gray-600">{range.from} → {range.to} · {company.timezone} · {t("compared with the previous period of the same length.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map((p) => (
            <a key={p} href={`/app?p=${p}${edit ? "&edit=1" : ""}`} className={`rounded-lg px-3 py-1.5 text-sm ring-1 ring-gray-300 ${p === period ? "bg-brand-50 font-medium text-brand-700" : "bg-white text-gray-700"}`}>{t(PERIOD_LABEL[p])}</a>
          ))}
          {canEdit && (
            <a href={edit ? `/app?p=${period}` : `/app?p=${period}&edit=1`} className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700" data-testid="customize-dashboard">
              {edit ? t("Done") : t("Customize dashboard")}
            </a>
          )}
        </div>
      </div>

      {conns.connections.length > 0 && (
        <p className="text-sm text-gray-600" data-testid="connectors-summary">
          {broken.length === 0 ? t("All {n} sources are fine.", { n: conns.connections.length }) : t("{n} of {total} sources need attention: {names}.", { n: broken.length, total: conns.connections.length, names: broken.map((c) => PROVIDER_LABEL[c.provider_id] ?? c.provider_id).join(", ") })}{" "}
          {seeConnectors && <a className="text-brand-700 hover:underline" href="/app/connections">{t("Connectors →")}</a>}
        </p>
      )}
      {canEdit && needsSetup.length > 0 && seeConnectors && (
        <Notice tone="amber">
          {t("Finish setting up")} {needsSetup.map((c) => PROVIDER_LABEL[c.provider_id] ?? c.provider_id).join(", ")}: {t("choose the data, period and schedule, then start loading.")}{" "}
          <a className="underline" href={`/app/connections/${needsSetup[0]!.id}#setup`}>{t("Open setup")}</a>
        </Notice>
      )}
      {space.status !== "ready" && <Notice tone="blue">{t("The company's data space is being prepared. Charts appear once it is ready and data is imported.")}</Notice>}
      {conns.connections.length === 0 && canEdit && seeConnectors && (
        <EmptyState title={t("Connect your first source")}>
          {t("Connect ads, analytics or payments, or enter results by hand below while customizing.")} <a className="text-brand-700 underline" href="/app/connections">{t("Connectors")}</a>
        </EmptyState>
      )}
      {hasSimulated && <SimulatedBanner what={t("This company has a sample-data connection.")} />}

      {data?.status === "ready" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12" data-testid="dashboard">
          {shown.map((r, i) => {
            const b = r.block;
            const dark = b.type === "hero";
            return (
              <section key={b.id} className={`${SPAN[b.width]} rounded-xl p-4 ${dark ? "bg-gray-900 text-white" : b.type === "note" ? "border border-amber-200 bg-amber-50" : "border border-gray-200 bg-white"} ${r.available ? "" : "opacity-60"}`} data-testid="dashboard-widget" data-widget-type={b.type}>
                <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <h2 className={`text-sm font-medium ${dark ? "text-gray-100" : "text-gray-800"}`}>{t(b.title)}</h2>
                  {edit && (
                    <div className="flex flex-wrap gap-1">
                      <form action={dashboardAction}>{hidden({ op: "move", block_id: b.id, dir: "-1" })}<button className={btn} disabled={i === 0} title={t("Move up")} aria-label={t("Move up")}>↑</button></form>
                      <form action={dashboardAction}>{hidden({ op: "move", block_id: b.id, dir: "1" })}<button className={btn} disabled={i === shown.length - 1} title={t("Move down")} aria-label={t("Move down")}>↓</button></form>
                      <form action={dashboardAction}>{hidden({ op: "resize", block_id: b.id })}<button className={btn} title={t("Change width")}>{widthLabel[b.width]}</button></form>
                      <form action={dashboardAction}>{hidden({ op: "remove", block_id: b.id })}<button className={`${btn} text-red-700`} data-testid="remove-widget">{t("Remove")}</button></form>
                    </div>
                  )}
                </div>
                {!r.available ? (
                  <p className="text-xs">{t("Needs: {what}. Shown here only while customizing.", { what: [...new Set(r.series.flatMap((s) => s.missing))].join(", ") || t("data") })}</p>
                ) : b.type === "hero" ? (
                  <Hero r={r} t={t} catalog={catalogMap} />
                ) : b.type === "goal" ? (
                  <Goal r={r} t={t} canEdit={canEdit} />
                ) : b.type === "map" ? (
                  reach && data?.status === "ready" ? (
                    <div id="map">
                      <ReachMap data={reach} setupHref={reach.ga4 && canEdit && seeConnectors ? `/app/connections/${reach.ga4.connectionId}#history` : null} enable={canEdit ? { companyId: company.id, period } : null} />
                    </div>
                  ) : null
                ) : b.type === "journey" ? (
                  journey && data?.status === "ready" ? (
                    <div id="journey">
                      <JourneyView data={journey} enable={canEdit ? { companyId: company.id, period } : null} />
                    </div>
                  ) : null
                ) : b.type === "sources" ? (
                  <Sources current={overview?.data.current ?? null} t={t} />
                ) : b.type === "note" ? (
                  b.text ? <p className="whitespace-pre-line text-sm leading-relaxed text-gray-800">{b.text}</p> : <p className="text-sm text-gray-500">{canEdit ? t("Write what you did this month while customizing: the client sees it here.") : t("No note yet.")}</p>
                ) : b.type === "overview" ? (
                  <p className="text-sm text-gray-500">{t("The summary cards live in Analytics.")}</p>
                ) : (
                  <BlockView r={r} />
                )}
                {edit && (b.type === "note" || b.type === "goal" || b.type === "metric" || b.type === "hero" || b.type === "sources" || b.type === "map" || b.type === "journey") && (
                  <form action={dashboardAction} className="mt-3 space-y-2 border-t border-gray-200 pt-3 text-gray-900">
                    {hidden({ op: "edit", block_id: b.id })}
                    <label className="block text-xs text-gray-600">{t("Title")}
                      <input name="title" defaultValue={b.title} maxLength={80} className="mt-1 block w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm" />
                    </label>
                    {b.type === "note" && (
                      <label className="block text-xs text-gray-600">{t("Text the client sees")}
                        <textarea name="text" defaultValue={b.text ?? ""} maxLength={2000} rows={5} className="mt-1 block w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm" data-testid="note-text" />
                      </label>
                    )}
                    {b.type === "goal" && (
                      <label className="block text-xs text-gray-600">{t("Goal for the period")}
                        <input name="target" type="number" min="0" step="any" defaultValue={b.target ?? ""} required className="mt-1 block w-40 rounded border border-gray-300 bg-white px-2 py-1 text-sm" />
                      </label>
                    )}
                    <button className={btn}>{t("Save")}</button>
                  </form>
                )}
              </section>
            );
          })}
          {shown.length === 0 && (
            <div className="sm:col-span-2 lg:col-span-12">
              <EmptyState title={t("Nothing to show yet")}>
                {t("The widgets need data that is not here yet: connect ad platforms and payments, or enter results by hand.")}
                {canEdit ? ` ${t("Use Customize dashboard to change the widgets.")}` : ""}
              </EmptyState>
            </div>
          )}
        </div>
      )}

      {edit && data?.status === "ready" && (
        <section className="space-y-4 rounded-xl border border-dashed border-brand-300 bg-brand-50/40 p-4 text-sm" data-testid="widget-gallery">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{t("Add a widget")}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <form action={dashboardAction}>{hidden({ op: "reset" })}<button className={btn}>{t("Back to standard widgets")}</button></form>
              {/* Every change is saved at once; "Done" only leaves the editing view (also here, not only at the top). */}
              <a href={`/app?p=${period}`} className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700" data-testid="customize-done">{t("Done")}</a>
            </div>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {WIDGET_GALLERY.map((w) => (
              <li key={w.key}>
                <form action={dashboardAction} className="h-full">
                  {hidden({ op: "add_widget", widget: w.key })}
                  <button className="flex h-full min-h-16 w-full flex-col items-start rounded-lg border border-gray-200 bg-white p-3 text-left hover:border-brand-300 hover:shadow-sm" data-testid={`add-widget-${w.key}`}>
                    <span className="font-medium text-gray-900">+ {t(w.title)}</span>
                    <span className="text-xs text-gray-500">{t(w.hint)}</span>
                  </button>
                </form>
              </li>
            ))}
          </ul>

          <div className="grid gap-4 lg:grid-cols-2">
            <form action={dashboardAction} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
              {hidden({ op: "add_goal" })}
              <p className="font-medium">{t("Goal with progress bar")}</p>
              <label className="block text-xs text-gray-600">{t("Number")}
                <select name="metric" className="mt-1 block w-full rounded border border-gray-300 px-2 py-1 text-sm">
                  {catalog.filter((m) => m.unit !== "percent").map((m) => <option key={m.id} value={m.id}>{t(m.label)} · {t(m.source)}</option>)}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <label className="block text-xs text-gray-600">{t("Goal for the period")}
                  <input name="target" type="number" min="0" step="any" required className="mt-1 block w-32 rounded border border-gray-300 px-2 py-1 text-sm" />
                </label>
                <label className="block flex-1 text-xs text-gray-600">{t("Title")}
                  <input name="title" maxLength={80} placeholder={t("e.g. Sales goal this month")} className="mt-1 block w-full rounded border border-gray-300 px-2 py-1 text-sm" />
                </label>
              </div>
              <button className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">{t("Add goal")}</button>
            </form>

            <form action={dashboardAction} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
              {hidden({ op: "add_custom" })}
              <p className="font-medium">{t("Your own chart or number")}</p>
              <label className="block text-xs text-gray-600">{t("Title")}
                <input name="title" maxLength={80} className="mt-1 block w-full rounded border border-gray-300 px-2 py-1 text-sm" />
              </label>
              <details>
                <summary className="cursor-pointer text-xs text-brand-700">{t("Choose numbers ({n} available)", { n: catalog.length })}</summary>
                <div className="mt-2 grid max-h-64 gap-2 overflow-auto sm:grid-cols-2">
                  {[...bySource].map(([source, ms]) => (
                    <div key={source}>
                      <p className="mb-1 text-xs font-semibold text-gray-700">{t(source)}</p>
                      {ms.map((m) => (
                        <label key={m.id} className="flex items-start gap-1.5 py-0.5 text-xs" title={t(m.description)}>
                          <input type="checkbox" name="metric" value={m.id} className="mt-0.5" /> {t(m.label)}
                        </label>
                      ))}
                    </div>
                  ))}
                </div>
              </details>
              <input name="formula" maxLength={300} placeholder={t("…or a formula, e.g. x.revenue / x.sales")} className="block w-full rounded border border-gray-300 px-2 py-1 font-mono text-xs" />
              <div className="flex flex-wrap items-end gap-2">
                <select name="chart" defaultValue="number" aria-label={t("Show as")} className="rounded border border-gray-300 px-2 py-1 text-sm">
                  <option value="number">{t("Number (total)")}</option>
                  <option value="line">{t("Line over time")}</option>
                  <option value="bar">{t("Columns / side by side")}</option>
                  <option value="columns">{t("Columns per day / week / month (several numbers)")}</option>
                  <option value="table">{t("Table")}</option>
                </select>
                <select name="grain" defaultValue="week" aria-label={t("Per")} className="rounded border border-gray-300 px-2 py-1 text-sm">
                  <option value="day">{t("Day")}</option>
                  <option value="week">{t("Week")}</option>
                  <option value="month">{t("Month")}</option>
                </select>
                <button className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">{t("Add")}</button>
              </div>
            </form>
          </div>
        </section>
      )}

      {edit && (
        <section id="results" className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 text-sm" data-testid="manual-results">
          <div>
            <h2 className="text-base font-semibold">{t("Results entered by hand")}</h2>
            <p className="text-xs text-gray-600">{t("For sales that are not in a connected source (for example jobs closed by phone). Enter a month's totals; the dashboard spreads them over the month's days. Leave every number empty to delete a month.")}</p>
          </div>
          <form action={saveResultsAction} className="flex flex-wrap items-end gap-2">
            {hidden()}
            <label className="block text-xs text-gray-600">{t("Month")}
              <input type="month" name="month" required defaultValue={thisMonth} className="mt-1 block rounded border border-gray-300 px-2 py-1 text-sm" />
            </label>
            <label className="block text-xs text-gray-600">{t("Leads and calls")}
              <input name="leads" inputMode="numeric" className="mt-1 block w-28 rounded border border-gray-300 px-2 py-1 text-sm" />
            </label>
            <label className="block text-xs text-gray-600">{t("Sales")}
              <input name="sales" inputMode="numeric" className="mt-1 block w-28 rounded border border-gray-300 px-2 py-1 text-sm" />
            </label>
            <label className="block text-xs text-gray-600">{t("Money received")}
              <input name="revenue" inputMode="decimal" className="mt-1 block w-32 rounded border border-gray-300 px-2 py-1 text-sm" />
            </label>
            <label className="block text-xs text-gray-600">{t("Currency")}
              <input name="currency" defaultValue={results[0]?.currency ?? "USD"} maxLength={3} pattern="[A-Z]{3}" className="mt-1 block w-20 rounded border border-gray-300 px-2 py-1 text-sm uppercase" />
            </label>
            <button className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700" data-testid="save-results">{t("Save month")}</button>
          </form>
          {results.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-gray-500"><th className="py-1 pr-3 font-medium">{t("Month")}</th><th className="py-1 pr-3 text-right font-medium">{t("Leads and calls")}</th><th className="py-1 pr-3 text-right font-medium">{t("Sales")}</th><th className="py-1 text-right font-medium">{t("Money received")}</th></tr></thead>
                <tbody>
                  {results.map((m) => (
                    <tr key={m.month} className="border-t border-gray-100">
                      <td className="py-1 pr-3">{m.month.slice(0, 7)}</td>
                      <td className="py-1 pr-3 text-right tabular-nums">{fmtInt(m.leads)}</td>
                      <td className="py-1 pr-3 text-right tabular-nums">{fmtInt(m.sales)}</td>
                      <td className="py-1 text-right tabular-nums">{fmtMoney(m.revenue, m.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
