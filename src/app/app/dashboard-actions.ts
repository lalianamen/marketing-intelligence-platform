"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { AccessDeniedError, requireCompanyAccess } from "@/server/auth/authz";
import { kickJobs } from "@/server/jobs/kick";
import { addDays, localDate } from "@/lib/dates";
import { BoardError, moveInList } from "@/server/analytics/boards";
import { resetDashboard, saveResults, updateDashboard } from "@/server/dashboard/dashboard";
import { type Block, type BlockWidth, type ChartKind, type Grain, MAX_SERIES, newBlockId, validFormula, WIDGET_GALLERY } from "@/lib/boards";

// Dashboard changes: every change is a form post; access (owner / admin / editor with the
// Dashboard tab) and the company are re-checked on the server for each one.

const WIDTH_CYCLE: BlockWidth[] = ["quarter", "third", "half", "full"];

function back(form: FormData, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams();
  const p = String(form.get("p") ?? "");
  if (/^(this_month|last_month|\d{1,3})$/.test(p)) q.set("p", p);
  q.set("edit", "1");
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  return `/app?${q.toString()}`;
}

export async function dashboardAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const db = getPool();
  const companyId = String(form.get("company_id") ?? "");
  const id = String(form.get("block_id") ?? "");
  const op = String(form.get("op") ?? "");
  let target = back(form);
  try {
    switch (op) {
      case "add_widget": {
        const w = WIDGET_GALLERY.find((x) => x.key === form.get("widget"));
        if (!w) throw new BoardError("Unknown widget.");
        await updateDashboard(db, user!.id, companyId, (bs) => [...bs, { ...w.block, series: w.block.series.map((s) => ({ ...s })), id: newBlockId() }]);
        break;
      }
      case "add_custom":
        await updateDashboard(db, user!.id, companyId, (bs) => [...bs, customBlock(form)]);
        break;
      case "add_goal": {
        const metric = String(form.get("metric") ?? "");
        if (!validFormula(metric)) throw new BoardError("Choose a number for the goal.");
        const goal = Number(String(form.get("target") ?? "").replace(/[\s,$]/g, ""));
        if (!(goal > 0)) throw new BoardError("Enter the goal: a number above zero.");
        const title = String(form.get("title") ?? "").trim().slice(0, 80) || "Goal";
        await updateDashboard(db, user!.id, companyId, (bs) => [...bs, { id: newBlockId(), type: "goal", title, series: [{ expr: metric }], chart: "number", grain: "day", compare: false, width: "third", target: goal }]);
        break;
      }
      case "move":
        await updateDashboard(db, user!.id, companyId, (bs) => moveInList(bs, bs.findIndex((b) => b.id === id), form.get("dir") === "-1" ? -1 : 1));
        break;
      case "resize":
        await updateDashboard(db, user!.id, companyId, (bs) => bs.map((b) => (b.id === id ? { ...b, width: WIDTH_CYCLE[(WIDTH_CYCLE.indexOf(b.width) + 1) % WIDTH_CYCLE.length]! } : b)));
        break;
      case "remove":
        await updateDashboard(db, user!.id, companyId, (bs) => bs.filter((b) => b.id !== id));
        break;
      case "edit": {
        const title = String(form.get("title") ?? "").trim().slice(0, 80);
        const text = form.has("text") ? String(form.get("text") ?? "").slice(0, 2000) : undefined;
        const goalRaw = form.has("target") ? Number(String(form.get("target") ?? "").replace(/[\s,$]/g, "")) : undefined;
        if (goalRaw !== undefined && !(goalRaw > 0)) throw new BoardError("Enter the goal: a number above zero.");
        await updateDashboard(db, user!.id, companyId, (bs) =>
          bs.map((b) => (b.id === id ? { ...b, ...(title ? { title } : {}), ...(text !== undefined ? { text } : {}), ...(goalRaw !== undefined ? { target: goalRaw } : {}) } : b)),
        );
        break;
      }
      case "reset":
        await resetDashboard(db, user!.id, companyId);
        target = back(form, { notice: "The dashboard is back to the standard widgets." });
        break;
      default:
        throw new BoardError("Unknown change.");
    }
  } catch (err) {
    if (err instanceof BoardError) target = back(form, { error: err.message });
    else if (err instanceof AccessDeniedError) target = back(form, { error: "Only the owner, admins and editors can change the dashboard." });
    else throw err;
  }
  revalidatePath("/app");
  redirect(target);
}

/** A chart or number from picked metrics and/or a typed formula. */
function customBlock(form: FormData): Block {
  const picked = form.getAll("metric").map(String).filter(Boolean);
  const formula = String(form.get("formula") ?? "").trim();
  const formulaLabel = String(form.get("formula_label") ?? "").trim().slice(0, 60);
  const series: { expr: string; label?: string }[] = [...new Set(picked)].map((expr) => ({ expr }));
  if (formula) {
    if (!validFormula(formula)) throw new BoardError("The formula is not valid. Use metric names from the list, numbers, + − × ÷ and brackets.");
    series.push(formulaLabel ? { expr: formula, label: formulaLabel } : { expr: formula });
  }
  if (series.length === 0) throw new BoardError("Choose at least one metric or write a formula.");
  if (series.length > MAX_SERIES) throw new BoardError(`A widget can show at most ${MAX_SERIES} numbers.`);
  const chart = (["number", "line", "bar", "columns", "table"] as ChartKind[]).find((c) => c === form.get("chart")) ?? "line";
  const grain = (["day", "week", "month"] as Grain[]).find((g) => g === form.get("grain")) ?? "day";
  const title = String(form.get("title") ?? "").trim().slice(0, 80) || (series.length === 1 ? (formulaLabel || series[0]!.expr) : "Comparison");
  return { id: newBlockId(), type: "metric", title, series, chart, grain, compare: chart === "number", width: chart === "number" ? "quarter" : "half" };
}

export async function saveResultsAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const companyId = String(form.get("company_id") ?? "");
  let target = back(form, { notice: "Results saved." });
  try {
    await saveResults(getPool(), user!.id, companyId, {
      month: String(form.get("month") ?? ""),
      leads: String(form.get("leads") ?? ""),
      sales: String(form.get("sales") ?? ""),
      revenue: String(form.get("revenue") ?? ""),
      currency: String(form.get("currency") ?? "USD"),
    });
  } catch (err) {
    if (err instanceof BoardError) target = back(form, { error: err.message });
    else if (err instanceof AccessDeniedError) target = back(form, { error: "Only the owner, admins and editors can enter results." });
    else throw err;
  }
  revalidatePath("/app");
  redirect(target + "#results");
}

/**
 * Reach map: switch on the map's own GA4 set (day × campaign × country / state / city) and load the
 * last 90 days for it. Only people who manage the company; the connector must be its GA4.
 */
export async function enableMapDataAction(form: FormData): Promise<void> {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  const db = getPool();
  const companyId = String(form.get("company_id") ?? "");
  const connectionId = String(form.get("connection_id") ?? "");
  const p = String(form.get("p") ?? "");
  const to = (q: Record<string, string>) => `/app?${new URLSearchParams({ ...(/^(this_month|last_month|\d{1,3})$/.test(p) ? { p } : {}), ...q }).toString()}#map`;
  let target = to({ notice: "Map data switched on. The last 90 days are loading; the map fills in within a few minutes." });
  try {
    await requireCompanyAccess(db, user!.id, companyId, "manage");
    const c = (
      await db.query<{ tz: string }>(
        `update public.company_connections cc set settings = coalesce(cc.settings, '{}'::jsonb) || '{"ga4_map": true}'::jsonb, updated_at = now()
           from public.companies co
          where cc.id = $1 and cc.company_id = $2 and cc.provider_id = 'ga4' and co.id = cc.company_id
          returning co.timezone as tz`,
        [connectionId, companyId],
      )
    ).rows[0];
    if (!c) throw new AccessDeniedError();
    const yesterday = addDays(localDate(new Date(), c.tz), -1);
    const r = await supabase.rpc("request_history", { p_connection_id: connectionId, p_from: addDays(yesterday, -89), p_to: yesterday });
    if (r.error && !/already in progress/.test(r.error.message)) target = to({ error: "Map data is on, but loading past days did not start. Use Load history on the GA4 connector." });
    else kickJobs();
  } catch (err) {
    if (err instanceof AccessDeniedError) target = to({ error: "Only the owner, admins and editors can switch on map data." });
    else throw err;
  }
  revalidatePath("/app");
  redirect(target);
}

/**
 * Buyer journey widget: switch on GA4's journey set (first source × source of the visit × day)
 * and load the last 90 days for it. Only people who manage the company; the connector must be its GA4.
 */
export async function enableJourneyDataAction(form: FormData): Promise<void> {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  const db = getPool();
  const companyId = String(form.get("company_id") ?? "");
  const connectionId = String(form.get("connection_id") ?? "");
  const p = String(form.get("p") ?? "");
  const to = (q: Record<string, string>) => `/app?${new URLSearchParams({ ...(/^(this_month|last_month|\d{1,3})$/.test(p) ? { p } : {}), ...q }).toString()}#journey`;
  let target = to({ notice: "Buyer journey data switched on. The last 90 days are loading; the block fills in within a few minutes." });
  try {
    await requireCompanyAccess(db, user!.id, companyId, "manage");
    const c = (
      await db.query<{ tz: string }>(
        `update public.company_connections cc set settings = coalesce(cc.settings, '{}'::jsonb) || '{"ga4_journey": true}'::jsonb, updated_at = now()
           from public.companies co
          where cc.id = $1 and cc.company_id = $2 and cc.provider_id = 'ga4' and co.id = cc.company_id
          returning co.timezone as tz`,
        [connectionId, companyId],
      )
    ).rows[0];
    if (!c) throw new AccessDeniedError();
    const yesterday = addDays(localDate(new Date(), c.tz), -1);
    const r = await supabase.rpc("request_history", { p_connection_id: connectionId, p_from: addDays(yesterday, -89), p_to: yesterday });
    if (r.error && !/already in progress/.test(r.error.message)) target = to({ error: "Buyer journey data is on, but loading past days did not start. Use Load history on the GA4 connector." });
    else kickJobs();
  } catch (err) {
    if (err instanceof AccessDeniedError) target = to({ error: "Only the owner, admins and editors can switch on buyer journey data." });
    else throw err;
  }
  revalidatePath("/app");
  redirect(target);
}
