"use server";

import { revalidatePath } from "next/cache";
import { getManageContext } from "@/server/appContext";
import { loadConfig } from "@/server/config";
import { redact } from "@/server/crypto";
import { getPool } from "@/server/db";
import { getLocale } from "@/server/i18n";
import { listingAiProviders } from "@/server/listingAi";
import { listStudioAccounts } from "@/server/studio/accounts";
import { orderKit, prepareKit, type OrderResult } from "@/server/studio/audienceKit";
import { kickStudio } from "@/server/studio/data";
import { loadTelegram, saveAd } from "@/server/telegram";
import { localDate } from "@/lib/dates";
import { readKitForm, telegramText, type Kit, type KitForm } from "@/lib/studio/audience";
import { readOrder, type KitOrder } from "@/lib/studio/audienceOrder";

// "Who do you want to reach?". Only people who manage the company; every value from the browser is
// read again here. Ads are made switched off: nothing is spent from this page's "Create".

type Failed = { ok: false; error: string };
const no = (error: string): Failed => ({ ok: false, error });
const AGAIN = "Something went wrong. Please try again.";

async function tooMany(what: string, userId: string, max: number): Promise<boolean> {
  const r = await getPool().query<{ ok: boolean }>("select private.rate_limit_hit($1, $2, 3600) as ok", [`audience-${what}:${userId}`, max]);
  return !r.rows[0]?.ok;
}

function failed(err: unknown): Failed {
  console.error(JSON.stringify({ level: "error", msg: "audience.failed", error: redact(String((err as Error)?.message ?? err)) }));
  return no(AGAIN);
}

export async function prepareKitAction(raw: KitForm): Promise<{ ok: true; form: KitForm; kit: Kit } | Failed> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const key = loadConfig().tokenEncryptionKey;
  if (!key) return no("Ad Studio is not set up on this server");
  const provider = (await listingAiProviders(db, ctx.userId))[0]?.id ?? null;
  const form = readKitForm(raw, provider !== null);
  if (!form.ok) return form;
  if (await tooMany("draft", ctx.userId, 20)) return no("Too many attempts. Please try again later.");
  const meta = (await listStudioAccounts(db, ctx.company.id)).find((a) => a.platform === "meta_ads" && a.status === "connected");
  try {
    return await prepareKit(db, key, { userId: ctx.userId, company: ctx.company }, { form: form.value, locale: await getLocale(), provider, metaAccount: meta?.id ?? null });
  } catch (err) {
    return failed(err);
  }
}

export async function createKitAction(raw: KitOrder): Promise<{ ok: true; results: OrderResult[] } | Failed> {
  const ctx = await getManageContext("studio");
  const order = readOrder(raw);
  if (order.channels.length === 0) return no("Tick at least one channel.");
  try {
    const results = await orderKit(getPool(), { userId: ctx.userId, company: ctx.company }, localDate(new Date(), ctx.company.timezone), order);
    if (results.some((r) => r.ok)) {
      kickStudio();
      revalidatePath("/app/audience");
    }
    return { ok: true, results };
  } catch (err) {
    return failed(err);
  }
}

/** The text into the Telegram section, in place of the one saved there; its picture stays. */
export async function toTelegramAction(x: { text: string; phone: string; link: string }): Promise<{ ok: true } | Failed> {
  const ctx = await getManageContext("studio");
  const text = telegramText(String(x?.text ?? "").slice(0, 3500), String(x?.phone ?? "").slice(0, 30));
  if (!text) return no("Write the ad first.");
  const db = getPool();
  try {
    const { settings } = await loadTelegram(db, ctx.company.id);
    await saveAd(db, { userId: ctx.userId, company: ctx.company }, { text, link: String(x?.link ?? "").trim().slice(0, 400), mediaId: settings.adMediaId });
    return { ok: true };
  } catch (err) {
    return failed(err);
  }
}
