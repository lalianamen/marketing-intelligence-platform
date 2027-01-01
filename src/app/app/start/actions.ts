"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COMPANY_COOKIE, getAppContext, getManageContext } from "@/server/appContext";
import { loadConfig } from "@/server/config";
import { redact } from "@/server/crypto";
import { getPool } from "@/server/db";
import { getLocale } from "@/server/i18n";
import { kickJobs } from "@/server/jobs/kick";
import { askAi, listingAiProviders } from "@/server/listingAi";
import { readBusiness } from "@/server/start/readBusiness";
import { finishStart, loadStart, makeFirstAd, saveStart, whereOfFacts } from "@/server/start/start";
import { readWhere } from "@/server/studio/createSearchAd";
import { kickStudio } from "@/server/studio/data";
import { getUser } from "@/server/supabase/server";
import { readFacts, timezoneOf, type Found, type StartFacts } from "@/lib/start/facts";
import { kindOf } from "@/lib/start/kinds";
import type { Problem } from "@/lib/studio/searchAds";

// The launch of a new business. Every value from the browser is read again here; the ad is made
// switched off, and only the owner's own press of "Switch on" starts spending.

type Failed = { ok: false; error: string };
const no = (error: string): Failed => ({ ok: false, error });
const AGAIN = "Something went wrong. Please try again.";
const NO_KEY = "Ad Studio is not set up on this server";

async function tooMany(what: string, userId: string, max: number): Promise<boolean> {
  const r = await getPool().query<{ ok: boolean }>("select private.rate_limit_hit($1, $2, 3600) as ok", [`start-${what}:${userId}`, max]);
  return !r.rows[0]?.ok;
}
function failed(err: unknown): Failed {
  console.error(JSON.stringify({ level: "error", msg: "start.failed", error: redact(String((err as Error)?.message ?? err)) }));
  return no(AGAIN);
}

export async function readBusinessAction(address: string): Promise<{ ok: true; value: Found } | Failed> {
  const ctx = await getAppContext();
  if (await tooMany("read", ctx.userId, 20)) return no("Too many attempts. Please try again later.");
  const db = getPool();
  const key = loadConfig().tokenEncryptionKey;
  const provider = (await listingAiProviders(db, ctx.userId))[0]?.id;
  try {
    return await readBusiness(String(address ?? "").slice(0, 300), key && provider ? { ask: (q) => askAi(db, key, ctx.userId, provider, q) } : {});
  } catch (err) {
    return failed(err);
  }
}

/** existing: the launch of the open company is corrected; otherwise a new company is added. */
export async function saveStartAction(raw: StartFacts, existing: boolean): Promise<{ ok: true } | Failed> {
  const ctx = existing ? await getManageContext("studio") : await getAppContext();
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) return no(NO_KEY);
  const provider = (await listingAiProviders(db, ctx.userId))[0]?.id ?? null;
  const read = readFacts(raw, provider !== null);
  if (!read.ok) return read;
  const f = read.value;
  const where = readWhere(whereOfFacts(f));
  if (!where.ok) return no(where.error);
  if (await tooMany("save", ctx.userId, 20)) return no("Too many attempts. Please try again later.");
  let company: { id: string; workspace_id: string; timezone: string; name: string };
  if (existing) {
    const saved = await loadStart(db, ctx.company!.id);
    if (!saved) return no("Not found, or you do not have access.");
    if (saved.campaign_id) return no("The ad is already made. Change it with the button next to it.");
    company = ctx.company!;
  } else {
    if (!["owner", "admin", "member"].includes(ctx.workspace.role)) return no("Your role cannot add companies.");
    const timezone = timezoneOf(f.places);
    const kind = kindOf(f.kind);
    const { supabase } = await getUser();
    const r = await supabase.rpc("create_company", {
      p_workspace_id: ctx.workspace.id, p_name: f.name, p_website: f.website || null, p_industry: kind.industry || null, p_country: "US", p_timezone: timezone, p_business_type: kind.type,
    });
    if (r.error) return no(/rate limit/i.test(r.error.message) ? "You are doing that too often. Please wait a little and try again." : /company limit/i.test(r.error.message) ? "This workspace has reached its company limit." : AGAIN);
    company = { id: r.data as string, workspace_id: ctx.workspace.id, timezone, name: f.name };
    (await cookies()).set(COMPANY_COOKIE, company.id, { httpOnly: true, sameSite: "lax", path: "/" });
    kickJobs();
  }
  try {
    const made = await saveStart(db, cfg.tokenEncryptionKey, { userId: ctx.userId, company }, f, { locale: await getLocale(), provider, appUrl: cfg.appUrl });
    // The company is there either way: the page says what is missing and lets the owner correct it.
    if (!made.ok && existing) return made;
  } catch (err) {
    if (existing) return failed(err);
    failed(err);
  }
  revalidatePath("/app/start");
  return { ok: true };
}

export async function makeFirstAdAction(x: { account: string; budget: string }): Promise<{ ok: true } | { ok: false; problem: Problem }> {
  const ctx = await getManageContext("studio");
  try {
    const r = await makeFirstAd(getPool(), { userId: ctx.userId, company: ctx.company }, { account: String(x?.account ?? ""), budget: String(x?.budget ?? ""), appUrl: loadConfig().appUrl });
    if (!r.ok) return r;
    kickStudio();
    revalidatePath("/app/start");
    return { ok: true };
  } catch (err) {
    return { ok: false, problem: { text: failed(err).error } };
  }
}

/** "I do not need ads": no more reminders about the launch. */
export async function leaveStartAction(): Promise<void> {
  const ctx = await getManageContext("studio");
  await finishStart(getPool(), ctx.company.id);
  redirect("/app");
}
