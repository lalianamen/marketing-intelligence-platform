import "server-only";
import type { Queryable } from "./db";
import type { ServerConfig } from "./config";
import { decryptSecret, encryptSecret } from "./crypto";
import { dfsLiveSearch } from "./rank/dataforseo";
import { readRankKey } from "./rank/tracker";
import { loadSiteResults, type ResultsCache } from "./studio/fileResults";
import { type FetchLike, requestJson, StudioError } from "./studio/http";
import { forGoogleBusiness } from "./studio/pictures";
import type { StudioMedia } from "./studio/types";
import { placementKey, possibleTags, type SalesSource } from "@/lib/studio/fileResults";
import { CAPTION_MAX, type FoundPlace, NO_TERMS, placeRank, placesFromResults, type PlaceTerms, readTerms, type SavedPlace, searchQuery, SEARCH_LANGUAGES, type SearchFor, type SearchLanguage, TEXT_MAX, toHtml } from "@/lib/telegram";

// Telegram section. The company's own bot does two things: posts to the company's own channel, and
// looks up public groups and channels one by one when the person asks (Bot API getChat). It never
// writes to anyone else's group: there the person presses Send. What Telegram returns about a place is
// read by plain rules only and is never given to an AI (Telegram's content licensing terms forbid it).

const API = "https://api.telegram.org";
const VIDEO_MAX = 50 * 1024 * 1024;

function telegramError(status: number, body: string): StudioError {
  let why = "";
  try {
    const j = JSON.parse(body) as { description?: string };
    why = String(j.description ?? "").replace(/^[A-Za-z ]+:\s*/, "");
  } catch {
    /* not JSON */
  }
  if (status === 401 || (status === 404 && /^not found$/i.test(why || "not found"))) return new StudioError("auth", "Telegram did not accept the bot's key. Copy it again from @BotFather.");
  if (status === 429) return new StudioError("rate", "Telegram asks to wait a little. Please try again in a minute.");
  if (status >= 500) return new StudioError("unavailable", "Telegram did not answer. Please try again.");
  return new StudioError(status === 403 ? "permission" : "invalid", `Telegram: ${why || `error ${status}`}`);
}

async function call<T>(f: FetchLike, token: string, method: string, body: { json?: unknown; form?: FormData }, timeoutMs = 15_000): Promise<T> {
  const r = await requestJson(f, `${API}/bot${token}/${method}`, { method: "POST", json: body.json, body: body.form, timeoutMs }, telegramError);
  if (r.ok !== true) throw new StudioError("unavailable", "Telegram did not answer. Please try again.");
  return r.result as T;
}

interface Chat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  username?: string;
  description?: string;
  pinned_message?: { text?: string; caption?: string };
  permissions?: { can_send_messages?: boolean };
}

/** One public group or channel; null when there is none by this name. */
export async function lookUpPlace(f: FetchLike, token: string, username: string): Promise<FoundPlace | null> {
  let chat: Chat;
  try {
    chat = await call<Chat>(f, token, "getChat", { json: { chat_id: `@${username}` } });
  } catch (err) {
    if (err instanceof StudioError && err.kind === "invalid" && /chat not found|username/i.test(err.message)) return null;
    throw err;
  }
  if (chat.type === "private") return null;
  const members = await call<number>(f, token, "getChatMemberCount", { json: { chat_id: chat.id } }).catch(() => null);
  const kind = chat.type === "channel" ? "channel" : "group";
  const canWrite = kind === "group" ? (chat.permissions?.can_send_messages ?? null) : false;
  const words = [chat.description, chat.pinned_message?.text ?? chat.pinned_message?.caption].filter(Boolean).join("\n");
  return { username: chat.username ?? username, title: (chat.title ?? `@${username}`).slice(0, 200), kind, members, about: (chat.description ?? "").slice(0, 600), terms: readTerms(words, username, canWrite) };
}

/** Details from Telegram for a short list, a few at a time. Without a bot the list stays as it was. */
async function withDetails(f: FetchLike, token: string | null, list: { username: string; title: string; about: string }[]): Promise<{ places: FoundPlace[]; missing: string[]; unread: boolean }> {
  const plain = (p: (typeof list)[number]): FoundPlace => ({ ...p, kind: "unknown", members: null, terms: { ...NO_TERMS, ...readTerms(p.about, p.username, null) } });
  if (!token) return { places: list.map(plain), missing: [], unread: list.length > 0 };
  const out: (FoundPlace | null)[] = new Array(list.length).fill(null);
  const missing: string[] = [];
  let unread = false;
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < list.length) {
        const i = next++;
        const p = list[i]!;
        try {
          out[i] = await lookUpPlace(f, token, p.username);
          if (!out[i]) missing.push(p.username);
        } catch (err) {
          if (err instanceof StudioError && err.kind === "auth") throw err;
          // One silent answer does not hide the place: it stays with what Google said.
          out[i] = plain(p);
          unread = true;
        }
      }
    }),
  );
  return { places: out.filter((p): p is FoundPlace => p !== null), missing, unread };
}

// --- Settings ---------------------------------------------------------------

const aad = (companyId: string) => `telegram-bot:${companyId}`;

export interface TelegramSettings {
  botUsername: string | null;
  adText: string;
  adLink: string;
  adMediaId: string | null;
}

export async function loadTelegram(db: Queryable, companyId: string): Promise<{ settings: TelegramSettings; places: SavedPlace[] }> {
  const [s, p] = await Promise.all([
    db.query<{ bot_username: string | null; has: boolean; ad_text: string; ad_link: string; ad_media_id: string | null }>(
      `select bot_username, token_ciphertext is not null as has, ad_text, ad_link, ad_media_id from public.telegram_settings where company_id = $1`,
      [companyId],
    ),
    db.query<{ id: string; username: string; title: string; own: boolean; kind: SavedPlace["kind"]; members: number | null; terms: Partial<PlaceTerms>; allowed: boolean; note: string; ticked: boolean; posted_at: Date | null; post_url: string | null }>(
      `select id, username, title, own, kind, members, terms, allowed, note, ticked, posted_at, post_url from public.telegram_places where company_id = $1 order by own desc, created_at, id limit 300`,
      [companyId],
    ),
  ]);
  const r = s.rows[0];
  return {
    settings: { botUsername: r?.has ? r.bot_username : null, adText: r?.ad_text ?? "", adLink: r?.ad_link ?? "", adMediaId: r?.ad_media_id ?? null },
    places: p.rows.map((x) => ({
      id: x.id, username: x.username, title: x.title, own: x.own, kind: x.kind, members: x.members, terms: { ...NO_TERMS, ...x.terms }, allowed: x.allowed, note: x.note, ticked: x.ticked,
      postedAt: x.posted_at ? new Date(x.posted_at).toISOString() : null, postUrl: x.post_url,
    })),
  };
}

export async function readBotToken(db: Queryable, encKey: string, companyId: string): Promise<string | null> {
  const r = await db.query<{ token_ciphertext: string | null }>(`select token_ciphertext from public.telegram_settings where company_id = $1`, [companyId]);
  const c = r.rows[0]?.token_ciphertext;
  if (!c) return null;
  try {
    return decryptSecret(c, encKey, aad(companyId));
  } catch {
    return null;
  }
}

export interface Who {
  userId: string;
  company: { id: string; workspace_id: string };
}

/** Checks the bot and its right to post in the channel, then saves both. */
export async function connectBot(db: Queryable, encKey: string, who: Who, token: string, channel: string, f: FetchLike = fetch): Promise<void> {
  if (!/^\d{5,20}:[A-Za-z0-9_-]{30,100}$/.test(token)) throw new StudioError("invalid", "This does not look like a bot key. @BotFather sends it in one line: numbers, a colon and letters.");
  const me = await call<{ id: number; username: string }>(f, token, "getMe", { json: {} });
  const place = await lookUpPlace(f, token, channel);
  if (!place) throw new StudioError("invalid", "Telegram does not know this channel. Check the name; the channel must be public.");
  if (place.kind !== "channel") throw new StudioError("invalid", "This is a group, not a channel. Add groups to the list below instead.");
  const notAdmin = new StudioError("permission", "The bot cannot post in this channel yet. In the channel open Administrators → Add admin, choose the bot and leave “Post messages” on.");
  // Until the bot is in the channel, Telegram answers this question with an error.
  const member = await call<{ status: string; can_post_messages?: boolean }>(f, token, "getChatMember", { json: { chat_id: `@${place.username}`, user_id: me.id } }).catch((err: unknown) => {
    throw err instanceof StudioError && (err.kind === "invalid" || err.kind === "permission") ? notAdmin : err;
  });
  if (member.status !== "administrator" || !member.can_post_messages) throw notAdmin;
  await db.query(
    `insert into public.telegram_settings (company_id, workspace_id, bot_username, token_ciphertext, updated_by) values ($1, $2, $3, $4, $5)
     on conflict (company_id) do update set bot_username = excluded.bot_username, token_ciphertext = excluded.token_ciphertext, updated_by = excluded.updated_by, updated_at = now()`,
    [who.company.id, who.company.workspace_id, me.username.slice(0, 64), encryptSecret(token, encKey, aad(who.company.id)), who.userId],
  );
  await db.query(`update public.telegram_places set own = false where company_id = $1 and own and lower(username) <> lower($2)`, [who.company.id, place.username]);
  await savePlace(db, who, place, { own: true, allowed: true });
}

export async function disconnectBot(db: Queryable, companyId: string): Promise<void> {
  await db.query(`update public.telegram_settings set token_ciphertext = null, bot_username = null, updated_at = now() where company_id = $1`, [companyId]);
}

export async function saveAd(db: Queryable, who: Who, ad: { text: string; link: string; mediaId: string | null }): Promise<void> {
  await db.query(
    `insert into public.telegram_settings (company_id, workspace_id, ad_text, ad_link, ad_media_id, updated_by)
     values ($1, $2, $3, $4, (select id from public.studio_media where id = $5 and company_id = $1 and status = 'ready'), $6)
     on conflict (company_id) do update set ad_text = excluded.ad_text, ad_link = excluded.ad_link, ad_media_id = excluded.ad_media_id, updated_by = excluded.updated_by, updated_at = now()`,
    [who.company.id, who.company.workspace_id, ad.text, ad.link, ad.mediaId, who.userId],
  );
}

// --- Places -----------------------------------------------------------------

export async function savePlace(db: Queryable, who: Who, p: Omit<FoundPlace, "about">, x: { own?: boolean; allowed: boolean }): Promise<void> {
  await db.query(
    `insert into public.telegram_places (company_id, workspace_id, username, title, own, kind, members, terms, allowed, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     on conflict (company_id, lower(username)) do update set title = excluded.title, own = telegram_places.own or excluded.own,
       kind = case when excluded.kind = 'unknown' then telegram_places.kind else excluded.kind end,
       members = coalesce(excluded.members, telegram_places.members), terms = excluded.terms, allowed = telegram_places.allowed or excluded.allowed`,
    [who.company.id, who.company.workspace_id, p.username, p.title, Boolean(x.own), p.kind, p.members, JSON.stringify(p.terms), x.allowed, who.userId],
  );
}

/** The person's own links, looked up in Telegram when the bot is connected. */
export async function lookUpNames(db: Queryable, encKey: string, companyId: string, names: string[], f: FetchLike = fetch): Promise<{ places: FoundPlace[]; missing: string[] }> {
  const token = await readBotToken(db, encKey, companyId);
  return withDetails(f, token, names.map((n) => ({ username: n, title: `@${n}`, about: "" })));
}

export interface SearchInput {
  topic: string;
  city: string;
  language: SearchLanguage;
  what: SearchFor;
}

/** Google's results for t.me through the company's own DataForSEO account, then details from Telegram. */
export async function searchPlaces(db: Queryable, encKey: string, companyId: string, x: SearchInput, f: FetchLike = fetch): Promise<{ places: FoundPlace[]; cost: number; unread: boolean }> {
  const key = await readRankKey(db, encKey, companyId);
  if (!key) throw new StudioError("not_configured", "Search needs the company's DataForSEO account.");
  const { items, cost } = await dfsLiveSearch(key, { keyword: searchQuery(x.topic, x.city, x.language, x.what), language: SEARCH_LANGUAGES[x.language].code, depth: 20 }, f);
  const found = placesFromResults(items).slice(0, 20);
  const { places, unread } = await withDetails(f, await readBotToken(db, encKey, companyId), found);
  const fits = places.filter((p) => p.kind === "unknown" || p.kind === (x.what === "groups" ? "group" : "channel") || p.terms.stance === "free");
  return { places: fits.map((p, i) => ({ p, i })).sort((a, b) => placeRank(a.p) - placeRank(b.p) || a.i - b.i).map((r) => r.p), cost, unread };
}

// --- Posting to the own channel ------------------------------------------------

export async function postToChannel(token: string, channel: string, text: string, media: StudioMedia | null, readFile: (m: StudioMedia) => Promise<Buffer>, f: FetchLike = fetch): Promise<string> {
  const html = toHtml(text);
  // Telegram counts what is seen, not the address hidden under a link.
  const seen = html.replace(/<[^>]+>/g, "").replace(/&(?:amp|lt|gt|quot);/g, "x").length;
  if (seen > (media ? CAPTION_MAX : TEXT_MAX)) {
    throw new StudioError("invalid", media ? "With a picture or a video Telegram takes up to 1024 characters. Shorten the text or remove the picture." : "Telegram takes up to 4096 characters. Shorten the text.");
  }
  let sent: { message_id: number };
  if (!media) {
    sent = await call(f, token, "sendMessage", { json: { chat_id: `@${channel}`, text: html, parse_mode: "HTML" } });
  } else {
    if (media.kind === "video" && Number(media.size_bytes) > VIDEO_MAX) throw new StudioError("invalid", "Telegram takes videos up to 50 MB from a bot. Upload a smaller version.");
    const raw = await readFile(media);
    const bytes = media.kind === "image" ? await forGoogleBusiness(raw) : raw;
    const form = new FormData();
    form.set("chat_id", `@${channel}`);
    form.set("caption", html);
    form.set("parse_mode", "HTML");
    if (media.kind === "video") {
      form.set("supports_streaming", "true");
      if (media.width && media.height) {
        form.set("width", String(media.width));
        form.set("height", String(media.height));
      }
    }
    form.set(media.kind === "image" ? "photo" : "video", new Blob([new Uint8Array(bytes)], { type: media.kind === "image" ? "image/jpeg" : media.mime }), media.kind === "image" ? "photo.jpg" : media.file_name);
    sent = await call(f, token, media.kind === "image" ? "sendPhoto" : "sendVideo", { form }, 90_000);
  }
  return `https://t.me/${channel}/${sent.message_id}`;
}

// --- Results ------------------------------------------------------------------

export interface PlaceResult {
  visits: number | null;
  sales: number | null;
  revenue: number | null;
}

/** Visits and sales by place. null: nobody can tell us this number, never zero. */
export async function loadPlaceResults(db: Queryable, cfg: ServerConfig, companyId: string, opts: { fetch?: FetchLike; cache?: ResultsCache } = {}): Promise<{ byId: Record<string, PlaceResult>; currency: string | null; from: SalesSource; problems: string[] }> {
  const rows = (await db.query<{ id: string; since: string }>(`select id, posted_at::date::text as since from public.telegram_places where company_id = $1 and posted_at is not null`, [companyId])).rows;
  const problems: string[] = [];
  const tracked = rows.map((r) => ({ key: placementKey(r.id), tags: possibleTags("telegram", placementKey(r.id)), since: r.since }));
  const site = await loadSiteResults(db, cfg, companyId, tracked, { ...opts, failed: (who) => problems.push(who) });
  const byId = Object.fromEntries(
    rows.map((r) => {
      const tag = possibleTags("telegram", placementKey(r.id))[0]!;
      const v = site.visits?.byTag;
      const s = site.sales?.byTag;
      return [r.id, { visits: v ? (v[tag]?.visits ?? 0) : null, sales: s ? (s[tag]?.sales ?? 0) : null, revenue: s ? (s[tag]?.revenue ?? 0) : null }];
    }),
  );
  return { byId, currency: site.sales?.currency ?? null, from: site.from, problems };
}
