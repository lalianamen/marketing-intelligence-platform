import { tk } from "./i18n";
import { siteHost, tagUrl } from "./studio/fileResults";

// Telegram section: reading names from links and Google results, what a place says about ads, and
// the ad's text for one place (shared by the server and the page; no secrets here).

export type PlaceKind = "group" | "channel" | "unknown";
/** free: says ads are free. paid: names a price. ask: ads through a contact. no: ads are not wanted. */
export type Stance = "free" | "paid" | "ask" | "no" | "unknown";

export interface PlaceTerms {
  stance: Stance;
  /** The place's own lines with a price, word for word. */
  prices: string[];
  /** @names to write to about ads. */
  contacts: string[];
  /** Members may write (groups); null: not known. */
  canWrite: boolean | null;
}

export interface FoundPlace {
  username: string;
  title: string;
  kind: PlaceKind;
  members: number | null;
  about: string;
  terms: PlaceTerms;
}

export interface SavedPlace extends Omit<FoundPlace, "about"> {
  id: string;
  own: boolean;
  /** false: the admin was asked and has not agreed yet. */
  allowed: boolean;
  /** The person's own note about the terms. */
  note: string;
  ticked: boolean;
  postedAt: string | null;
  postUrl: string | null;
}

export const NO_TERMS: PlaceTerms = { stance: "unknown", prices: [], contacts: [], canWrite: null };
export const TEXT_MAX = 4096;
/** Telegram's limit for the text under a picture or a video. */
export const CAPTION_MAX = 1024;

export const SEARCH_LANGUAGES = {
  ru: { label: "Русский", code: "ru", groups: "чат объявления", channels: "канал реклама" },
  en: { label: "English", code: "en", groups: "group chat ads", channels: "channel advertising" },
  es: { label: "Español", code: "es", groups: "grupo anuncios", channels: "canal publicidad" },
  hy: { label: "Հայերեն", code: "en", groups: "խումբ հայտարարություններ", channels: "ալիք գովազդ" },
} as const;
export type SearchLanguage = keyof typeof SEARCH_LANGUAGES;
export const isSearchLanguage = (v: unknown): v is SearchLanguage => typeof v === "string" && Object.hasOwn(SEARCH_LANGUAGES, v);
export type SearchFor = "groups" | "channels";

export function searchQuery(topic: string, city: string, language: SearchLanguage, what: SearchFor): string {
  return ["site:t.me", topic, city, SEARCH_LANGUAGES[language][what]].map((s) => s.trim()).filter(Boolean).join(" ");
}

// First parts of t.me addresses that are not a group or a channel.
const NOT_A_PLACE = new Set(["joinchat", "share", "addstickers", "addemoji", "addtheme", "addlist", "proxy", "socks", "login", "invoice", "setlanguage", "boost", "giftcode", "contact", "bg", "msg", "iv"]);
const NAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

/** "https://t.me/s/name/15", "t.me/name", "@name" or "name" → "name". Private invite links have no name. */
export function placeName(typed: string): string | null {
  const s = typed.trim().replace(/[),.;]+$/, "");
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(?:s\/)?([^/?#]+)/i.exec(s);
  const name = m ? m[1]! : s.replace(/^@/, "");
  if (!NAME.test(name) || NOT_A_PLACE.has(name.toLowerCase())) return null;
  // Every bot's name ends with "bot"; nothing can be posted there.
  return /bot$/i.test(name) ? null : name;
}

export function typedPlaces(text: string, max = 30): { names: string[]; bad: string[] } {
  const names = new Map<string, string>();
  const bad: string[] = [];
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const n = placeName(part);
    if (n) names.set(n.toLowerCase(), n);
    else bad.push(part.slice(0, 80));
  }
  return { names: [...names.values()].slice(0, max), bad: bad.slice(0, 10) };
}

const cleanTitle = (s: string) =>
  s
    .replace(/^telegram:\s*(?:contact|view|join group chat|join)?\s*/i, "")
    .replace(/\s*[-–—|]\s*telegram(?: channel)?\s*$/i, "")
    .trim();

/** Google's results → places, each once, in Google's order. */
export function placesFromResults(items: { url?: string | null; title?: string | null; description?: string | null }[]): { username: string; title: string; about: string }[] {
  const out = new Map<string, { username: string; title: string; about: string }>();
  for (const i of items) {
    const username = i.url && /\/\/(?:www\.)?(?:t|telegram)\.me\//i.test(i.url) ? placeName(i.url) : null;
    if (!username || out.has(username.toLowerCase())) continue;
    out.set(username.toLowerCase(), { username, title: (cleanTitle(i.title ?? "") || `@${username}`).slice(0, 200), about: (i.description ?? "").trim().slice(0, 600) });
  }
  return [...out.values()];
}

const AD_WORD = /реклам|объявлени|размещени|прайс|сотруднич|\bads?\b|advertis|promo|publicidad|anunci|գովազդ|հայտարար/i;
const MONEY = /(?:[$€£₽]\s?\d[\d.,\s]*)|(?:\d[\d.,\s]*(?:[$€£₽]|руб|usd|usdt|долл|евро|eur|грн|драм|֏|(?:ton|stars?|р)(?![\p{L}\d])))/iu;
const NO_ADS = /(?:без|никакой)\s+(?:рекламы|спама и рекламы)|не\s+рекламировать|(?:реклама|объявления|любая реклама)[^.\n]{0,25}(?:запрещен|не допуска|не размеща|= ?бан|- ?бан|— ?бан)|(?:запрещен|не допуска)[^.\n]{0,25}(?:реклам|объявлени)|\bno\s+(?:ads?|advertis|promo)|advertis[a-z]*[^.\n]{0,20}(?:not allowed|prohibited|forbidden|banned)|(?:sin|no|prohibid[ao]s?(?: la| los)?)\s+(?:publicidad|anuncios)/i;
const FREE = /бесплатн[^.\n]{0,30}(?:объявлени|размещени|реклам)|(?:объявлени|размещени|реклам)[^.\n]{0,30}(?:бесплатн|free)|\bfree\s+(?:ads?|advertis|classified|listing|promo)|(?:post|advertise)[^.\n]{0,20}for free|(?:anunci|publi)[^.\n]{0,20}gratis|gratis[^.\n]{0,20}anunci/i;
const HANDLE = /(?:@|(?:https?:\/\/)?t\.me\/)([A-Za-z][A-Za-z0-9_]{3,31})(?![\w/])/g;

/** What the place's own words (description, pinned message) say about ads. Plain rules, no guessing. */
export function readTerms(text: string, self: string, canWrite: boolean | null): PlaceTerms {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const prices: string[] = [];
  const near: string[] = [];
  lines.forEach((line, i) => {
    const about = AD_WORD.test(line);
    // A price list is often a heading ("Реклама:") with the prices on the next lines.
    const before = lines[i - 1];
    const inList = before !== undefined && (AD_WORD.test(before) || prices.at(-1) === before.slice(0, 160));
    if ((about || inList) && MONEY.test(line)) prices.push(line.slice(0, 160));
    if (about) near.push(line, lines[i + 1] ?? "");
  });
  const handles = (s: string) => [...new Set([...s.matchAll(HANDLE)].map((m) => m[1]!).filter((n) => n.toLowerCase() !== self.toLowerCase() && !NOT_A_PLACE.has(n.toLowerCase())))];
  const own = handles(near.join("\n"));
  const contacts = (own.length ? own : handles(text)).slice(0, 3);
  const stance: Stance = NO_ADS.test(text) ? "no" : prices.length ? "paid" : FREE.test(text) ? "free" : own.length ? "ask" : "unknown";
  return { stance, prices: prices.slice(0, 4), contacts, canWrite };
}

/** Places where the person can post at once come first, those that do not want ads last. */
export function placeRank(p: Pick<FoundPlace, "kind" | "terms">): number {
  if (p.terms.stance === "no") return 5;
  if (p.kind === "group" && p.terms.canWrite === false) return 4;
  if (p.terms.stance === "free") return 0;
  if (p.kind === "group") return p.terms.stance === "paid" ? 2 : 1;
  return p.kind === "unknown" ? 2 : 3;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The ad for one place: every link to the advertised site gets this place's own tag; a text without
 * a link gets it at the end. This is how a visit or a sale finds the place it came from.
 */
export function adFor(text: string, link: string, placeId: string, src: boolean): string {
  const host = siteHost(link);
  const body = text.trim();
  if (!host) return body;
  const tag = (u: string) => tagUrl(u, "telegram", placeId, { paid: false, src }) ?? u;
  let found = false;
  const re = new RegExp(`(?<![\\w@.-])(?:https?:\\/\\/)?(?:www\\.)?${escapeRe(host)}(?![\\w-]|\\.\\w)(?:[/?#][^\\s<>"]*)?`, "gi");
  const out = body.replace(re, (raw) => {
    const tail = /[.,!?;:)\]»”]+$/.exec(raw)?.[0] ?? "";
    const u = tail ? raw.slice(0, -tail.length) : raw;
    found = true;
    return tag(/^https?:/i.test(u) ? u : `https://${u}`) + tail;
  });
  return found ? out : [out, tag(/^https?:/i.test(link) ? link : `https://${link}`)].filter(Boolean).join("\n\n");
}

/** Telegram opens the chat with the text already typed in (core.telegram.org/api/links); the person presses Send. */
export const openWithText = (username: string, text: string) => `https://t.me/${username}?text=${encodeURIComponent(text)}`;

/** Only an admin posts in a channel: the question to them, with the ad so that they see what it is about. */
export function askAdmin(ad: string, title: string): string {
  // Without an ad yet the channel's own name tells the language.
  const lang = ad || title;
  const hello = /[а-яё]/i.test(lang)
    ? `Здравствуйте! Хочу разместить объявление в вашем канале «${title}». Можно бесплатно? Если нет, сколько это стоит? Текст:`
    : /[ա-ֆ]/i.test(lang)
      ? `Բարև Ձեզ։ Ուզում եմ հայտարարություն տեղադրել Ձեր «${title}» ալիքում։ Հնարավո՞ր է անվճար։ Եթե ոչ, ի՞նչ արժե։ Տեքստը՝`
      : /[ñ¿¡áéíóú]/i.test(lang)
        ? `¡Hola! Quiero publicar un anuncio en su canal «${title}». ¿Es posible gratis? Si no, ¿cuánto cuesta? Texto:`
        : `Hello! I would like to place an ad in your channel “${title}”. Is it possible for free? If not, how much is it? Text:`;
  return ad ? `${hello}\n\n${ad}` : hello.replace(/\s*(?:Текст:|Text:|Texto:|Տեքստը՝)$/, "");
}

export type PostWay = "group" | "admin" | "open";
/** group: the chat opens with the text typed in. admin: the ad goes to the channel's contact. open: no contact is known. */
export function postWay(p: Pick<SavedPlace, "kind" | "terms">): PostWay {
  if (p.kind === "group") return "group";
  if (p.terms.contacts.length) return "admin";
  return p.kind === "channel" ? "open" : "group";
}

export const STANCE_LABEL: Record<Stance, string> = {
  free: tk("Says ads are free"),
  paid: tk("Names a price"),
  ask: tk("Ads through the admin"),
  no: tk("Does not want ads"),
  unknown: tk("Says nothing about ads"),
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** For the own channel: the tagged address stays under a short clean link. */
export function toHtml(ad: string): string {
  return ad
    .split(/(https?:\/\/[^\s<>"]+)/g)
    .map((part, i) => {
      if (i % 2 === 0 || !/[?&](?:utm_content|src)=tg-/.test(part)) return esc(part);
      const u = new URL(part);
      const path = u.pathname === "/" ? "" : u.pathname;
      return `<a href="${esc(part)}">${esc(u.hostname.replace(/^www\./, "") + path)}</a>`;
    })
    .join("");
}
