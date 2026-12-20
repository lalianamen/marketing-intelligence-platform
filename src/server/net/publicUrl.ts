import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

// Addresses typed in by users (a WooCommerce shop, a Mirakl marketplace portal) are fetched by the
// server. Only public https sites are accepted: no IP literals, no local or private networks, so a
// typed address can never reach the platform's own network. Redirects are not followed by callers.

/** Cleans a typed shop address: "shop.com", "https://shop.com/wp-admin" → "https://shop.com". null when not usable. */
export function normalizeSiteUrl(input: string): string | null {
  let s = input.trim();
  if (!s || s.length > 300) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  // Keep a sub-folder (WordPress can live in /shop), drop admin pages and everything after them.
  let path = u.pathname.replace(/\/(wp-admin|wp-login\.php|wp-json|admin|mmp|login)(\/.*)?$/i, "").replace(/\/+$/, "");
  if (!/^[A-Za-z0-9/_\-.~%]*$/.test(path)) path = "";
  return `https://${host}${path}`;
}

/** True for addresses on private, local, link-local, carrier-grade NAT or reserved networks. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return true;
}

/** Resolves the host and refuses it when any of its addresses is not public. */
export async function assertPublicHost(url: string, resolve: (host: string) => Promise<string[]> = defaultResolve): Promise<void> {
  const host = new URL(url).hostname;
  if (isIP(host)) throw new Error("not_public");
  let addrs: string[];
  try {
    addrs = await resolve(host);
  } catch {
    throw new Error("not_found");
  }
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new Error("not_public");
}

async function defaultResolve(host: string): Promise<string[]> {
  return (await lookup(host, { all: true })).map((a) => a.address);
}
