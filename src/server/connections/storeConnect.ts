import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getPool, withTransaction } from "../db";
import { getCompanyAccess } from "../auth/authz";
import { createLiveConnection, type LiveProvider } from "../oauth/connect";

// Saving a store or marketplace connection (Shopify, WooCommerce, Amazon, Walmart, Mirakl).
// The keys are checked with the store first (by the caller), then stored encrypted as one JSON
// secret per connection. Loads run daily at 03:00 in the company's time zone.

export type StoreProvider = Extract<LiveProvider, "shopify" | "woocommerce" | "amazon_seller" | "walmart_seller" | "mirakl" | "ebay" | "etsy">;

export async function saveStoreConnection(args: {
  userId: string;
  companyId: string;
  provider: StoreProvider;
  account: { id: string; name: string };
  /** JSON object of keys, or a plain refresh token. */
  secret: Record<string, string> | string;
  scopes?: string[];
  encryptionKey: string;
}): Promise<string> {
  const db = getPool();
  if ((await getCompanyAccess(db, args.userId, args.companyId)) !== "manage") throw new Error("no_access");
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [args.companyId])).rows[0]?.workspace_id;
  if (!ws) throw new Error("no_access");
  return withTransaction((c) =>
    createLiveConnection(c, {
      workspaceId: ws,
      companyId: args.companyId,
      userId: args.userId,
      provider: args.provider,
      account: { id: args.account.id.slice(0, 200), name: args.account.name.slice(0, 150), group: null },
      refreshToken: typeof args.secret === "string" ? args.secret : JSON.stringify(args.secret),
      scopes: args.scopes ?? [],
      encryptionKey: args.encryptionKey,
      localTime: "03:00",
    }),
  );
}

// WooCommerce's "Approve" page sends the new key to our callback from the shop's server, with the
// user_id we gave it. That value is signed here so only a request we started can create a connection.
const WOO_TTL_MS = 30 * 60_000;

function sign(body: string, key: string): string {
  return createHmac("sha256", Buffer.from(key, "base64")).update(`woo-auth|${body}`).digest("base64url");
}

export function makeWooState(v: { companyId: string; userId: string; url: string }, key: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ c: v.companyId, u: v.userId, s: v.url, e: now + WOO_TTL_MS })).toString("base64url");
  return `${body}.${sign(body, key)}`;
}

export function readWooState(state: string, key: string, now = Date.now()): { companyId: string; userId: string; url: string } | null {
  const [body, mac] = state.split(".");
  if (!body || !mac || body.length > 2000) return null;
  const want = Buffer.from(sign(body, key));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { c?: string; u?: string; s?: string; e?: number };
    if (!v.c || !v.u || !v.s || typeof v.e !== "number" || v.e < now) return null;
    return { companyId: v.c, userId: v.u, url: v.s };
  } catch {
    return null;
  }
}
