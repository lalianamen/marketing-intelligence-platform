import { notFound } from "next/navigation";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { getWarehouse } from "@/server/warehouse";
import { exportLiftsLimits, loadConnection, loadRawPage, loadRuns, selectedColumns } from "@/server/connections/manage";
import { modeBadge, PROVIDER_LABEL } from "@/server/companyStatus";
import { AutoRefresh } from "@/components/AutoRefresh";
import { LoadStatus } from "@/components/LoadStatus";
import { queuePositions } from "@/server/jobs/queue";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import { ScheduleForm } from "@/components/ScheduleForm";
import { Badge, Button, Card, LinkButton, Notice } from "@/components/ui";
import { fmtDateTime, fmtInt } from "@/lib/format";
import { displayValue, parseRawTableParams, rawTableQuery, valueAt } from "@/lib/rawTable";
import { RawFilterRow } from "@/components/RawFilterRow";
import { ScrollX } from "@/components/ScrollX";
import { Expandable } from "@/components/Expandable";
import { columnCatalog } from "@/lib/columnCatalog";
import { Ga4GroupPicker } from "@/components/Ga4GroupPicker";
import { deleteConnectionAction, disconnectConnectionAction, requestHistoryAction, startLoadingAction, syncNowAction, saveGa4GroupsAction, turnOffGa4ExportAction, updateScheduleAction } from "../../actions";
import { addDays, localDate } from "@/lib/dates";
import { loadChecks } from "@/server/checks/view";
import { DataCheck } from "@/components/DataCheck";
import { TemporarySignIn } from "@/components/TemporarySignIn";
import { reconnectHref } from "@/lib/reconnect";
import { bingOAuthConfigured } from "@/server/config";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import { asNews, shortName } from "@/lib/appDbNews";
import { dismissAppDbNewsAction } from "../../actions";
import { ServiceInfo } from "@/components/ServiceInfo";
import { Hint } from "@/components/Hint";

const RUN_TONE: Record<string, "green" | "blue" | "red" | "gray"> = { succeeded: "green", running: "blue", queued: "blue", failed: "red", dead: "red", cancelled: "gray" };
const PAGE_SIZE = 100;

export default async function ConnectionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("connections");
  const db = getPool();
  const c = await loadConnection(db, ctx.userId, id);
  if (!c || c.company_id !== ctx.company.id) notFound();
  const tz = ctx.company.timezone;
  const cfg = loadConfig();
  const isGa4Live = c.provider_id === "ga4" && c.mode === "live";
  // Clarity has no dates (only the last 24 hours): no period to choose, no history to load.
  const isClarity = c.provider_id === "microsoft_clarity";
  const inSetup = c.mode !== "manual" && !c.activated_at;
  // Connectors with a choice of columns (GA4, Search Console): one table, chosen columns.
  const catalog = c.mode === "live" ? columnCatalog(c.provider_id) : null;
  const enabledReports = catalog ? selectedColumns(c) : [];
  const fieldsNow = catalog ? catalog.fields(enabledReports) : { dimensions: [], metrics: [] };
  // GA4 rows of the one table have source "ga4" (rows of the former separate reports are not shown).
  const rawSource = c.provider_id === "ga4" ? "ga4" : undefined;
  const tableYesterday = addDays(localDate(new Date(), tz), -1);
  const tp = parseRawTableParams(sp, tableYesterday);
  const [runs, raw] = await Promise.all([
    loadRuns(db, c.id),
    loadRawPage(db, (p) => getWarehouse(p, cfg), ctx.userId, c.id, tp, { source: rawSource, limit: PAGE_SIZE, offset: (tp.page - 1) * PAGE_SIZE }),
  ]);
  const cols = raw.columns;
  const parsed = raw.rows.map((r) => {
    let payload: unknown = {};
    try {
      payload = JSON.parse(r.payload_json);
    } catch {
      payload = {};
    }
    return { r, payload };
  });
  const baseQ: Record<string, string> = {};
  const href = (change: Parameters<typeof rawTableQuery>[2]) => `/app/connections/${c.id}?${rawTableQuery(baseQ, tp, { page: 1, ...change })}#raw`;
  const exportHref = (full: boolean) => `/app/connections/${c.id}/export?${rawTableQuery({ ...baseQ, ...(full ? { full: "1" } : {}) }, tp, { page: 1 })}`;
  const pages = Math.max(1, Math.ceil(raw.total / PAGE_SIZE));
  const sortLink = (key: string) => href({ sort: key, dir: tp.sort === key && tp.dir === "desc" ? "asc" : "desc" });
  const sortMark = (key: string) => (tp.sort === key ? (tp.dir === "desc" ? " ↓" : " ↑") : "");
  const b = modeBadge(c.mode);
  const name = PROVIDER_LABEL[c.provider_id] ?? c.provider_id;
  const canManage = c.access === "manage";
  const busy = runs.some((r) => r.status === "queued" || r.status === "running");
  const current = runs.find((r) => r.status !== "cancelled");
  const position = current?.status === "queued" ? (await queuePositions(db, [current.id])).get(current.id) : undefined;
  const yesterday = addDays(localDate(new Date(), tz), -1);
  const check = (await loadChecks(db, ctx.company.id)).get(c.id);
  const bingOAuth = bingOAuthConfigured(cfg);
  const news = c.provider_id === "app_database" ? asNews((c.settings as Record<string, unknown> | null)?.schema_news) : [];
  const historyRunning = runs.some((r) => r.trigger === "backfill" && (r.status === "queued" || r.status === "running"));

  // Microsoft Ads: the same sign-in makes the search ads on Bing.
  const alsoAds = c.provider_id === "microsoft_ads" ? [t("Making and switching ads on Bing from here stops too.")] : [];
  const alsoPosts = ["meta_ads", "facebook_page", "instagram", "x_twitter"].includes(c.provider_id);
  return (
    <div className="space-y-6">
      <AutoRefresh active={busy} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <a href="/app/connections" className="text-sm text-brand-700 hover:underline">{t("← Connectors")}</a>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">{name} <Badge tone={b.tone}>{t(b.text)}</Badge> {inSetup ? <Badge tone="amber">{t("Needs setup")}</Badge> : <LoadStatus run={current} position={position} tz={tz} />}</h1>
          {c.external_account_name && <p className="text-sm text-gray-600">{c.external_account_name}</p>}
          <ServiceInfo id={c.provider_id} t={t} />
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2" data-testid="connector-actions">
            {inSetup ? null : c.mode === "manual" ? (
              <LinkButton href="/app/connections/csv">{t("Upload new file")}</LinkButton>
            ) : (
              <form action={syncNowAction}>
                <input type="hidden" name="connection_id" value={c.id} />
                <input type="hidden" name="back" value={`/app/connections/${c.id}`} />
                <Button>{t("Update now")}</Button>
              </form>
            )}
            {c.mode !== "manual" && (
              <ConfirmButton
                action={disconnectConnectionAction}
                fields={{ connection_id: c.id }}
                label={t("Disconnect")}
                danger={false}
                title={t("Disconnect {name}?", { name })}
                lines={[t("Automatic updates stop and the stored sign-in is removed."), ...(alsoPosts ? [t("Posting to it from the Media library stops too.")] : []), ...alsoAds, t("Data already imported stays on the dashboard.")]}
                confirmLabel={t("Disconnect")}
                pendingLabel={t("Disconnecting…")}
              />
            )}
            <ConfirmButton
              action={deleteConnectionAction}
              fields={{ connection_id: c.id }}
              label={t("Delete")}
              title={t("Delete {name}?", { name: `${name}${c.external_account_name ? ` (${c.external_account_name})` : ""}` })}
              lines={[
                t("The connector and all data it imported will be permanently deleted from the database."),
                ...(alsoPosts ? [t("Posting to it from the Media library stops too.")] : []),
                ...alsoAds,
                t("Dashboard and analytics numbers from this source disappear. Other sources are not affected."),
                t("This cannot be undone."),
              ]}
              confirmLabel={t("Delete connector and its data")}
              pendingLabel={t("Deleting…")}
            />
          </div>
        )}
      </div>
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {news.length > 0 && (
        <Card title={t("New in your app's data")}>
          <div id="news" data-testid="app-db-news" />
          <p className="text-sm text-gray-600">
            {t("Your database has new things since the platform first looked. New events are already counted and can be funnel steps. New tables and fields are not used yet: they need to be added to the marketing_intel folder first.")}
          </p>
          <ul className="mt-3 divide-y divide-gray-100 text-sm">
            {news.map((n) => (
              <li key={`${n.kind}:${n.name}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <Badge tone={n.kind === "event" ? "green" : "amber"}>{n.kind === "event" ? t("event") : n.kind === "table" ? t("table") : t("field")}</Badge>{" "}
                  <span className="font-mono">{shortName(n.name)}</span>{" "}
                  <span className="text-gray-500">{n.kind === "event" ? t("first on {date}", { date: n.since }) : t("found on {date}", { date: n.since })}</span>
                </span>
                <span className="text-xs text-gray-600">{n.kind === "event" ? <a href="/app/funnel#stages" className="text-brand-700 hover:underline">{t("Already counted · add to funnel steps")}</a> : t("Not used yet")}</span>
              </li>
            ))}
          </ul>
          {canManage && (
            <form action={dismissAppDbNewsAction} className="mt-3">
              <input type="hidden" name="connection_id" value={c.id} />
              <SubmitButton pendingText={t("Saving…")}>{t("Got it, hide")}</SubmitButton>
            </form>
          )}
        </Card>
      )}
      {sp.queued && <Notice tone="green">{t("Update requested.")}</Notice>}
      {sp.reload && <Notice tone="green">{t("Reloading these days. The check runs again when the load finishes.")}</Notice>}
      {sp.restarted && <Notice tone="green">{t("All data of this connector was deleted and loading started again with the new columns for the last 30 days ({from} → {to}).", { from: sp.rfrom ?? "", to: sp.rto ?? "" })}</Notice>}
      {sp.started && <Notice tone="green">{t("Loading started in {n} part(s) of up to one month. Automatic updates are on as chosen.", { n: sp.started })}</Notice>}

      {inSetup && (
        <section id="setup" className="space-y-4 rounded-xl border-2 border-brand-200 bg-white p-5" data-testid="connector-setup">
          <div>
            <h2 className="text-lg font-semibold">{t("Set up before the first load")}</h2>
            <p className="text-sm text-gray-600">{t("Nothing has been loaded yet. Choose what to collect, for which period and how often, then press Start loading.")}</p>
          </div>
          <Notice tone="amber">
            {isClarity ? (
              <Rich text={t("Choose the breakdowns **now**, before the first load. Clarity cannot give past days, so a later change applies only to new days; the days already loaded keep their columns.")} />
            ) : (
              <Rich text={t("Switch on all the data you need **now**, before the first load. If you change the data later, all data of this connector is deleted and only the last 30 days are loaded again — and a new load takes time.")} />
            )}
          </Notice>
          <ol className="space-y-1 text-sm text-gray-700">
            <li><strong>{t("1. What to collect")}</strong> — {catalog ? t("switch groups on in the list below; their columns are added to the one table (the dashboard columns are always included).") : t("this source has one standard table.")}</li>
            <li><Rich text={t("**2. Period** and **3. Schedule** — in the form below.")} /></li>
          </ol>
        </section>
      )}

      {catalog && (
        <details id="ga4-reports" className="rounded-xl border border-gray-200 bg-white p-5" data-testid="ga4-catalog" open={inSetup || Boolean(sp.groups_saved || sp.groups_unchanged || sp.error || sp.export || sp.export_error || sp.export_off)}>
          <summary className="cursor-pointer text-base font-semibold">{t("Data in the table")} <span className="ml-2 text-sm font-normal text-gray-500">{catalog.maxBreakdowns !== undefined ? t("{n} of {max} breakdowns", { n: fieldsNow.dimensions.length - 1, max: catalog.maxBreakdowns }) : exportLiftsLimits(c) || catalog.maxDimensions === null ? t("{d} breakdowns · {m} numbers", { d: fieldsNow.dimensions.length, m: fieldsNow.metrics.length }) : t("{d} of {dmax} breakdowns · {m} of {mmax} numbers", { d: fieldsNow.dimensions.length, dmax: catalog.maxDimensions, m: fieldsNow.metrics.length, mmax: catalog.maxMetrics ?? "" })}</span></summary>
          <p className="mt-2 text-xs text-gray-500">
            {inSetup
              ? t("Tick every column you want in the table before the first load — a whole group with its switch, or single fields.")
              : isClarity
              ? t("Tick up to 3 breakdowns, then press Save. The change applies to new days; days already loaded keep their columns.")
              : t("Tick the columns you want — a whole group with its switch, or single fields. Choose everything first, then press Save: only then all data of this connector is deleted and the last 30 days are loaded again.")}
            {" "}{t("Fewer breakdowns give fewer, larger rows: a removed breakdown is added up into the remaining ones.")}
            {catalog.maxDimensions !== null && !exportLiftsLimits(c) && <>{" "}{t("GA4 allows at most {d} breakdowns and {m} numbers in one table.", { d: catalog.maxDimensions, m: catalog.maxMetrics ?? "" })}</>}
          </p>
          {isGa4Live && !inSetup && (
            <section id="full-data" className="mt-4 rounded-lg border border-blue-100 bg-blue-50/40 p-4" data-testid="full-data">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold">
                    {t("Full data")} <span className="ml-1 text-sm font-normal text-gray-500">{t("GA4 BigQuery export")}</span>{" "}
                    {c.export?.status === "active" ? <Badge tone="green">{t("on")}</Badge> : c.export?.status === "waiting_first_export" ? <Badge tone="amber">{t("waiting for the first day")}</Badge> : c.export?.status === "failed" ? <Badge tone="red">{t("not turned on")}</Badge> : <Badge tone="gray">{t("off")}</Badge>}
                  </h3>
                  <p className="mt-1 max-w-3xl text-sm text-gray-600">
                    {t("Google copies every event of your site into the platform's BigQuery once a day. The table is then built from those events: any columns together, no limit of 9 breakdowns.")}
                  </p>
                </div>
                {canManage && (!c.export || c.export.status === "failed") && (
                  <a href={`/api/oauth/google/start?provider=ga4&purpose=ga4_export&company=${c.company_id}&connection=${c.id}`} className="inline-flex items-center justify-center min-h-11 rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700" data-testid="turn-on-full-data">
                    {c.export?.status === "failed" ? t("Try again") : t("Turn on full data")}
                  </a>
                )}
                {canManage && (c.export?.status === "active" || c.export?.status === "waiting_first_export") && (
                  <ConfirmButton
                    action={turnOffGa4ExportAction}
                    fields={{ connection_id: c.id }}
                    label={t("Turn off")}
                    title={t("Turn off full data?")}
                    lines={[
                      t("The export link is removed in GA4, and the exported events are deleted from the platform."),
                      t("The table keeps what is loaded now; new days come from the standard GA4 connection again (at most 9 breakdowns)."),
                    ]}
                    confirmLabel={t("Turn off full data")}
                    pendingLabel={t("Turning off…")}
                  />
                )}
              </div>
              {sp.export === "started" && <div className="mt-3"><Notice tone="green">{t("Full data is turned on. Google sends the first day within about 24 hours; the platform picks it up automatically.")}</Notice></div>}
              {sp.export_off && <div className="mt-3"><Notice tone="blue">{t("Full data was turned off.")}</Notice></div>}
              {(sp.export_error || c.export?.error) && <div className="mt-3"><Notice tone="red">{t(sp.export_error ?? c.export?.error ?? "")}</Notice></div>}
              {c.export?.access_pending && (
                <div className="mt-3"><Notice tone="amber">{t("The platform's temporary access to this GA4 property is still there. It is removed automatically at the next update of this connector.")}</Notice></div>
              )}
              {c.export?.status === "waiting_first_export" && (
                <p className="mt-3 text-sm text-gray-700">{t("Turned on {time}. Waiting for Google's first daily export (usually within 24 hours). Until then the table is loaded as before.", { time: c.export.linked_at ? fmtDateTime(c.export.linked_at, tz) : "" })}</p>
              )}
              {c.export?.status === "active" && (
                <p className="mt-3 text-sm text-gray-700" data-testid="full-data-range"><Rich text={t("Full data from **{first}** to **{last}**. Earlier days come from the standard GA4 connection.", { first: String(c.export.first ?? ""), last: String(c.export.last ?? "") })} /></p>
              )}
              {!c.export && (
                <details className="mt-3 text-sm text-gray-700">
                  <summary className="cursor-pointer font-medium">{t("What happens when I turn it on")}</summary>
                  <ol className="mt-2 list-decimal space-y-1 pl-5">
                    <li><Rich text={t("Google asks you to allow the platform to manage this GA4 property. Your Google account needs the **Administrator** role on it.")} /></li>
                    <li>{t("The platform adds its own service account to the property for a few seconds, creates the BigQuery export link, and removes the service account again. Nothing else in GA4 is changed.")}</li>
                    <li>{t("From tomorrow Google sends each day's events. Days before that stay as they are loaded now (GA4 does not export the past).")}</li>
                    <li>{t("You can turn it off here at any time: the link is removed and the exported events are deleted.")}</li>
                  </ol>
                </details>
              )}
            </section>
          )}
          {sp.groups_saved && <div className="mt-3"><Notice tone="green">{inSetup ? t("Saved. These columns will be in the table from the first load.") : t("Saved. New days get these columns; days already loaded keep theirs (Clarity cannot reload the past).")}</Notice></div>}
          {sp.groups_unchanged && <div className="mt-3"><Notice tone="blue">{t("Nothing changed, so nothing was deleted or reloaded.")}</Notice></div>}
          <Ga4GroupPicker
            key={enabledReports.join(",")}
            action={saveGa4GroupsAction}
            connectionId={c.id}
            groups={catalog.groups}
            provider={c.provider_id}
            saved={enabledReports}
            canManage={canManage}
            reloadOnSave={!inSetup && !isClarity}
            unlimited={exportLiftsLimits(c)}
          />
        </details>
      )}

      {inSetup && canManage && (
        <Card title={<span className="flex items-center gap-2">{t("Period and schedule")} <Hint text={t("How many past days to load now and when to update later. The filled-in choice suits most businesses: just press Start loading.")} /></span>}>
          <form action={startLoadingAction} className="space-y-4 text-sm" data-testid="start-loading-form">
            <input type="hidden" name="connection_id" value={c.id} />
            {isClarity ? (
              <fieldset className="space-y-1">
                <legend className="font-medium text-gray-800">{t("2. Period")}</legend>
                <input type="hidden" name="from" value={yesterday} />
                <input type="hidden" name="to" value={yesterday} />
                <p className="text-gray-600">{t("Clarity gives only the last 24 hours, so the first load is yesterday and history builds up day by day from now on. Past days cannot be loaded.")}</p>
              </fieldset>
            ) : (
              <fieldset className="space-y-2">
                <legend className="font-medium text-gray-800">{t("2. Period to load")}</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="block">
                    <span className="text-gray-700">{t("From")}</span>
                    <input type="date" name="from" required min={addDays(yesterday, -399)} max={yesterday} defaultValue={addDays(yesterday, -29)} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" />
                  </label>
                  <label className="block">
                    <span className="text-gray-700">{t("To")}</span>
                    <input type="date" name="to" required min={addDays(yesterday, -399)} max={yesterday} defaultValue={yesterday} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" />
                  </label>
                  <span className="text-xs text-gray-500">{t("Default: the last 30 complete days. Up to 400 days back, loaded in parts of up to one month.")}</span>
                </div>
              </fieldset>
            )}
            <fieldset className="space-y-2">
              <legend className="font-medium text-gray-800">{t("3. Automatic updates")}</legend>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2"><input type="radio" name="frequency" value="daily" defaultChecked /> {t("Every day at")}</label>
                <input type="time" name="local_time" defaultValue={c.schedule?.local_time ?? "06:00"} required className="rounded-lg border border-gray-300 px-3 py-2" />
                <span className="text-gray-500">{tz}</span>
              </div>
              <label className="flex items-center gap-2"><input type="radio" name="frequency" value="manual" /> {t("Only when I press “Update now”")}</label>
            </fieldset>
            <SubmitButton pendingText={t("Starting…")}>{t("Start loading")}</SubmitButton>
          </form>
        </Card>
      )}

      {!inSetup && (
        <>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t("Status")}>
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Status")}</dt><dd><Badge tone={c.status === "connected" ? "green" : c.status === "expired" || c.status === "error" ? "red" : "gray"}>{c.status === "expired" ? t("Needs reconnecting") : t(c.status)}</Badge></dd></div>
            <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Last update")}</dt><dd>{fmtDateTime(c.last_synced_at, tz)}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Data up to")}</dt><dd>{c.data_as_of ?? "—"}</dd></div>
            {c.external_account_id && <div className="flex justify-between gap-2"><dt className="text-gray-500">{c.provider_id === "ga4" ? t("Property ID") : t("Account ID")}</dt><dd className="font-mono">{c.external_account_id}</dd></div>}
            <div className="flex justify-between gap-2"><dt className="text-gray-500">{t("Connected")}</dt><dd>{fmtDateTime(c.created_at, tz)}</dd></div>
          </dl>
          {c.last_error && <p className="mt-2 text-xs text-red-700">{t(c.last_error)}</p>}
          {c.status === "expired" && canManage && check?.problem_code !== "auth_expired" && <div className="mt-3"><LinkButton href={reconnectHref(c.provider_id, ctx.company.id, { bingOAuth })}>{t("Reconnect")}</LinkButton></div>}
          {c.status === "connected" && <TemporarySignIn provider={c.provider_id} until={c.settings?.sign_in_expires_at} reconnect={null} tz={tz} t={t} />}
          {/* Always possible, not only after the sign-in has expired. */}
          {c.status === "connected" && c.mode === "live" && canManage && <div className="mt-3"><LinkButton variant="secondary" href={reconnectHref(c.provider_id, ctx.company.id, { bingOAuth })}>{t("Reconnect")}</LinkButton></div>}
          {c.mode === "live" && (
            <div className="mt-3 border-t border-gray-100 pt-3">
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-500">{t("Data check")}</p>
              {check ? (
                <DataCheck check={check} canManage={canManage} connectionId={c.id} providerId={c.provider_id} companyId={ctx.company.id} tz={tz} back={`/app/connections/${c.id}`} bingOAuth={bingOAuth} t={t} />
              ) : (
                <p className="text-sm text-gray-500">{t("Checked automatically after the next load.")}</p>
              )}
            </div>
          )}
        </Card>

        <div id="schedule" className="lg:col-span-2">
        <Card title={<span className="flex items-center gap-2">{t("Automatic updates")} <Hint text={t("The platform picks up new numbers by itself at this time, so you do not have to press anything. Free. Early morning is best: the day before is complete by then.")} /></span>}>
          {c.mode === "manual" || !c.schedule ? (
            <p className="text-sm text-gray-600">{t("CSV files are uploaded by hand, so there is no schedule. Re-uploading replaces numbers for the same day, source and campaign.")}</p>
          ) : canManage ? (
            <ScheduleForm
              key={`${c.schedule.frequency}-${c.schedule.local_time}`}
              action={updateScheduleAction}
              connectionId={c.id}
              saved={{ frequency: c.schedule.frequency, localTime: c.schedule.local_time }}
              timezone={c.schedule.timezone}
              justSaved={Boolean(sp.saved)}
              nextRunText={
                c.schedule.frequency === "daily" && c.schedule.next_run_at
                  ? new Date(c.schedule.next_run_at).getTime() <= Date.now()
                    ? t("Next update: due now — it starts within a minute or two.")
                    : t("Next update: about {time}.", { time: fmtDateTime(c.schedule.next_run_at, tz) })
                  : t("Automatic updates are off.")
              }
            />
          ) : (
            <p className="text-sm text-gray-600">{c.schedule.frequency === "daily" ? t("Every day at {time} ({tz}).", { time: c.schedule.local_time, tz: c.schedule.timezone }) : t("Only manual updates.")}</p>
          )}
        </Card>
        </div>
      </div>

      {canManage && c.mode !== "manual" && !isClarity && (
        <Card title={<span className="flex items-center gap-2">{t("Load history")} <Hint text={t("Brings in numbers from before you connected the service, so you can compare with earlier months. Free. You need it once.")} /></span>}>
          <div id="history" />
          {sp.history && <div className="mb-3"><Notice tone="green">{t("History load queued in {n} part(s) of up to one month. Parts load one after another; progress shows in Update history.", { n: sp.history })}</Notice></div>}
          <p className="text-sm text-gray-600">
            {t("Load past days, for example before the connector was added. To stay reliable, a period is loaded in parts of up to one month each; if one part fails, only that part is retried. The first connection always loads the last 30 days.")}
          </p>
          <form action={requestHistoryAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm" data-testid="history-form">
            <input type="hidden" name="connection_id" value={c.id} />
            <label className="block">
              <span className="text-gray-700">{t("From")}</span>
              <input type="date" name="from" required min={addDays(yesterday, -399)} max={yesterday} defaultValue={addDays(yesterday, -89)} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" />
            </label>
            <label className="block">
              <span className="text-gray-700">{t("To")}</span>
              <input type="date" name="to" required min={addDays(yesterday, -399)} max={yesterday} defaultValue={yesterday} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" />
            </label>
            <SubmitButton pendingText={t("Queuing…")}>{historyRunning ? t("Loading…") : t("Load history")}</SubmitButton>
            <span className="text-xs text-gray-500">{t("Up to 400 days back. Days already loaded are replaced, never duplicated.")}</span>
          </form>
        </Card>
      )}

      <Card title={t("Update history")}>
        {runs.length === 0 ? <p className="text-sm text-gray-600">{t("No updates yet.")}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-gray-500"><tr><th className="py-2">{t("When")}</th><th>{t("Type")}</th><th>{t("Days")}</th><th>{t("Rows")}</th><th>{t("Result")}</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {runs.slice(0, 3).map((r) => (
                  <tr key={r.id} data-testid="sync-run">
                    <td className="py-2">{fmtDateTime(r.created_at.toISOString(), tz)}</td>
                    <td>{r.trigger === "backfill" ? t("history") : t(r.trigger.replace("_", " "))}</td>
                    <td>{r.window_start ? `${r.window_start} → ${r.window_end}` : "—"}</td>
                    <td>{fmtInt(r.rows_written)}</td>
                    <td><Badge tone={RUN_TONE[r.status] ?? "gray"}>{t(r.status)}</Badge>{r.error_code && r.status !== "succeeded" && <span className={`ml-1 text-xs ${r.error_code === "report_pending" ? "text-gray-500" : "text-red-700"}`}>{r.error_code === "report_pending" ? t("waiting for the report") : r.error_code}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
        </>
      )}

      {!inSetup && (
      <Card title={<span className="flex items-center gap-2">{t("Raw data")} <Hint text={t("The rows exactly as the service sent them, for checking a number. For everyday work the dashboard is enough.")} /></span>}>
        <p id="raw" className="mb-3 text-xs text-gray-500">
          {t("Exactly what {name} returned, before any calculation. One row per day and value; repeated updates replace rows, never duplicate them.", { name })}
        </p>
        <Expandable title={`${name} — ${t("raw data")}`}>
        <form method="get" action={`/app/connections/${c.id}#raw`} className="mb-3 space-y-2 rounded-lg border border-gray-100 bg-gray-50 p-3 text-xs" data-testid="raw-filters">
          {Object.entries(baseQ).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          {tp.sort !== "day" && <input type="hidden" name="sort" value={tp.sort} />}
          {tp.dir !== "desc" && <input type="hidden" name="dir" value={tp.dir} />}
          <div className="flex flex-wrap items-end gap-2">
            <span className="font-medium text-gray-700">{t("Period")}</span>
            {[["7", t("7 days")], ["30", t("30 days")], ["90", t("90 days")], ["all", t("All")]].map(([v, l]) => (
              <a key={v} href={href({ preset: v!, from: null, to: null })} className={`rounded-md px-2 py-1 ring-1 ${tp.preset === v ? "bg-brand-50 text-brand-700 ring-brand-200" : "bg-white text-gray-700 ring-gray-200"}`}>{l}</a>
            ))}
            <label className="flex items-center gap-1">{t("from")} <input type="date" name="from" defaultValue={tp.from ?? ""} className="rounded border border-gray-300 px-1.5 py-1" /></label>
            <label className="flex items-center gap-1">{t("to")} <input type="date" name="to" defaultValue={tp.to ?? ""} className="rounded border border-gray-300 px-1.5 py-1" /></label>
            <input type="hidden" name="period" value="custom" />
          </div>
          {[1, 2, 3].map((n) => (
            <RawFilterRow
              key={`${n}-${sp[`f${n}c`] ?? ""}`}
              n={n}
              columns={cols.map((col) => col.label)}
              valuesUrl={`/app/connections/${c.id}/values`}
              initial={{ col: sp[`f${n}c`] ?? "", op: sp[`f${n}o`] ?? "eq", value: sp[`f${n}v`] ?? "" }}
              initialValues={raw.suggestions[sp[`f${n}c`] ?? ""] ?? []}
            />
          ))}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button className="inline-flex items-center justify-center rounded-xl bg-brand-600 px-4 py-2 font-semibold text-white min-h-11 text-[15px]">{t("Apply")}</button>
            <a href={`/app/connections/${c.id}?${new URLSearchParams(baseQ).toString()}#raw`} className="inline-flex items-center justify-center min-h-11 rounded-xl px-4 py-2 text-gray-700 ring-1 ring-gray-300 text-[15px]">{t("Reset")}</a>
            <span className="ml-auto flex flex-wrap gap-2">
              <a href={exportHref(false)} className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 font-medium text-gray-800 ring-1 ring-gray-300 text-[15px]" data-testid="export-view">{t("Export this view (CSV)")}</a>
              <a href={exportHref(true)} className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 font-medium text-gray-800 ring-1 ring-gray-300 text-[15px]" data-testid="export-all">{t("Export full period (CSV)")}</a>
            </span>
          </div>
        </form>
        {!raw.available ? <p className="text-sm text-gray-600">{t("The company's data space is not ready yet.")}</p> : raw.total === 0 ? (
          <p className="text-sm text-gray-600">{t("No rows for this period and filters.")}</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-gray-600" data-testid="raw-total">{t("{n} rows", { n: raw.total.toLocaleString("en-US") })} · {t("page {p} of {total}", { p: tp.page, total: pages })}{tp.from || tp.to ? ` · ${tp.from ?? "…"} → ${tp.to ?? "…"}` : ` · ${t("all days")}`}</p>
            <ScrollX className="raw-scroll max-h-[32rem] rounded-lg border border-gray-100">
              <table className="w-full text-left text-xs" data-testid="raw-table">
                <thead className="sticky top-0 bg-gray-50 uppercase text-gray-500">
                  <tr>
                    <th className="px-2 py-2"><a href={sortLink("day")} className="hover:text-gray-900">{t("Day")}{sortMark("day")}</a></th>
                    {cols.map((col) => <th key={col.label} className="whitespace-nowrap px-2"><a href={sortLink(col.label)} className="hover:text-gray-900">{col.label}{sortMark(col.label)}</a></th>)}
                    <th className="whitespace-nowrap px-2 pr-6"><a href={sortLink("imported")} className="hover:text-gray-900">{t("Imported")}{sortMark("imported")}</a></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 font-mono">
                  {parsed.map(({ r, payload }) => (
                    <tr key={r.record_id}>
                      <td className="whitespace-nowrap px-2 py-1.5 font-sans">{r.record_date}</td>
                      {cols.map((col) => { const v = valueAt(payload, col.path); const shown = displayValue(col.label, v); return <td key={col.label} className="whitespace-nowrap px-2" title={shown !== v ? v : undefined}>{shown}</td>; })}
                      <td className="whitespace-nowrap px-2 pr-6 font-sans text-gray-500">{fmtDateTime(r.ingested_at, tz)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollX>
            {pages > 1 && (
              <div className="mt-2 flex items-center gap-2 text-xs">
                {tp.page > 1 && <a href={href({ page: tp.page - 1 })} className="inline-flex items-center justify-center min-h-11 rounded-xl px-4 py-2 ring-1 ring-gray-300 text-[15px]">{t("← Previous")}</a>}
                {tp.page < pages && <a href={href({ page: tp.page + 1 })} className="inline-flex items-center justify-center min-h-11 rounded-xl px-4 py-2 ring-1 ring-gray-300 text-[15px]">{t("Next →")}</a>}
              </div>
            )}
          </>
        )}
        </Expandable>
      </Card>
      )}
    </div>
  );
}
