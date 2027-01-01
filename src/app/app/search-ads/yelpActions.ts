"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { loadConfig } from "@/server/config";
import { redact } from "@/server/crypto";
import { getPool } from "@/server/db";
import { StudioError } from "@/server/studio/http";
import { checkYelpLogin, deletePlan, launchPlan, markEnded, markStarted, removeLogin, saveLogin, savePlan, stopPlan } from "@/server/studio/yelpAds";
import { yelpIdFromInput } from "@/server/connectors/yelp";
import { localDate } from "@/lib/dates";
import { tk } from "@/lib/i18n";
import { readPlanForm } from "@/lib/studio/yelpAds";

// Yelp tab of "Search ads". Only people who manage the company; every value is read again here.
// Nothing here spends money except "Start on Yelp", which the page asks a yes for first.

const PATH = "/app/search-ads?on=yelp";
function back(q: Record<string, string>): never {
  redirect(`${PATH}&${new URLSearchParams(q)}`);
}

async function tooMany(userId: string): Promise<boolean> {
  const r = await getPool().query<{ ok: boolean }>("select private.rate_limit_hit($1, $2, 3600) as ok", [`yelp-ads:${userId}`, 40]);
  return !r.rows[0]?.ok;
}

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

export async function saveYelpPlanAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  if (await tooMany(ctx.userId)) back({ error: tk("Too many attempts. Please try again later.") });
  const today = localDate(new Date(), ctx.company.timezone);
  const read = readPlanForm({ budget: text(form, "budget"), goal: text(form, "goal"), radius: text(form, "radius"), places: text(form, "places"), hours: text(form, "hours"), text: text(form, "text"), ends: text(form, "ends") }, today);
  if (!read.ok) back({ error: read.error });
  const page = text(form, "business").trim();
  const business = page ? yelpIdFromInput(page) : null;
  if (page && !business) back({ error: tk("Paste the link to your business page on Yelp (it looks like yelp.com/biz/your-business-city).") });
  const db = getPool();
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [ctx.company.id])).rows[0]!.workspace_id;
  const id = await savePlan(db, { companyId: ctx.company.id, workspaceId: ws, userId: ctx.userId }, read.value, business);
  revalidatePath("/app/search-ads");
  back({ saved: id });
}

export async function markYelpStartedAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const ok = await markStarted(getPool(), ctx.company.id, text(form, "plan"), localDate(new Date(), ctx.company.timezone));
  revalidatePath("/app/search-ads");
  back(ok ? { done: "started" } : { error: tk("This ad is already started or ended.") });
}

export async function markYelpEndedAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  await markEnded(getPool(), ctx.company.id, text(form, "plan"));
  revalidatePath("/app/search-ads");
  back({ done: "ended" });
}

export async function deleteYelpPlanAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  await deletePlan(getPool(), ctx.company.id, text(form, "plan"));
  revalidatePath("/app/search-ads");
  back({ done: "deleted" });
}

export async function launchYelpPlanAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const key = loadConfig().tokenEncryptionKey;
  if (!key) back({ error: tk("Connections are not configured on this server yet.") });
  if (await tooMany(ctx.userId)) back({ error: tk("Too many attempts. Please try again later.") });
  const r = await launchPlan(getPool(), key, fetch, ctx.company.id, text(form, "plan"), localDate(new Date(), ctx.company.timezone));
  revalidatePath("/app/search-ads");
  back(r.ok ? { done: "launched" } : { error: r.error });
}

export async function stopYelpPlanAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const key = loadConfig().tokenEncryptionKey;
  if (!key) back({ error: tk("Connections are not configured on this server yet.") });
  const r = await stopPlan(getPool(), key, fetch, ctx.company.id, text(form, "plan"));
  revalidatePath("/app/search-ads");
  back(r.ok ? { done: "stopped" } : { error: r.error });
}

export async function saveYelpLoginAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const key = loadConfig().tokenEncryptionKey;
  if (!key) back({ error: tk("Connections are not configured on this server yet.") });
  if (await tooMany(ctx.userId)) back({ error: tk("Too many attempts. Please try again later.") });
  const username = text(form, "username").trim();
  const password = text(form, "password");
  if (!username || username.length > 200 || !password || password.length > 500) back({ error: tk("Paste the login and the password that Yelp sent for the Ads API.") });
  try {
    await checkYelpLogin(fetch, { username, password });
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "yelp_ads.login_check_failed", error: redact(String((err as Error).message)) }));
    back({ error: err instanceof StudioError ? err.message : tk("Yelp did not answer. Try again in a few minutes.") });
  }
  const db = getPool();
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [ctx.company.id])).rows[0]!.workspace_id;
  await saveLogin(db, key, { companyId: ctx.company.id, workspaceId: ws, userId: ctx.userId }, { username, password });
  revalidatePath("/app/search-ads");
  back({ done: "login" });
}

export async function removeYelpLoginAction(): Promise<void> {
  const ctx = await getManageContext("studio");
  await removeLogin(getPool(), ctx.company.id);
  revalidatePath("/app/search-ads");
  back({ done: "logout" });
}
