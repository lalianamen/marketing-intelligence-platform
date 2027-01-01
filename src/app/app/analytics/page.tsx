import { getCompanyContext } from "@/server/appContext";
import { loadAnalytics } from "@/server/analyticsLoader";
import { AnalyticsView } from "@/components/AnalyticsView";
import { BlockView } from "@/components/BoardBlock";
import { EmptyState, Notice } from "@/components/ui";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { getWarehouse } from "@/server/warehouse";
import { listBoards } from "@/server/analytics/boards";
import { loadBoardData } from "@/server/analytics/engine";
import { cachedWarehouseFor } from "@/server/warehouse/readCache";
import { resolveRange } from "@/server/metrics/dashboard";
import type { MetricDef } from "@/lib/metricCatalog";
import { boardAction } from "./actions";
import { getT } from "@/server/i18n";
import { PageHelp } from "@/components/ServiceInfo";
import { Hint } from "@/components/Hint";
import { blockHelp, metricHelp } from "@/lib/help";

const PRESETS = [7, 28, 90, 365];

type SP = { from?: string; to?: string; days?: string; board?: string; edit?: string; error?: string; notice?: string };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("analytics");
  if (!ctx.company) return <EmptyState title={t("No company selected")}>{t("Add a company to see analytics.")} <a className="text-brand-700" href="/app/companies">{t("Add a company")}</a>.</EmptyState>;
  const db = getPool();
  const cfg = loadConfig();
  const days = sp.days ? Math.min(400, Math.max(1, Number(sp.days) || 28)) : 28;
  const range = resolveRange({ from: sp.from, to: sp.to, days }, ctx.company.timezone);
  const { boards, access } = await listBoards(db, ctx.userId, ctx.company.id);
  const board = boards.find((b) => b.id === sp.board) ?? boards[0];
  const canEdit = access === "manage";
  const edit = canEdit && sp.edit === "1";
  // Reads remembered until the company's data changes; the two parts load side by side.
  const wh = await cachedWarehouseFor(db, ctx.company.id, (p) => getWarehouse(p, cfg));
  const needsOverview = board?.blocks.some((b) => b.type === "overview");
  const [data, overview] = await Promise.all([
    board ? loadBoardData(db, wh, ctx.userId, ctx.company.id, range, board.blocks) : null,
    needsOverview ? loadAnalytics(ctx.userId, ctx.company, { from: range.from, to: range.to }, wh) : null,
  ]);

  // Keeps period / board / edit mode in links and forms.
  const period: Record<string, string> = sp.from || sp.to ? { from: range.from, to: range.to } : { days: String(days) };
  const href = (extra: Record<string, string | undefined>) => {
    const q = new URLSearchParams({ ...period, ...(board ? { board: board.id } : {}), ...(edit ? { edit: "1" } : {}) });
    for (const [k, v] of Object.entries(extra)) v === undefined ? q.delete(k) : q.set(k, v);
    return `/app/analytics?${q.toString()}`;
  };
  const hidden = (extra: Record<string, string> = {}) => (
    <>
      <input type="hidden" name="company_id" value={ctx.company!.id} />
      {board && <input type="hidden" name="board" value={board.id} />}
      {Object.entries(period).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
    </>
  );
  const exportHref = `/api/export?company=${ctx.company.id}&from=${range.from}&to=${range.to}`;
  const catalog = data?.catalog ?? [];
  const bySource = new Map<string, MetricDef[]>();
  for (const m of catalog) bySource.set(m.source, [...(bySource.get(m.source) ?? []), m]);
  const btn = "inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 text-[15px] ring-1 ring-gray-300 hover:bg-gray-50";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Analytics")}</h1>
          <p className="text-sm text-gray-600">{range.from} → {range.to} ({ctx.company.timezone}), {t("compared with the previous period of the same length.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((d) => (
            <a key={d} href={`/app/analytics?days=${d}${board ? `&board=${board.id}` : ""}${edit ? "&edit=1" : ""}`} className={`rounded-lg px-3 py-1.5 text-sm ring-1 ring-gray-300 ${!sp.from && days === d ? "bg-brand-50 text-brand-700" : "bg-white"}`}>{t("Last {n} days", { n: d })}</a>
          ))}
          <form className="flex flex-wrap items-center gap-1 text-sm" action="/app/analytics">
            {board && <input type="hidden" name="board" value={board.id} />}
            <input aria-label={t("From")} type="date" name="from" defaultValue={range.from} className="rounded-lg border border-gray-300 px-3 py-2" />
            <input aria-label={t("To")} type="date" name="to" defaultValue={range.to} className="rounded-lg border border-gray-300 px-3 py-2" />
            <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 ring-1 ring-gray-300 text-[15px]">{t("Apply")}</button>
          </form>
          {data?.status === "ready" && <a href={exportHref} className="inline-flex items-center justify-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white min-h-11">{t("Export CSV")}</a>}
        </div>
      </div>
      <PageHelp id="analytics" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.notice && <Notice tone="green">{t(sp.notice)}</Notice>}

      {/* Boards */}
      <nav className="flex flex-wrap items-center gap-2 border-b border-gray-200 pb-2" data-testid="board-tabs">
        {boards.map((b) => (
          <a key={b.id} href={href({ board: b.id })} className={`rounded-lg px-3 py-1.5 text-sm ${b.id === board?.id ? "bg-brand-50 font-medium text-brand-700" : "text-gray-700 hover:bg-gray-100"}`}>{t(b.name)}</a>
        ))}
        {canEdit && (
          <a href={href({ edit: edit ? undefined : "1" })} className="inline-flex items-center justify-center min-h-11 ml-auto rounded-xl bg-white px-4 py-2 text-[15px] ring-1 ring-gray-300" data-testid="edit-toggle">
            {edit ? t("Done") : t("Edit boards")}
          </a>
        )}
      </nav>

      {edit && (
        <section className="space-y-3 rounded-xl border border-dashed border-brand-300 bg-brand-50/40 p-4 text-sm" data-testid="board-editor">
          <div className="flex flex-wrap items-end gap-2">
            {board && (
              <form action={boardAction} className="flex items-end gap-2">
                {hidden({ op: "rename" })}
                <label className="block">
                  <span className="text-xs text-gray-600">{t("Board name")}</span>
                  <input name="name" defaultValue={board.name} required maxLength={80} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" />
                </label>
                <button className={btn}>{t("Rename")}</button>
              </form>
            )}
            {board && (
              <>
                <form action={boardAction}>{hidden({ op: "move_board", dir: "-1" })}<button className={btn} title={t("Move left")}>←</button></form>
                <form action={boardAction}>{hidden({ op: "move_board", dir: "1" })}<button className={btn} title={t("Move right")}>→</button></form>
                <form action={boardAction}>{hidden({ op: "create", name: `${board.name} ${t("(copy)")}`, copy_of: board.id })}<button className={btn}>{t("Duplicate")}</button></form>
                <form action={boardAction}>{hidden({ op: "delete" })}<button className={`${btn} text-red-700`} data-testid="delete-board">{t("Delete board")}</button></form>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <form action={boardAction} className="flex items-end gap-2">
              {hidden({ op: "create" })}
              <label className="block">
                <span className="text-xs text-gray-600">{t("New board")}</span>
                <input name="name" required maxLength={80} placeholder={t("e.g. SEO, Ads, Weekly report")} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" />
              </label>
              <button className={btn}>{t("Create empty board")}</button>
            </form>
            <form action={boardAction}>{hidden({ op: "restore" })}<button className={btn}>{t("Restore standard boards")}</button></form>
          </div>
        </section>
      )}

      {!board && <EmptyState title={t("No boards")}>{canEdit ? t("Create a board or restore the standard ones (Edit boards).") : t("Ask an editor to create a board.")}</EmptyState>}
      {data && data.status !== "ready" && <Notice tone="blue">{t("This company's data space is {status}. Analytics will be available once it is ready.", { status: data.status === "no_dataset" ? t("not created yet") : t(data.status) })}</Notice>}

      {board && data?.status === "ready" && (
        <div className="grid gap-4 lg:grid-cols-2" data-testid="board">
          {data.blocks.map((r, i) => {
            if (!r.available && !edit) return null;
            return (
              <section key={r.block.id} className={`rounded-xl border border-gray-200 bg-white p-4 ${r.block.width === "full" ? "lg:col-span-2" : ""} ${r.available ? "" : "opacity-60"}`}>
                <div className="mb-2 flex items-start justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-medium text-gray-800">{t(r.block.title)} <Hint text={blockHelp(r.block, new Map(catalog.map((m) => [m.id, m])), t)} /></h2>
                  {edit && (
                    <div className="flex flex-wrap gap-1">
                      <form action={boardAction}>{hidden({ op: "move_block", block_id: r.block.id, dir: "-1" })}<button className={btn} disabled={i === 0} title={t("Move up")}>↑</button></form>
                      <form action={boardAction}>{hidden({ op: "move_block", block_id: r.block.id, dir: "1" })}<button className={btn} disabled={i === data.blocks.length - 1} title={t("Move down")}>↓</button></form>
                      <form action={boardAction}>{hidden({ op: "resize_block", block_id: r.block.id })}<button className={btn}>{r.block.width === "full" ? t("Half width") : t("Full width")}</button></form>
                      <form action={boardAction}>{hidden({ op: "remove_block", block_id: r.block.id })}<button className={`${btn} text-red-700`} data-testid="remove-block">{t("Remove")}</button></form>
                    </div>
                  )}
                </div>
                {r.block.type === "overview" ? (
                  overview?.data.current && overview.data.current.rowCount > 0 ? (
                    <AnalyticsView current={overview.data.current} previous={overview.data.previous} campaigns={overview.data.campaigns} />
                  ) : (
                    <p className="text-sm text-gray-500">{t("No data in this period.")}</p>
                  )
                ) : !r.available ? (
                  <p className="text-xs text-gray-500">{t("Needs: {what}. Shown here only while editing.", { what: [...new Set(r.series.flatMap((s) => s.missing))].join(", ") })}</p>
                ) : (
                  <BlockView r={r} />
                )}
                {edit && r.block.type === "metric" && <p className="mt-2 font-mono text-[11px] text-gray-400">{r.block.series.map((s) => s.expr).join(" · ")}</p>}
              </section>
            );
          })}
          {data.blocks.every((r) => !r.available) && !edit && (
            <div className="lg:col-span-2"><EmptyState title={t("Nothing to show yet")}>{t("The sources this board uses are not connected for this company.")}{canEdit ? ` ${t("Use Edit boards to change it.")}` : ""}</EmptyState></div>
          )}
        </div>
      )}

      {edit && board && data?.status === "ready" && (
        <section className="rounded-xl border border-gray-200 bg-white p-5 text-sm" data-testid="add-block">
          <h2 className="mb-3 text-base font-semibold">{t("Add a block")}</h2>
          <form action={boardAction} className="space-y-3">
            {hidden({ op: "add_block" })}
            <label className="block">
              <span className="text-xs text-gray-600">{t("Title")}</span>
              <input name="title" maxLength={80} placeholder={t("e.g. Revenue per visit")} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
            </label>
            <fieldset>
              <legend className="text-xs text-gray-600">{t("Numbers to show (tick one or several to compare)")}</legend>
              <div className="mt-1 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[...bySource].map(([source, ms]) => (
                  <div key={source}>
                    <p className="mb-1 text-xs font-semibold text-gray-700">{source}</p>
                    {ms.map((m) => (
                      <div key={m.id} className="flex items-start gap-1.5">
                      <label className="flex items-start gap-1.5 py-0.5">
                        <input type="checkbox" name="metric" value={m.id} className="mt-0.5" />
                        <span>{t(m.label)} <span className="font-mono text-[11px] text-gray-400">{m.id}</span></span>
                      </label>
                      <Hint text={metricHelp(m, t)} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
              <label className="block">
                <span className="text-xs text-gray-600">{t("…or your own formula (metric names from the list above, + − × ÷ and brackets)")}</span>
                <input name="formula" maxLength={300} placeholder="stripe.revenue / ga4.sessions" className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-xs" data-testid="formula-input" />
              </label>
              <label className="block">
                <span className="text-xs text-gray-600">{t("Name of the formula")}</span>
                <input name="formula_label" maxLength={60} placeholder={t("Revenue per visit")} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
              </label>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="text-xs text-gray-600">{t("Show as")}</span>
                <select name="chart" defaultValue="line" className="mt-1 block rounded-lg border border-gray-300 px-3 py-2">
                  <option value="number">{t("Number (total)")}</option>
                  <option value="line">{t("Line over time")}</option>
                  <option value="bar">{t("Columns / side by side")}</option>
                  <option value="columns">{t("Columns per day / week / month (several numbers)")}</option>
                  <option value="table">{t("Table")}</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-gray-600">{t("Per")}</span>
                <select name="grain" defaultValue="day" className="mt-1 block rounded-lg border border-gray-300 px-3 py-2">
                  <option value="day">{t("Day")}</option>
                  <option value="week">{t("Week")}</option>
                  <option value="month">{t("Month")}</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5 pb-1"><input type="checkbox" name="compare" defaultChecked /> {t("Compare with the previous period")}</label>
              <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700" data-testid="add-block-submit">{t("Add block")}</button>
            </div>
            <p className="text-xs text-gray-500">
              {t("Rates in formulas are computed from the period's totals (e.g. clicks ÷ impressions of the whole period), never by averaging daily rates. A formula with a source that has no data in the period shows “—”.")}
            </p>
          </form>
        </section>
      )}
    </div>
  );
}
