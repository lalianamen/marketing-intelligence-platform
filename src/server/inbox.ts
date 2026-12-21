import type { Queryable } from "./db";
import type { ServerConfig } from "./config";
import type { FetchLike } from "./studio/http";
import { decryptSecret } from "./crypto";
import { ebayAccessToken, EBAY_INBOX_SCOPES, parseEbayCreds } from "./connectors/ebay";
import { etsyShopReviews } from "./connectors/etsy";
import { parseWooCreds } from "./connectors/woocommerce";
import { assertPublicHost } from "./net/publicUrl";

// Buyer inbox: reviews, feedback and buyer messages from the stores, kept in buyer_inbox.
//   eBay        - messages (Message API, commerce.message) and feedback received as seller (Trading
//                 GetFeedback); replies to both are sent from here.
//   Etsy        - shop reviews (public). Etsy has no API to reply or to read messages.
//   WooCommerce - product reviews (REST v3); replies are made in the shop's WordPress.
//   Shopify, Amazon, Walmart give no reviews or buyer messages to sellers' apps.
// No "server-only": the maintenance run imports this too.

export const INBOX_PROVIDERS = ["ebay", "etsy", "woocommerce"] as const;
const EVERY_SECONDS = 3 * 3600;
const TRADING = "https://api.ebay.com/ws/api.dll";
const MESSAGE = "https://api.ebay.com/commerce/message/v1";

export interface InboxItem {
  kind: "review" | "feedback" | "message";
  externalId: string;
  productRef: string | null;
  productTitle: string | null;
  author: string | null;
  rating: number | null;
  body: string;
  postedAt: string;
  needsReply: boolean;
  reply?: string | null;
  meta?: Record<string, unknown>;
}

export class InboxError extends Error {
  constructor(message: string, readonly reconnect = false) {
    super(message);
  }
}

const strip = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const tag = (xml: string, name: string) => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? strip(m[1]!) : "";
};
const xmlText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------------------
// eBay
// ---------------------------------------------------------------------------

async function ebayToken(f: FetchLike, cfg: ServerConfig, secret: string, scopes: string[]): Promise<string> {
  if (!cfg.commerce?.ebay) throw new InboxError("eBay is not set up on this platform yet (Platform setup → eBay).");
  if (!EBAY_INBOX_SCOPES.every((s) => scopes.includes(s))) throw new InboxError("Reconnect eBay once to allow buyer messages and feedback (Connectors → eBay → Reconnect).", true);
  return ebayAccessToken(f, cfg.commerce.ebay, parseEbayCreds(secret).refreshToken, EBAY_INBOX_SCOPES);
}

async function trading(f: FetchLike, token: string, call: string, body: string): Promise<string> {
  const res = await f(TRADING, {
    method: "POST",
    headers: { "X-EBAY-API-CALL-NAME": call, "X-EBAY-API-SITEID": "0", "X-EBAY-API-COMPATIBILITY-LEVEL": "1331", "X-EBAY-API-IAF-TOKEN": token, "content-type": "text/xml" },
    body: `<?xml version="1.0" encoding="utf-8"?><${call}Request xmlns="urn:ebay:apis:eBLBaseComponents">${body}</${call}Request>`,
    signal: AbortSignal.timeout(60_000),
  });
  const xml = await res.text();
  if (!res.ok || /<Ack>Failure<\/Ack>/.test(xml)) throw new InboxError(`eBay: ${tag(xml, "LongMessage") || tag(xml, "ShortMessage") || `HTTP ${res.status}`}`.slice(0, 300));
  return xml;
}

export function ebayFeedbackItems(xml: string): InboxItem[] {
  const out: InboxItem[] = [];
  for (const m of xml.matchAll(/<FeedbackDetail>([\s\S]*?)<\/FeedbackDetail>/g)) {
    const d = m[1]!;
    const id = tag(d, "FeedbackID");
    if (!id) continue;
    const type = tag(d, "CommentType");
    const reply = tag(d, "FeedbackResponse") || null;
    out.push({
      kind: "feedback",
      externalId: id,
      productRef: tag(d, "ItemID") || null,
      productTitle: tag(d, "ItemTitle") || null,
      author: tag(d, "CommentingUser") || null,
      rating: type === "Positive" ? 5 : type === "Neutral" ? 3 : type === "Negative" ? 1 : null,
      body: tag(d, "CommentText"),
      postedAt: tag(d, "CommentTime") || new Date().toISOString(),
      needsReply: type !== "Positive" && !reply,
      reply,
      meta: { feedbackId: id, itemId: tag(d, "ItemID"), transactionId: tag(d, "TransactionID"), user: tag(d, "CommentingUser"), type },
    });
  }
  return out;
}

export function ebayConversationItems(json: unknown, me: string): InboxItem[] {
  const list = ((json as { conversations?: Record<string, unknown>[] }).conversations ?? []);
  return list.map((c) => {
    const l = (c.latestMessage ?? {}) as { messageBody?: string; senderUsername?: string; createdDate?: string };
    const fromBuyer = (l.senderUsername ?? "").toLowerCase() !== me.toLowerCase();
    return {
      kind: "message" as const,
      externalId: String(c.conversationId ?? ""),
      productRef: c.referenceId ? String(c.referenceId) : null,
      productTitle: c.conversationTitle ? String(c.conversationTitle) : null,
      author: fromBuyer ? (l.senderUsername ?? null) : null,
      rating: null,
      body: strip(String(l.messageBody ?? "")).slice(0, 10000),
      postedAt: String(l.createdDate ?? c.createdDate ?? new Date().toISOString()),
      needsReply: fromBuyer,
      meta: { conversationId: c.conversationId, unread: c.unreadCount ?? 0 },
    };
  }).filter((x) => x.externalId);
}

async function ebayItems(f: FetchLike, cfg: ServerConfig, secret: string, scopes: string[], me: string): Promise<InboxItem[]> {
  const token = await ebayToken(f, cfg, secret, scopes);
  const xml = await trading(f, token, "GetFeedback", "<DetailLevel>ReturnAll</DetailLevel><FeedbackType>FeedbackReceivedAsSeller</FeedbackType><Pagination><EntriesPerPage>100</EntriesPerPage><PageNumber>1</PageNumber></Pagination>");
  const res = await f(`${MESSAGE}/conversation?conversation_type=FROM_MEMBERS&limit=50`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
  const msgs = res.ok ? ebayConversationItems(await res.json(), me) : [];
  return [...ebayFeedbackItems(xml), ...msgs];
}

// ---------------------------------------------------------------------------
// Etsy, WooCommerce
// ---------------------------------------------------------------------------

async function etsyItems(f: FetchLike, cfg: ServerConfig, shopId: string): Promise<InboxItem[]> {
  if (!cfg.commerce?.etsy) throw new InboxError("Etsy is not set up on this platform yet (Platform setup → Etsy).");
  const list = await etsyShopReviews(f, cfg.commerce.etsy, shopId);
  return list.map((r) => {
    const ts = r.create_timestamp ?? r.created_timestamp ?? 0;
    return {
      kind: "review" as const,
      externalId: String(r.transaction_id ?? `${r.listing_id}-${ts}`),
      productRef: r.listing_id ? String(r.listing_id) : null,
      productTitle: null,
      author: null,
      rating: typeof r.rating === "number" ? r.rating : null,
      body: (r.review ?? "").slice(0, 10000),
      postedAt: new Date(ts * 1000).toISOString(),
      needsReply: false,
      meta: r.listing_id ? { url: `https://www.etsy.com/listing/${r.listing_id}` } : {},
    };
  });
}

async function wooItems(f: FetchLike, secret: string): Promise<InboxItem[]> {
  const c = parseWooCreds(secret);
  const url = `${c.url}/wp-json/wc/v3/products/reviews?per_page=100&orderby=date_gmt&order=desc`;
  await assertPublicHost(url);
  const res = await f(url, { headers: { authorization: `Basic ${Buffer.from(`${c.key}:${c.secret}`).toString("base64")}`, accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
  if (res.status === 401 || res.status === 403) throw new InboxError("The shop did not allow reading reviews with this key.", true);
  if (!res.ok) throw new InboxError(`WooCommerce answered ${res.status}.`);
  const list = (await res.json()) as { id?: number; product_id?: number; product_name?: string; reviewer?: string; review?: string; rating?: number; date_created_gmt?: string; status?: string }[];
  return list.filter((r) => r.id && r.status !== "spam" && r.status !== "trash").map((r) => ({
    kind: "review" as const,
    externalId: String(r.id),
    productRef: r.product_id ? String(r.product_id) : null,
    productTitle: r.product_name ?? null,
    author: r.reviewer ?? null,
    rating: typeof r.rating === "number" ? r.rating : null,
    body: strip(r.review ?? "").slice(0, 10000),
    postedAt: r.date_created_gmt ? `${r.date_created_gmt}Z` : new Date().toISOString(),
    needsReply: typeof r.rating === "number" && r.rating <= 3,
    meta: { adminUrl: `${c.url}/wp-admin/edit-comments.php?comment_type=review` },
  }));
}

// ---------------------------------------------------------------------------
// Load, store, reply
// ---------------------------------------------------------------------------

interface Conn {
  id: string;
  company_id: string;
  workspace_id: string;
  provider_id: string;
  external_account_id: string | null;
  external_account_name: string | null;
  scopes: string[] | null;
}

async function secretOf(db: Queryable, cfg: ServerConfig, connectionId: string): Promise<string> {
  if (!cfg.tokenEncryptionKey) throw new InboxError("The server cannot read stored sign-ins.");
  const row = (await db.query<{ ciphertext: string }>(`select ciphertext from public.connection_secrets where connection_id = $1`, [connectionId])).rows[0];
  if (!row) throw new InboxError("This connection has no stored sign-in. Reconnect it in Connectors.", true);
  return decryptSecret(row.ciphertext, cfg.tokenEncryptionKey, connectionId);
}

export async function loadInbox(db: Queryable, cfg: ServerConfig, c: Conn, f: FetchLike = fetch): Promise<number> {
  let items: InboxItem[] = [];
  try {
    if (c.provider_id === "ebay") items = await ebayItems(f, cfg, await secretOf(db, cfg, c.id), c.scopes ?? [], (c.external_account_name ?? "").replace(/^eBay · /, ""));
    else if (c.provider_id === "etsy") items = await etsyItems(f, cfg, c.external_account_id ?? "");
    else if (c.provider_id === "woocommerce") items = await wooItems(f, await secretOf(db, cfg, c.id));
  } catch (e) {
    const msg = (e instanceof Error ? e.message : "The load failed.").slice(0, 500);
    await db.query(`insert into public.buyer_inbox_sync (connection_id, last_at, error) values ($1, now(), $2) on conflict (connection_id) do update set last_at = now(), error = excluded.error`, [c.id, msg]);
    return 0;
  }
  const seen = new Set<string>();
  items = items.filter((i) => { const k = `${i.kind}:${i.externalId.slice(0, 200)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const rows = items.map((i) => ({
    kind: i.kind, external_id: i.externalId.slice(0, 200), product_ref: i.productRef?.slice(0, 200) ?? null, product_title: i.productTitle?.slice(0, 300) ?? null,
    author: i.author?.slice(0, 200) ?? null, rating: i.rating, body: i.body.slice(0, 10000), posted_at: i.postedAt, needs_reply: i.needsReply, reply: i.reply?.slice(0, 5000) ?? null, meta: i.meta ?? {},
  }));
  if (rows.length) {
    await db.query(
      `insert into public.buyer_inbox (workspace_id, company_id, connection_id, channel, kind, external_id, product_ref, product_title, author, rating, body, posted_at, needs_reply, reply, meta)
       select $1, $2, $3, $4, x.kind, x.external_id, x.product_ref, x.product_title, x.author, x.rating, x.body, x.posted_at, x.needs_reply, x.reply, x.meta
         from jsonb_to_recordset($5::jsonb) as x(kind text, external_id text, product_ref text, product_title text, author text, rating numeric, body text, posted_at timestamptz, needs_reply boolean, reply text, meta jsonb)
       on conflict (connection_id, kind, external_id) do update set body = excluded.body, posted_at = excluded.posted_at, rating = excluded.rating,
         author = coalesce(excluded.author, public.buyer_inbox.author), product_title = coalesce(excluded.product_title, public.buyer_inbox.product_title),
         needs_reply = case when public.buyer_inbox.replied_at is not null and excluded.posted_at <= public.buyer_inbox.replied_at then false else excluded.needs_reply end,
         reply = coalesce(public.buyer_inbox.reply, excluded.reply), meta = excluded.meta`,
      [c.workspace_id, c.company_id, c.id, c.provider_id, JSON.stringify(rows)],
    );
  }
  await db.query(`insert into public.buyer_inbox_sync (connection_id, last_at, error) values ($1, now(), null) on conflict (connection_id) do update set last_at = now(), error = null`, [c.id]);
  return rows.length;
}

const CONN_SQL = `select c.id, c.company_id, c.workspace_id, c.provider_id, c.external_account_id, c.external_account_name, c.scopes
  from public.company_connections c left join public.buyer_inbox_sync s on s.connection_id = c.id
 where c.mode = 'live' and c.status <> 'disconnected' and c.provider_id = any($1::text[])`;

/** Maintenance: stores not loaded for 3 hours. */
export async function runInboxWork(db: Queryable, cfg: ServerConfig, deadline: number, f: FetchLike = fetch): Promise<number> {
  const due = (await db.query<Conn>(`${CONN_SQL} and (s.last_at is null or s.last_at < now() - make_interval(secs => $2)) order by s.last_at nulls first limit 10`, [[...INBOX_PROVIDERS], EVERY_SECONDS])).rows;
  let n = 0;
  for (const c of due) {
    if (Date.now() > deadline) break;
    n += await loadInbox(db, cfg, c, f);
  }
  return n;
}

/** "Check now" for one company. */
export async function refreshCompanyInbox(db: Queryable, cfg: ServerConfig, companyId: string, f: FetchLike = fetch): Promise<void> {
  for (const c of (await db.query<Conn>(`${CONN_SQL} and c.company_id = $2`, [[...INBOX_PROVIDERS], companyId])).rows) await loadInbox(db, cfg, c, f);
}

/** Sends the seller's reply where the marketplace allows it (eBay messages and feedback). */
export async function sendReply(db: Queryable, cfg: ServerConfig, companyId: string, id: string, text: string, f: FetchLike = fetch): Promise<void> {
  const row = (await db.query<{ connection_id: string; channel: string; kind: string; meta: Record<string, unknown>; scopes: string[] | null }>(
    `select b.connection_id, b.channel, b.kind, b.meta, c.scopes from public.buyer_inbox b join public.company_connections c on c.id = b.connection_id where b.id = $1 and b.company_id = $2`,
    [id, companyId],
  )).rows[0];
  if (!row) throw new InboxError("Not found.");
  if (row.channel !== "ebay") throw new InboxError("This marketplace takes replies only on its own site.");
  const token = await ebayToken(f, cfg, await secretOf(db, cfg, row.connection_id), row.scopes ?? []);
  if (row.kind === "message") {
    const res = await f(`${MESSAGE}/send_message`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ conversationId: String(row.meta.conversationId ?? ""), messageText: text.slice(0, 2000) }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new InboxError(`eBay did not send the message (${res.status}).`);
  } else {
    await trading(f, token, "RespondToFeedback", `<FeedbackID>${xmlText(String(row.meta.feedbackId ?? ""))}</FeedbackID><ItemID>${xmlText(String(row.meta.itemId ?? ""))}</ItemID><TransactionID>${xmlText(String(row.meta.transactionId ?? ""))}</TransactionID><TargetUserID>${xmlText(String(row.meta.user ?? ""))}</TargetUserID><ResponseType>Reply</ResponseType><ResponseText>${xmlText(text.slice(0, 80))}</ResponseText>`);
  }
  await db.query(`update public.buyer_inbox set reply = $3, replied_at = now(), needs_reply = false, draft = null where id = $1 and company_id = $2`, [id, companyId, text.slice(0, 5000)]);
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export interface InboxRow {
  id: string;
  connectionId: string;
  channel: string;
  store: string;
  kind: "review" | "feedback" | "message";
  productRef: string | null;
  productTitle: string | null;
  author: string | null;
  rating: number | null;
  body: string;
  postedAt: string;
  needsReply: boolean;
  reply: string | null;
  repliedAt: string | null;
  draft: string | null;
  meta: Record<string, unknown>;
}

export interface InboxStore {
  connectionId: string;
  channel: string;
  name: string;
  lastAt: string | null;
  error: string | null;
  needsReconnect: boolean;
}

export async function listInbox(db: Queryable, companyId: string, q: { kind?: string; store?: string; open?: boolean }): Promise<{ rows: InboxRow[]; stores: InboxStore[]; open: number }> {
  const stores = (await db.query<{ id: string; provider_id: string; external_account_name: string | null; scopes: string[] | null; last_at: string | null; error: string | null }>(
    `select c.id, c.provider_id, c.external_account_name, c.scopes, s.last_at, s.error
       from public.company_connections c left join public.buyer_inbox_sync s on s.connection_id = c.id
      where c.company_id = $1 and c.mode = 'live' and c.status <> 'disconnected' and c.provider_id = any($2::text[]) order by c.provider_id, c.created_at`,
    [companyId, [...INBOX_PROVIDERS]],
  )).rows.map((c) => ({
    connectionId: c.id, channel: c.provider_id, name: c.external_account_name ?? c.provider_id, lastAt: c.last_at, error: c.error,
    needsReconnect: c.provider_id === "ebay" && !EBAY_INBOX_SCOPES.every((s) => (c.scopes ?? []).includes(s)),
  }));
  const where = ["b.company_id = $1"];
  const args: unknown[] = [companyId];
  if (q.kind === "review" || q.kind === "feedback" || q.kind === "message") { args.push(q.kind); where.push(`b.kind = $${args.length}`); }
  if (q.store && stores.some((s) => s.connectionId === q.store)) { args.push(q.store); where.push(`b.connection_id = $${args.length}`); }
  if (q.open) where.push("b.needs_reply");
  const rows = (await db.query<{ id: string; connection_id: string; channel: string; kind: InboxRow["kind"]; product_ref: string | null; product_title: string | null; author: string | null; rating: string | null; body: string; posted_at: string; needs_reply: boolean; reply: string | null; replied_at: string | null; draft: string | null; meta: Record<string, unknown> }>(
    `select b.id, b.connection_id, b.channel, b.kind, b.product_ref, b.product_title, b.author, b.rating, b.body, b.posted_at, b.needs_reply, b.reply, b.replied_at, b.draft, b.meta
       from public.buyer_inbox b where ${where.join(" and ")} order by b.needs_reply desc, b.posted_at desc limit 300`,
    args,
  )).rows;
  const open = Number((await db.query<{ n: string }>(`select count(*) as n from public.buyer_inbox where company_id = $1 and needs_reply`, [companyId])).rows[0]?.n ?? 0);
  const name = new Map(stores.map((s) => [s.connectionId, s.name]));
  return {
    stores,
    open,
    rows: rows.map((r) => ({
      id: r.id, connectionId: r.connection_id, channel: r.channel, store: name.get(r.connection_id) ?? r.channel, kind: r.kind, productRef: r.product_ref, productTitle: r.product_title,
      author: r.author, rating: r.rating == null ? null : Number(r.rating), body: r.body, postedAt: new Date(r.posted_at).toISOString(), needsReply: r.needs_reply,
      reply: r.reply, repliedAt: r.replied_at ? new Date(r.replied_at).toISOString() : null, draft: r.draft, meta: r.meta ?? {},
    })),
  };
}
