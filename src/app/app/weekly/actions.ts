"use server";

import { revalidatePath } from "next/cache";
import { getCompanyContext } from "@/server/appContext";
import { redact } from "@/server/crypto";
import { getPool } from "@/server/db";
import { getLocale } from "@/server/i18n";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { getWarehouse } from "@/server/warehouse";
import { parseDevice } from "@/server/weekly/push";
import { sendWeekNow } from "@/server/weekly/send";
import { saveDevice, setWeekly, weeklyState } from "@/server/weekly/subscriptions";
import { tk } from "@/lib/i18n";

export type Answer = { ok: true } | { ok: false; error: string };
const no = (error: string): Answer => ({ ok: false, error });
const PAGE = "/app/weekly";
const WRONG = tk("Something went wrong. Please try again.");

async function sendNow(userId: string, companyId: string): Promise<Answer> {
  const db = getPool();
  const ok = (await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, $2, 3600) as ok", [`weekly:${userId}`, 20])).rows[0]?.ok;
  if (!ok) return no(tk("Too many attempts. Please try again later."));
  const cfg = await loadConfigWithKeys();
  try {
    const r = await sendWeekNow(db, { cfg, getWarehouse: (p) => getWarehouse(p, cfg) }, userId, companyId);
    return r === "sent" ? { ok: true } : no(tk("The results did not go out. Try again in a minute."));
  } catch (err) {
    console.error(JSON.stringify({ level: "error", msg: "weekly.now_failed", error: redact(String((err as Error)?.message ?? err)) }));
    return no(WRONG);
  }
}

/** The person allowed notifications on this device: remember it and send the last week at once. */
export async function phoneOnAction(device: unknown): Promise<Answer> {
  const ctx = await getCompanyContext("dashboard");
  const d = parseDevice(device);
  if (!d) return no(tk("This browser cannot take notifications. Try Chrome, or Safari on iPhone."));
  const db = getPool();
  await saveDevice(db, ctx.userId, d);
  await setWeekly(db, ctx.userId, ctx.company.id, { push: true }, await getLocale());
  const r = await sendNow(ctx.userId, ctx.company.id);
  revalidatePath(PAGE);
  return r;
}

/** The browser changed this device's address by itself: keep the new one. Never turns anything on. */
export async function phoneMovedAction(device: unknown): Promise<void> {
  const ctx = await getCompanyContext("dashboard");
  const d = parseDevice(device);
  if (d && (await weeklyState(getPool(), ctx.userId, ctx.company.id)).byPush) await saveDevice(getPool(), ctx.userId, d);
}

export async function phoneOffAction(): Promise<Answer> {
  const ctx = await getCompanyContext("dashboard");
  await setWeekly(getPool(), ctx.userId, ctx.company.id, { push: false }, await getLocale());
  revalidatePath(PAGE);
  return { ok: true };
}

export async function emailAction(on: boolean): Promise<Answer> {
  const ctx = await getCompanyContext("dashboard");
  await setWeekly(getPool(), ctx.userId, ctx.company.id, { email: on === true }, await getLocale());
  revalidatePath(PAGE);
  return { ok: true };
}

export async function sendNowAction(): Promise<Answer> {
  const ctx = await getCompanyContext("dashboard");
  const r = await sendNow(ctx.userId, ctx.company.id);
  revalidatePath(PAGE);
  return r;
}
