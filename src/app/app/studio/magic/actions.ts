"use server";

import { getManageContext } from "@/server/appContext";
import { loadConfig } from "@/server/config";
import { redact } from "@/server/crypto";
import { getPool } from "@/server/db";
import { getLocale } from "@/server/i18n";
import { kickStudio } from "@/server/studio/data";
import { prepareMagic, publishMagic, type Published } from "@/server/studio/magic";
import { isAim, isLook, MAGIC, readMagicOrder, type MagicOrder, type MagicPlan } from "@/lib/studio/magic";

// "Make an ad with AI" for one library file. Preparing asks the person's own AI and saves nothing.
// Publishing is pressed by the person after the amount was shown; every value is read again here.

type Failed = { ok: false; error: string };
const AGAIN = "Something went wrong. Please try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failed(err: unknown): Failed {
  console.error(JSON.stringify({ level: "error", msg: "studio.magic_failed", error: redact(String((err as Error)?.message ?? err)) }));
  return { ok: false, error: AGAIN };
}

/** look: a small JPEG of the file made in the browser (of a video: three moments), or null. */
export async function prepareMagicAction(x: { media: string; aim: string; wish: string; look: string | null }): Promise<{ ok: true; plan: MagicPlan } | Failed> {
  const ctx = await getManageContext("studio");
  const key = loadConfig().tokenEncryptionKey;
  if (!key) return { ok: false, error: "Ad Studio is not set up on this server" };
  if (!isAim(x?.aim)) return { ok: false, error: "Choose what you want from the ad." };
  if (!UUID.test(String(x.media))) return { ok: false, error: "Choose a file in the library." };
  const db = getPool();
  try {
    const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 30, 3600) as ok", [`studio-magic:${ctx.userId}`]);
    if (!rl.rows[0]?.ok) return { ok: false, error: "Too many attempts. Please try again later." };
    return await prepareMagic(db, key, { userId: ctx.userId, company: ctx.company }, {
      media: x.media, aim: x.aim, wish: String(x.wish ?? "").replace(/\s+/g, " ").trim().slice(0, MAGIC.wish),
      jpeg: isLook(x.look) ? x.look.slice(x.look.indexOf(",") + 1) : null, reader: (await getLocale()) === "ru" ? "Russian" : "English",
    });
  } catch (err) {
    return failed(err);
  }
}

export async function publishMagicAction(raw: MagicOrder): Promise<Published> {
  const ctx = await getManageContext("studio");
  const order = readMagicOrder(raw);
  if (!order.ok) return order;
  if (!UUID.test(order.value.media)) return { ok: false, error: "Choose a file in the library." };
  try {
    const r = await publishMagic(getPool(), { userId: ctx.userId, company: ctx.company }, order.value);
    if (r.ok) kickStudio();
    return r;
  } catch (err) {
    return failed(err);
  }
}
