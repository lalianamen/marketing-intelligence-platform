import type { SitePage } from "../../lib/studio/searchAds";
import { statesIn } from "../../lib/studio/usStates";
import { assertPublicHost, normalizeSiteUrl } from "../net/publicUrl";
import type { FetchLike } from "./http";

// Reads the page an ad will open, so the assistant writes about what is really there.
// Only public https sites; every redirect is checked the same way.

const MAX_BYTES = 1_500_000;
const TEXT_CHARS = 6000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", rsquo: "'", lsquo: "'", copy: "©" };
export const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? " ";
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : " ";
  });
export const plain = (html: string) => decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const MAX_LINKS = 60;

/** Pages of the same site, each once, with the words of its link. */
function siteLinks(body: string, address: string): { url: string; text: string }[] {
  const out = new Map<string, string>();
  const home = new URL(address);
  for (const [, attrs, inner] of body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs!);
    const text = plain(inner!).slice(0, 80);
    if (!href || !text || out.size >= MAX_LINKS) continue;
    let u: URL;
    try {
      u = new URL(decode(href[1] ?? href[2] ?? ""), address);
    } catch {
      continue;
    }
    u.hash = "";
    if (!/^https?:$/.test(u.protocol) || u.host !== home.host || u.href === home.href || u.href.length > 300) continue;
    if (!out.has(u.href)) out.set(u.href, text);
  }
  return [...out].map(([url, text]) => ({ url, text }));
}

export function parsePage(html: string, address?: string): SitePage {
  const body = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const meta = (name: string) => {
    for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
      if (!new RegExp(`(?:name|property)\\s*=\\s*["']${name}["']`, "i").test(tag)) continue;
      const c = /content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
      if (c) return decode(c[1] ?? c[2] ?? "").replace(/\s+/g, " ").trim();
    }
    return "";
  };
  const tel = /href\s*=\s*["']tel:([^"']+)["']/i.exec(html)?.[1] ?? "";
  const phone = decodeURIComponent(tel.replace(/%(?![0-9a-f]{2})/gi, "")).replace(/[^\d+]/g, "");
  const text = plain(/<body\b[^>]*>([\s\S]*)/i.exec(body)?.[1] ?? body);
  const states = statesIn(text);
  const links = address ? siteLinks(body, address) : [];
  return {
    title: plain(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").slice(0, 200),
    description: (meta("description") || meta("og:description")).slice(0, 400),
    headings: [...body.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => plain(m[1]!)).filter(Boolean).slice(0, 25).map((h) => h.slice(0, 150)),
    text: text.slice(0, TEXT_CHARS),
    phone: /^\+?\d{10,15}$/.test(phone) ? phone : null,
    ...(states.length ? { states } : {}),
    ...(links.length ? { links } : {}),
  };
}

async function readLimited(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder().decode(Buffer.concat(parts));
}

export interface ReadOptions {
  fetch?: FetchLike;
  check?: (url: string) => Promise<void>;
}

/** The page's HTML and the address it really opened at; null: it did not open. */
export async function openPage(address: string, opts: ReadOptions = {}): Promise<{ html: string; url: string } | null> {
  const f = opts.fetch ?? fetch;
  const check = opts.check ?? ((u: string) => assertPublicHost(u));
  const signal = AbortSignal.timeout(10_000);
  let url = address;
  try {
    for (let hop = 0; hop < 4; hop++) {
      if (!normalizeSiteUrl(url)) return null;
      await check(url);
      const res = await f(url, { redirect: "manual", signal, headers: { accept: "text/html", "user-agent": "Mozilla/5.0 (compatible; MarketingIntelligence/1.0)" } });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (next) {
        url = new URL(next, url).toString().replace(/^http:/, "https:");
        continue;
      }
      if (!res.ok || !/html/i.test(res.headers.get("content-type") ?? "")) return null;
      return { html: await readLimited(res), url };
    }
  } catch {
    // Not reachable, too slow or not public: the draft goes on without the page.
  }
  return null;
}

/** null: the page did not open or has nothing to read. */
export async function readSitePage(address: string, opts: ReadOptions = {}): Promise<SitePage | null> {
  const got = await openPage(address, opts);
  const page = got && parsePage(got.html, got.url);
  return page && (page.title || page.text) ? page : null;
}
