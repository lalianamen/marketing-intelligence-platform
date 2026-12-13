import { getCompanyContext } from "@/server/appContext";
import { getUser } from "@/server/supabase/server";
import { dataSpaceStatus, loadConnections, modeBadge, PROVIDER_LABEL, type ConnectionRow, type SyncRunRow } from "@/server/companyStatus";
import { loadAnalytics } from "@/server/analyticsLoader";
import { OverviewCards, sourceLabel } from "@/components/AnalyticsView";
import { BarList, LineChart } from "@/components/Charts";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Badge, EmptyState, LinkButton, Notice, SimulatedBanner } from "@/components/ui";
import { fmtDateTime, fmtInt, fmtMoney } from "@/lib/format";
import { LoadStatus } from "@/components/LoadStatus";
import { getPool } from "@/server/db";
import { queuePositions } from "@/server/jobs/queue";
import { loadChecks, type CheckView } from "@/server/checks/view";
import { DataCheck } from "@/components/DataCheck";
import { bingOAuthConfigured, loadConfig } from "@/server/config";
import { getT } from "@/server/i18n";
import type { TFunction } from "@/lib/i18n";

const PRESETS = [7, 28, 90];

function ago(iso: string | null, t: TFunction): string {
  if (!iso) return t("never");
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return t("just now");
  if (min < 60) return t("{n} min ago", { n: min });
  const h = Math.round(min / 60);
  if (h < 48) return t("{n} h ago", { n: h });
  return t("{n} days ago", { n: Math.round(h / 24) });
}


function ConnectorCard({ c, lastRun, tz, position, check, canManage, companyId, bingOAuth, t }: { t: TFunction; c: ConnectionRow; lastRun: SyncRunRow | undefined; tz: string; position?: number; check?: CheckView; canManage: boolean; companyId: string; bingOAuth: boolean }) {
  const b = modeBadge(c.mode);
  return (
    <li className="relative rounded-xl border border-gray-200 bg-white p-4 transition hover:border-brand-300 hover:shadow-sm" data-testid="connector-card">
      <a href={`/app/connections/${c.id}`} className="absolute inset-0 rounded-xl" aria-label={t("Open {name}", { name: PROVIDER_LABEL[c.provider_id] ?? c.provider_id })} />
      <div className="flex items-start justify-between gap-2">
        <p className="font-medium text-gray-900">{PROVIDER_LABEL[c.provider_id] ?? c.provider_id}</p>
        <Badge tone={b.tone}>{t(b.text)}</Badge>
      </div>
      {c.external_account_name && <p className="text-xs text-gray-500">{c.external_account_name}</p>}
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Last update")}</dt><dd className="text-right font-medium text-gray-900" title={fmtDateTime(c.last_synced_at, tz)}>{ago(c.last_synced_at, t)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Data up to")}</dt><dd className="text-right text-gray-900">{c.data_as_of ?? "—"}</dd></div>
        <div className="flex justify-between gap-2">
          <dt className="text-gray-500">{t("Loading")}</dt>
          <dd>{c.mode !== "manual" && !c.activated_at ? <Badge tone="amber">{t("Needs setup")}</Badge> : <LoadStatus run={lastRun} position={position} tz={tz} />}</dd>
        </div>
      </dl>
      {c.status !== "connected" && <p className="mt-2 text-xs text-red-700">{c.status === "expired" ? t("Sign-in expired") : (c.last_error ? t(c.last_error) : t("Status: {s}", { s: c.status }))}</p>}
      {c.mode === "live" && c.activated_at && (
        <div className="mt-3 border-t border-gray-100 pt-2">
          <DataCheck check={check} canManage={canManage} connectionId={c.id} providerId={c.provider_id} companyId={companyId} tz={tz} back="/app" bingOAuth={bingOAuth} t={t} />
        </div>
      )}
    </li>
  );
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ password?: string; days?: string; reload?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext();
  const { supabase } = await getUser();
  const company = ctx.company;
  const days = PRESETS.includes(Number(sp.days)) ? Number(sp.days) : 28;
  const space = (await dataSpaceStatus(supabase, [company.id]))[company.id]!;
  const conns = await loadConnections(supabase, company.id);
  const analytics = space.status === "ready" ? await loadAnalytics(ctx.userId, company, { days: String(days) }) : null;
  const current = analytics?.data.current ?? null;
  const previous = analytics?.data.previous ?? null;
  const hasData = (current?.rowCount ?? 0) > 0;
  const busy = space.status === "pending" || space.status === "preparing" || conns.runs.some((r) => r.status === "queued" || r.status === "running");
  const lastRunByConn = new Map<string, SyncRunRow>();
  for (const r of conns.runs) if (!lastRunByConn.has(r.connection_id) && r.status !== "cancelled") lastRunByConn.set(r.connection_id, r);
  const checks = await loadChecks(getPool(), company.id);
  const bingOAuth = bingOAuthConfigured(loadConfig());
  const positions = await queuePositions(getPool(), [...lastRunByConn.values()].filter((r) => r.status === "queued").map((r) => r.id));
  const single = current && current.currencies.length === 1 ? current.currencies[0]! : null;
  const money = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
  const has = (k: "sessions" | "clicks" | "spend") => (current?.daily ?? []).some((d) => d[k] !== null && d[k] !== 0);
  const desc = <T extends { value: number }>(xs: T[]) => [...xs].sort((a, b) => b.value - a.value);

  return (
    <div className="space-y-6">
      {sp.password && <Notice tone="green">{t("Your password was updated.")}</Notice>}
      {sp.reload && <Notice tone="green">{t("Reloading these days. The check runs again when the load finishes.")}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      <AutoRefresh active={busy} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("Dashboard")}</h1>
          {analytics && <p className="text-sm text-gray-600">{t("Last {n} complete days", { n: days })} · {analytics.range.from} → {analytics.range.to} · {company.timezone} · {t("compared with the previous {n} days", { n: days })}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((d) => (
            <a key={d} href={`/app?days=${d}`} className={`rounded-lg px-3 py-1.5 text-sm ring-1 ring-gray-300 ${d === days ? "bg-brand-50 text-brand-700" : "bg-white text-gray-700"}`}>{t("{n} days", { n: d })}</a>
          ))}
          <LinkButton href={`/app/analytics?days=${days}`} variant="secondary">{t("Full analytics")}</LinkButton>
        </div>
      </div>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold">{t("Connectors")}</h2>
          <a href="/app/connections" className="text-sm text-brand-700 hover:underline">{t("Manage connections →")}</a>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {conns.connections.map((c) => <ConnectorCard key={c.id} c={c} lastRun={lastRunByConn.get(c.id)} position={positions.get(lastRunByConn.get(c.id)?.id ?? "")} tz={company.timezone} check={checks.get(c.id)} canManage={ctx.access === "manage"} companyId={company.id} bingOAuth={bingOAuth} t={t} />)}
          {ctx.access === "manage" && <li>
            <a href="/app/connections" className="flex h-full min-h-32 items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white p-4 text-sm font-medium text-brand-700 hover:border-brand-300 hover:bg-brand-50">
              {t("+ Connect a source or upload CSV")}
            </a>
          </li>}
        </ul>
        {/* Only a connector whose latest load failed (an old failure fixed by a later load is not news). */}
        {[...lastRunByConn.values()].some((r) => r.status === "failed" || r.status === "dead") && (
          <p className="mt-2 text-sm text-red-700">{t("An update failed.")} <a className="underline" href="/app/connections">{t("See details")}</a>.</p>
        )}
        {conns.issues.some((i) => i.severity !== "info") && (
          <p className="mt-2 text-sm text-amber-800">{t("There are data-quality warnings.")} <a className="underline" href="/app/connections">{t("Review them")}</a>.</p>
        )}
      </section>

      {conns.connections.some((c) => c.mode !== "manual" && !c.activated_at) && (
        <Notice tone="amber">
          {t("Finish setting up")} {conns.connections.filter((c) => c.mode !== "manual" && !c.activated_at).map((c) => PROVIDER_LABEL[c.provider_id] ?? c.provider_id).join(", ")}: {t("choose the data, period and schedule, then start loading.")}{" "}
          <a className="underline" href={`/app/connections/${conns.connections.find((c) => c.mode !== "manual" && !c.activated_at)!.id}#setup`}>{t("Open setup")}</a>
        </Notice>
      )}
      {space.status !== "ready" && <Notice tone="blue">{t("The company's data space is being prepared. Charts appear once it is ready and data is imported.")}</Notice>}

      {space.status === "ready" && !hasData && (
        <EmptyState title={t("No data in this period")}>
          {t("Upload a CSV or connect a source, or choose a longer period above.")}
        </EmptyState>
      )}

      {current && hasData && (
        <>
          {current.hasSimulated && <SimulatedBanner what={t("This company has a sample-data connection.")} />}
          <OverviewCards current={current} previous={previous} />
          <div className="grid gap-4 lg:grid-cols-2">
            {has("sessions") && <LineChart title={t("Website sessions per day")} points={current.daily.map((d) => ({ x: d.date, y: d.sessions }))} format={(n) => fmtInt(n)} />}
            {has("clicks") && <LineChart title={t("Clicks per day")} points={current.daily.map((d) => ({ x: d.date, y: d.clicks }))} format={(n) => fmtInt(n)} />}
            {single && has("spend") && <LineChart title={t("Ad spend per day ({cur})", { cur: single })} points={current.daily.map((d) => ({ x: d.date, y: d.spend }))} format={(n) => fmtMoney(n, single)} />}
            <BarList
              title={t("Sessions by source")}
              items={desc(current.bySource.filter((s) => (s.totals.sessions ?? 0) > 0).map((s) => ({ label: sourceLabel(s.origin, s.source), value: s.totals.sessions!, note: s.isSimulated ? t("simulated") : undefined })))}
              format={(n) => fmtInt(n)}
            />
            <BarList
              title={t("Leads / sign-ups by source")}
              items={desc(current.bySource.filter((s) => (s.totals.leads ?? 0) > 0).map((s) => ({ label: sourceLabel(s.origin, s.source), value: s.totals.leads!, note: s.isSimulated ? t("simulated") : undefined })))}
              format={(n) => fmtInt(n)}
            />
            {single && (
              <BarList
                title={t("Revenue by source ({cur})", { cur: single })}
                items={current.bySource
                  .map((s) => ({ s, v: money(s.totals.billedRevenueByCurrency) + money(s.totals.attributedRevenueByCurrency) }))
                  .filter((x) => x.v > 0)
                  .map(({ s, v }) => ({ label: sourceLabel(s.origin, s.source), value: v, note: s.isSimulated ? t("simulated") : undefined }))}
                format={(n) => fmtMoney(n, single)}
              />
            )}
            {single && (
              <BarList
                title={t("Spend by source ({cur})", { cur: single })}
                items={current.bySource.filter((s) => s.totals.spendByCurrency[single]).map((s) => ({ label: sourceLabel(s.origin, s.source), value: s.totals.spendByCurrency[single]!, note: s.isSimulated ? t("simulated") : undefined }))}
                format={(n) => fmtMoney(n, single)}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
