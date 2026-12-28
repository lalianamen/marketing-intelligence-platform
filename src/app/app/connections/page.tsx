import { getCompanyContext } from "@/server/appContext";
import { Rich } from "@/components/Rich";
import { getUser } from "@/server/supabase/server";
import { dataSpaceStatus, loadConnections, modeBadge, PROVIDER_LABEL, type SyncRunRow } from "@/server/companyStatus";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Badge, Button, Card, EmptyState, LinkButton, Notice } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { LoadStatus } from "@/components/LoadStatus";
import { getPool } from "@/server/db";
import { queuePositions } from "@/server/jobs/queue";
import { syncNowAction } from "../actions";
import { getT } from "@/server/i18n";
import { asNews } from "@/lib/appDbNews";
import { loadChecks } from "@/server/checks/view";
import { DataCheck } from "@/components/DataCheck";
import { TemporarySignIn } from "@/components/TemporarySignIn";
import { reconnectHref } from "@/lib/reconnect";
import { bingOAuthConfigured, loadConfig } from "@/server/config";
import { PackChecklist } from "@/components/PackChecklist";
import { packFor } from "@/lib/packs";
import { TransferHints, type TransferHint } from "@/components/TransferHints";
import { PageHelp } from "@/components/ServiceInfo";


export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ reload?: string; error?: string; imported?: string; sample?: string; queued?: string; oauth?: string; connected?: string; deleted?: string; transferred?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("connections");
  const canManage = ctx.access === "manage";
  const { supabase } = await getUser();
  const company = ctx.company;
  const [spaces, { connections, runs, issues }, checks, hints] = await Promise.all([
    dataSpaceStatus(supabase, [company.id]),
    loadConnections(supabase, company.id),
    loadChecks(getPool(), company.id),
    // Only the owner/admin of the company's workspace gets rows here (checked in the database).
    supabase.rpc("company_transfer_hints", { p_company_id: company.id }),
  ]);
  const space = spaces[company.id]!;
  const running = runs.some((r) => r.status === "queued" || r.status === "running");
  const lastRun = new Map<string, SyncRunRow>();
  for (const r of runs) if (!lastRun.has(r.connection_id) && r.status !== "cancelled") lastRun.set(r.connection_id, r);
  const positions = await queuePositions(getPool(), [...lastRun.values()].filter((r) => r.status === "queued").map((r) => r.id));
  const bingOAuth = bingOAuthConfigured(loadConfig());
  const transferHints = (hints.data ?? []) as TransferHint[];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Connectors")}</h1>
          <p className="text-sm text-gray-600">{t("Connected sources update automatically every night ({tz}).", { tz: company.timezone })}</p>
        </div>
        {canManage ? <LinkButton href="/app/connections/new">{t("+ Add connector")}</LinkButton> : <span className="text-xs text-gray-500">{t("View-only access")}</span>}
      </div>
      <PageHelp id="connections" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.transferred && <Notice tone="green">{t("“{name}” is now yours. Everything stayed in place: numbers, dashboard, connections and settings.", { name: company.name })}</Notice>}
      {canManage && <TransferHints companyId={company.id} hints={transferHints} t={t} />}
      {sp.reload && <Notice tone="green">{t("Reloading these days. The check runs again when the load finishes.")}</Notice>}
      {sp.oauth && <Notice tone="amber">{t(sp.oauth)}</Notice>}
      {sp.imported && <Notice tone="green">{t("Import started. Your data will appear in the dashboard in a moment.")}</Notice>}
      {sp.sample && <Notice tone="green">{t("Sample data connection added.")}</Notice>}
      {sp.queued && <Notice tone="green">{t("Update requested.")}</Notice>}
      {sp.deleted && <Notice tone="green">{t("Connector deleted: {name}. Its data was removed from the dashboard.", { name: sp.deleted })}</Notice>}
      {sp.connected && <Notice tone="green">{t("Connected: {name}. The first import is running — numbers appear on the dashboard in a minute or two.", { name: sp.connected })}</Notice>}
      {space.status !== "ready" && <Notice tone="blue">{t("This company's data space is still being prepared ({status}). You can add data once it is ready.", { status: t(space.status) })}</Notice>}
      <AutoRefresh active={running || space.status === "pending" || space.status === "preparing"} />
      <PackChecklist pack={packFor(company.business_type)} connections={connections} canManage={canManage} t={t} />

      {ctx.tabs.includes("studio") && (
        <Notice tone="blue">
          <Rich text={t("TikTok, YouTube and X for posting are connected in [Media library → Connectors](/app/studio/channels). Facebook and Instagram are [connected here](/app/connections/meta), for reports and posting at once.")} />
        </Notice>
      )}

      {connections.length === 0 ? (
        <EmptyState title={t("No connectors yet")}>
          {t("Connect a source or upload a CSV to start collecting this company's data.")}
          {canManage && <div className="mt-4"><LinkButton href="/app/connections/new">{t("+ Add connector")}</LinkButton></div>}
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {connections.map((c) => {
            const b = modeBadge(c.mode);
            const r = lastRun.get(c.id);
            return (
              <li key={c.id} className="flex flex-col rounded-xl border border-gray-200 bg-white p-4" data-testid="connection-row">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <a href={`/app/connections/${c.id}`} className="text-lg font-semibold text-gray-900 hover:text-brand-700 hover:underline">{PROVIDER_LABEL[c.provider_id] ?? c.provider_id}</a>
                    {c.external_account_name && <p className="text-xs text-gray-500">{c.external_account_name}</p>}
                  </div>
                  <Badge tone={b.tone}>{t(b.text)}</Badge>
                </div>
                <dl className="mt-3 space-y-1 text-sm">
                  <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Status")}</dt><dd><Badge tone={c.status === "connected" ? "green" : c.status === "expired" || c.status === "error" ? "red" : "gray"}>{c.status === "expired" ? t("Needs reconnecting") : t(c.status)}</Badge></dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Last update")}</dt><dd className="text-gray-900">{fmtDateTime(c.last_synced_at, company.timezone)}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Data up to")}</dt><dd className="text-gray-900">{c.data_as_of ?? "—"}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Loading")}</dt><dd>{c.mode !== "manual" && !c.activated_at ? <a href={`/app/connections/${c.id}#setup`}><Badge tone="amber">{t("Needs setup")}</Badge></a> : <LoadStatus run={r} position={r ? positions.get(r.id) : undefined} tz={company.timezone} />}</dd></div>
                </dl>
                {c.last_error && <p className="mt-2 text-xs text-red-700">{t(c.last_error)}</p>}
                {c.status === "connected" && <TemporarySignIn provider={c.provider_id} until={c.sign_in_expires_at} reconnect={canManage ? reconnectHref(c.provider_id, company.id, { bingOAuth }) : null} tz={company.timezone} t={t} />}
                {c.mode === "live" && c.activated_at && (
                  <div className="mt-3 border-t border-gray-100 pt-2">
                    <DataCheck check={checks.get(c.id)} canManage={canManage} connectionId={c.id} providerId={c.provider_id} companyId={company.id} tz={company.timezone} back="/app/connections" bingOAuth={bingOAuth} t={t} />
                  </div>
                )}
                {asNews(c.schema_news).length > 0 && (
                  <a href={`/app/connections/${c.id}#news`} className="mt-2 block text-xs font-medium text-brand-700 hover:underline" data-testid="app-db-news-badge">
                    {t("New in your data: {n}", { n: asNews(c.schema_news).length })}
                  </a>
                )}
                <div className="mt-auto flex flex-wrap gap-2 pt-4">
                  {c.mode !== "manual" && !c.activated_at ? <LinkButton href={`/app/connections/${c.id}#setup`}>{t("Finish setup")}</LinkButton> : <LinkButton href={`/app/connections/${c.id}`} variant="secondary">{t("Open")}</LinkButton>}
                  {c.mode === "manual" && <LinkButton href="/app/connections/csv" variant="secondary">{t("Upload new file")}</LinkButton>}
                  {c.mode !== "manual" && c.activated_at && (
                    <form action={syncNowAction}>
                      <input type="hidden" name="connection_id" value={c.id} />
                      <Button variant="secondary">{t("Update now")}</Button>
                    </form>
                  )}
                </div>
              </li>
            );
          })}
          {canManage && <li>
            <a href="/app/connections/new" className="flex h-full min-h-40 items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white p-4 text-sm font-medium text-brand-700 hover:border-brand-300 hover:bg-brand-50">{t("+ Add connector")}</a>
          </li>}
        </ul>
      )}

      {connections.length > 0 && (
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("Recent updates")}>
          {runs.length === 0 ? <p className="text-sm text-gray-600">{t("No updates yet.")}</p> : (
            <ul className="divide-y divide-gray-100 text-sm">
              {runs.map((r) => (
                <li key={r.id} className="py-2" data-testid="sync-run">
                  <div className="flex items-center justify-between gap-2">
                    <span>{PROVIDER_LABEL[r.provider_id] ?? r.provider_id} · {t(r.trigger.replace("_", " "))}{r.is_simulated ? ` · ${t("sample data")}` : ""}</span>
                    <Badge tone={r.status === "succeeded" ? "green" : r.status === "failed" || r.status === "dead" ? "red" : r.status === "cancelled" ? "gray" : "blue"}>{t(r.status)}</Badge>
                  </div>
                  <div className="text-xs text-gray-500">
                    {fmtDateTime(r.created_at, company.timezone)}{r.window_start ? ` · ${t("days")} ${r.window_start} → ${r.window_end}` : ""} · {t("{n} rows", { n: r.rows_written })}{r.attempts > 1 ? ` · ${t("attempt {n}", { n: r.attempts })}` : ""}
                  </div>
                  {r.error_code === "report_pending" && r.status === "queued" ? <div className="text-xs text-gray-500">{t("Waiting for the report: the source is preparing it")}</div> : r.error_code && r.status !== "succeeded" && <div className="text-xs text-red-700">{r.status === "queued" ? t("Will retry automatically: ") : ""}{r.error_code}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t("Data checks")}>
          {issues.length === 0 ? <p className="text-sm text-gray-600">{t("No open data-quality notes.")}</p> : (
            <ul className="divide-y divide-gray-100 text-sm">
              {issues.map((i) => (
                <li key={i.id} className="py-2">
                  <Badge tone={i.severity === "error" ? "red" : i.severity === "warning" ? "amber" : "gray"}>{t(i.severity)}</Badge>{" "}
                  {t(i.message)}{i.metric_date ? ` (${i.metric_date})` : ""}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      )}
    </div>
  );
}
