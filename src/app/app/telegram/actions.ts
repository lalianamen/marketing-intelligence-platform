"use server";

import { revalidatePath } from "next/cache";
import { getCompanyContext, getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { redact } from "@/server/crypto";
import { DfsError } from "@/server/rank/dataforseo";
import { hasAppDatabase } from "@/server/studio/fileResults";
import { StudioError } from "@/server/studio/http";
import { loadStudioMedia, readStudioFile } from "@/server/studio/runner";
import { connectBot, disconnectBot, loadPlaceResults, loadTelegram, lookUpNames, postToChannel, readBotToken, saveAd, savePlace, searchPlaces, type PlaceResult } from "@/server/telegram";
import { siteHost, type SalesSource } from "@/lib/studio/fileResults";
import { adFor, type FoundPlace, isSearchLanguage, placeName, type PlaceTerms, TEXT_MAX, typedPlaces } from "@/lib/telegram";

// Telegram section. Only people who manage the company change anything; every value from the browser
// is read again here. Nothing is ever sent to someone else's group or channel from the server.

export type Answer<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = "/app/telegram";
const no = (error: string): { ok: false; error: string } => ({ ok: false, error });

async function manage() {
  const ctx = await getManageContext("studio");
  return { db: getPool(), who: { userId: ctx.userId, company: ctx.company }, encKey: loadConfig().tokenEncryptionKey };
}

function said(err: unknown): { ok: false; error: string } {
  if (err instanceof StudioError || err instanceof DfsError) return no(redact(err.message));
  console.error(JSON.stringify({ level: "error", msg: "telegram.failed", error: redact(String((err as Error)?.message ?? err)) }));
  return no("Something went wrong. Please try again.");
}

async function tooMany(what: string, userId: string, max: number): Promise<boolean> {
  const r = await getPool().query<{ ok: boolean }>("select private.rate_limit_hit($1, $2, 3600) as ok", [`telegram-${what}:${userId}`, max]);
  return !r.rows[0]?.ok;
}
const WAIT = "Too many attempts. Please try again later.";

export async function connectBotAction(token: string, channel: string): Promise<Answer> {
  const { db, who, encKey } = await manage();
  if (!encKey) return no("Ad Studio is not set up on this server");
  const name = placeName(String(channel ?? ""));
  if (!name) return no("Write your channel's link, for example t.me/mychannel. A private channel needs a public link first.");
  if (await tooMany("bot", who.userId, 30)) return no(WAIT);
  try {
    await connectBot(db, encKey, who, String(token ?? "").trim(), name);
  } catch (err) {
    return said(err);
  }
  revalidatePath(PAGE);
  return { ok: true };
}

export async function disconnectBotAction(): Promise<void> {
  const { db, who } = await manage();
  await disconnectBot(db, who.company.id);
  revalidatePath(PAGE);
}

export async function searchPlacesAction(x: { topic: string; city: string; language: string; what: string }): Promise<Answer<{ places: FoundPlace[]; cost: number; unread: boolean }>> {
  const { db, who, encKey } = await manage();
  if (!encKey) return no("Ad Studio is not set up on this server");
  const clean = (v: unknown) => String(v ?? "").replace(/["\s]+/g, " ").trim().slice(0, 80);
  const topic = clean(x.topic);
  if (topic.length < 2) return no("Write a topic, for example: construction.");
  if (await tooMany("search", who.userId, 40)) return no(WAIT);
  try {
    return { ok: true, ...(await searchPlaces(db, encKey, who.company.id, { topic, city: clean(x.city), language: isSearchLanguage(x.language) ? x.language : "ru", what: x.what === "channels" ? "channels" : "groups" })) };
  } catch (err) {
    return said(err);
  }
}

export async function checkLinksAction(text: string): Promise<Answer<{ places: FoundPlace[]; bad: string[] }>> {
  const { db, who, encKey } = await manage();
  if (!encKey) return no("Ad Studio is not set up on this server");
  const { names, bad } = typedPlaces(String(text ?? "").slice(0, 5000));
  if (names.length === 0) return no("Paste links to public groups or channels, for example t.me/name.");
  if (await tooMany("links", who.userId, 60)) return no(WAIT);
  try {
    const r = await lookUpNames(db, encKey, who.company.id, names);
    return { ok: true, places: r.places, bad: [...bad, ...r.missing.map((m) => `@${m}`)] };
  } catch (err) {
    return said(err);
  }
}

const list = (v: unknown, n: number, len: number) => (Array.isArray(v) ? v.map((s) => String(s).slice(0, len)).slice(0, n) : []);

/** allowed: straight into "My places"; otherwise it waits for the admin's answer. */
export async function addPlaceAction(p: FoundPlace, allowed: boolean): Promise<Answer> {
  const { db, who } = await manage();
  const username = placeName(String(p?.username ?? ""));
  if (!username) return no("Something went wrong. Please try again.");
  const count = await db.query<{ n: number }>(`select count(*)::int as n from public.telegram_places where company_id = $1`, [who.company.id]);
  if ((count.rows[0]?.n ?? 0) >= 300) return no("The list is full: 300 places. Remove some first.");
  const members = Number(p.members);
  const t = p.terms ?? ({} as PlaceTerms);
  await savePlace(db, who, {
    username,
    title: String(p.title ?? "").trim().slice(0, 200) || `@${username}`,
    kind: p.kind === "group" || p.kind === "channel" ? p.kind : "unknown",
    members: p.members !== null && Number.isInteger(members) && members >= 0 && members < 2_000_000_000 ? members : null,
    terms: {
      stance: ["free", "paid", "ask", "no"].includes(t.stance) ? t.stance : "unknown",
      prices: list(t.prices, 4, 160),
      contacts: list(t.contacts, 3, 40).filter((c) => /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(c)),
      canWrite: typeof t.canWrite === "boolean" ? t.canWrite : null,
    },
  }, { allowed: allowed === true });
  revalidatePath(PAGE);
  return { ok: true };
}

export async function updatePlaceAction(id: string, x: { ticked?: boolean; allowed?: boolean; note?: string }): Promise<void> {
  const { db, who } = await manage();
  if (!UUID.test(id)) return;
  await db.query(
    `update public.telegram_places set ticked = coalesce($3, ticked), allowed = coalesce($4, allowed), note = coalesce($5, note) where id = $1 and company_id = $2`,
    [id, who.company.id, typeof x.ticked === "boolean" ? x.ticked : null, typeof x.allowed === "boolean" ? x.allowed : null, typeof x.note === "string" ? x.note.trim().slice(0, 300) : null],
  );
  revalidatePath(PAGE);
}

export async function removePlaceAction(id: string): Promise<void> {
  const { db, who } = await manage();
  if (UUID.test(id)) await db.query(`delete from public.telegram_places where id = $1 and company_id = $2 and not own`, [id, who.company.id]);
  revalidatePath(PAGE);
}

export interface AdForm {
  text: string;
  link: string;
  mediaId: string;
}

function readAd(x: AdForm): { text: string; link: string; mediaId: string | null } | { ok: false; error: string } {
  const text = String(x?.text ?? "").trim();
  if (!text) return no("Write the ad first.");
  if (text.length > TEXT_MAX) return no("Telegram takes up to 4096 characters. Shorten the text.");
  const link = String(x?.link ?? "").trim().slice(0, 400);
  if (link && !siteHost(link)?.includes(".")) return no("The website address does not look right.");
  return { text, link, mediaId: UUID.test(String(x?.mediaId ?? "")) ? x.mediaId : null };
}

export async function saveAdAction(x: AdForm): Promise<Answer> {
  const { db, who } = await manage();
  const ad = readAd(x);
  if ("ok" in ad) return ad;
  await saveAd(db, who, ad);
  revalidatePath(PAGE);
  return { ok: true };
}

/** The ad in the company's own channel, posted by its bot. */
export async function postOwnAction(x: AdForm): Promise<Answer<{ url: string }>> {
  const { db, who, encKey } = await manage();
  const ad = readAd(x);
  if ("ok" in ad) return ad;
  if (!encKey) return no("Ad Studio is not set up on this server");
  if (await tooMany("post", who.userId, 30)) return no(WAIT);
  await saveAd(db, who, ad);
  const token = await readBotToken(db, encKey, who.company.id);
  const own = (await loadTelegram(db, who.company.id)).places.find((p) => p.own);
  if (!token || !own) return no("Connect your channel first.");
  try {
    const cfg = await loadConfigWithKeys();
    const media = ad.mediaId ? ((await loadStudioMedia(db, cfg, who.company.id, [ad.mediaId]))[0] ?? null) : null;
    if (ad.mediaId && !media) return no("A chosen file is no longer in the library.");
    const text = adFor(ad.text, ad.link, own.id, await hasAppDatabase(db, who.company.id));
    const url = await postToChannel(token, own.username, text, media, (m) => readStudioFile(m));
    await db.query(`update public.telegram_places set posted_at = now(), post_url = $3 where id = $1 and company_id = $2`, [own.id, who.company.id, url]);
    revalidatePath(PAGE);
    return { ok: true, url };
  } catch (err) {
    return said(err);
  }
}

/** The person says the ad is out in this place (only they can know). */
export async function markPostedAction(id: string): Promise<void> {
  const { db, who } = await manage();
  if (UUID.test(id)) await db.query(`update public.telegram_places set posted_at = now() where id = $1 and company_id = $2 and allowed and not own`, [id, who.company.id]);
  revalidatePath(PAGE);
}

export async function placeResultsAction(): Promise<{ byId: Record<string, PlaceResult>; currency: string | null; from: SalesSource; problems: string[] } | null> {
  const ctx = await getCompanyContext("studio");
  try {
    return await loadPlaceResults(getPool(), await loadConfigWithKeys(), ctx.company.id);
  } catch (err) {
    said(err);
    return null;
  }
}
