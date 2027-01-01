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
import { arrangeBlocks, type Block, type BlockWidth, WIDTH_ORDER, type ChartKind, type Grain, MAX_OWN, MAX_SERIES, newBlockId, type OwnSeries, parseOwnPoints, validFormula, WIDGET_GALLERY } from "@/lib/boards";

// Dashboard changes: every change is a form post; access (owner / admin / editor with the
// Dashboard tab) and the company are re-checked on the server for each one.

const WIDTH_CYCLE: BlockWidth[] = WIDTH_ORDER;

function back(form: FormData, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams();
  const p = String(form.get("p") ?? "");
  if (/^(this_month|last_month|\d{1,3})$/.test(p)) q.set("p", p);
  q.set("edit", "1");
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  return `/app/results?${q.toString()}`;
}

/**
 * Saves the layout after the person drags blocks around or drags a block's edge: the full order of
 * block ids and each block's width. No page reload: the page already shows the new layout.
 */
export async function arrangeDashboardAction(companyId: string, layout: { id: string; width: string }[]): Promise<{ ok: boolean; error?: string }> {
  const { user } = await getUser();
  if (!user) return { ok: false, error: "Sign in again." };
  if (!Array.isArray(layout) || layout.length > 200) return { ok: false, error: "Unknown change." };
  const clean = layout.map((l) => ({ id: String(l?.id ?? "").slice(0, 32), width: String(l?.width ?? "") }));
  try {
    await updateDashboard(getPool(), user.id, String(companyId), (bs) => arrangeBlocks(bs, clean));
  } catch (err) {
    if (err instanceof BoardError) return { ok: false, error: err.message };
    if (err instanceof AccessDeniedError) return { ok: false, error: "Only the owner, admins and editors can change the dashboard." };
    throw err;
  }
  revalidatePath("/app/results");
  return { ok: true };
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
        const nid = newBlockId();
        await updateDashboard(db, user!.id, companyId, (bs) => [...bs, { ...w.block, series: w.block.series.map((s) => ({ ...s })), ...(w.block.own ? { own: [] } : {}), id: nid }]);
        // The universal block opens its settings at once.
        if (w.block.own) target = back(form, { open: nid }) + `#w-${nid}`;
        break;
      }
      case "save_block": {
        const next = universalBlock(String(form.get("block") ?? ""));
        await updateDashboard(db, user!.id, companyId, (bs) => {
          if (!bs.some((b) => b.id === id && b.type === "metric")) throw new BoardError("This widget is gone. Reload the page.");
          return bs.map((b) => (b.id === id ? { ...next, id: b.id } : b));
        });
        target = back(form) + `#w-${id}`;
        break;
      }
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
  revalidatePath("/app/results");
  redirect(target);
}

/** The universal block's settings as sent by its editor (JSON); everything is re-checked here and in sanitizeBlocks. */
function universalBlock(json: string): Omit<Block, "id"> {
  let raw: {
    title?: unknown;
    series?: { expr?: unknown; label?: unknown }[];
    own?: { key?: unknown; name?: unknown; unit?: unknown; agg?: unknown; currency?: unknown; text?: unknown }[];
    chart?: unknown;
    grain?: unknown;
    compare?: unknown;
    width?: unknown;
  };
  try {
    raw = JSON.parse(json);
  } catch {
    throw new BoardError("The widget settings could not be read. Reload the page and try again.");
  }
  if (json.length > 400_000) throw new BoardError("Too much data in one widget. Keep up to 1,000 numbers per data set.");
  const own: OwnSeries[] = [];
  for (const o of (Array.isArray(raw.own) ? raw.own : []).slice(0, MAX_OWN + 1)) {
    const name = String(o?.name ?? "").trim().slice(0, 60);
    const text = String(o?.text ?? "");
    if (!name && !text.trim()) continue;
    if (own.length >= MAX_OWN) throw new BoardError(`A widget can hold at most ${MAX_OWN} sets of your own data.`);
    const parsed = parseOwnPoints(text);
    if (text.trim() && parsed.points.length === 0) throw new BoardError(`"${name || "My data"}": no numbers found. Put a date and a number on each line, e.g. 2026-12-01 15.`);
    own.push({ key: String(o?.key ?? ""), name: name || "My data", unit: String(o?.unit ?? "number") as OwnSeries["unit"], agg: String(o?.agg ?? "sum") as OwnSeries["agg"], currency: String(o?.currency ?? "USD").toUpperCase(), points: parsed.points });
  }
  const series: { expr: string; label?: string }[] = [];
  for (const s of (Array.isArray(raw.series) ? raw.series : []).slice(0, MAX_SERIES + 1)) {
    const expr = String(s?.expr ?? "").trim();
    if (!expr) continue;
    if (series.length >= MAX_SERIES) throw new BoardError(`A widget can show at most ${MAX_SERIES} numbers.`);
    if (!validFormula(expr)) throw new BoardError("The formula is not valid. Use metric names from the list, numbers, + − × ÷ and brackets.");
    const label = String(s?.label ?? "").trim().slice(0, 60);
    series.push(label ? { expr, label } : { expr });
  }
  const chart = (["number", "line", "bar", "columns", "share", "table", "journey", "channels"] as ChartKind[]).find((c) => c === raw.chart) ?? "line";
  const grain = (["day", "week", "month"] as Grain[]).find((g) => g === raw.grain) ?? "week";
  const width = WIDTH_CYCLE.find((w) => w === raw.width) ?? "half";
  return { type: "metric", title: String(raw.title ?? "").trim().slice(0, 80) || "My block", series, chart, grain, compare: Boolean(raw.compare), width, own };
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
  revalidatePath("/app/results");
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
  const to = (q: Record<string, string>) => `/app/results?${new URLSearchParams({ ...(/^(this_month|last_month|\d{1,3})$/.test(p) ? { p } : {}), ...q }).toString()}#map`;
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
  revalidatePath("/app/results");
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
  const to = (q: Record<string, string>) => `/app/results?${new URLSearchParams({ ...(/^(this_month|last_month|\d{1,3})$/.test(p) ? { p } : {}), ...q }).toString()}#journey`;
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
  revalidatePath("/app/results");
  redirect(target);
}
