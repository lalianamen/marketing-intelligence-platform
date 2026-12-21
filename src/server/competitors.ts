import type { Queryable } from "./db";
import type { ServerConfig } from "./config";
import type { FetchLike } from "./studio/http";
import { ebayAppToken } from "./connectors/ebay";
import { dfsCall } from "./rank/dataforseo";
import { readRankKey } from "./rank/tracker";
import { snapshot, type SearchHit } from "../lib/competitors";

// Competitor watch, once a day per search:
//   eBay   - Browse API search with the platform's eBay app (public data, no seller sign-in), live.
//   Amazon - DataForSEO Merchant API (the company's own DataForSEO key, same as Google positions):
//            a task is posted, its result collected on a later run (usually minutes).
// No "server-only": the maintenance run imports this too.

const EBAY_SEARCH = "https://api.ebay.com/buy/browse/v1/item_summary/search";
const DAY_MS = 20 * 3600 * 1000;

export class WatchError extends Error {}

export async function ebaySearch(f: FetchLike, app: { appId: string; certId: string; ruName: string }, q: string, marketplace = "EBAY_US"): Promise<SearchHit[]> {
  const token = await ebayAppToken(f, app);
  const res = await f(`${EBAY_SEARCH}?${new URLSearchParams({ q, limit: "50" })}`, {
    headers: { authorization: `Bearer ${token}`, "X-EBAY-C-MARKETPLACE-ID": marketplace },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new WatchError(`eBay search did not answer (${res.status}).`);
  const j = (await res.json()) as { itemSummaries?: { itemId?: string; legacyItemId?: string; title?: string; price?: { value?: string; currency?: string }; seller?: { username?: string }; itemWebUrl?: string }[] };
  return (j.itemSummaries ?? []).map((x, i) => ({
    rank: i + 1,
    id: x.legacyItemId || x.itemId || "",
    title: (x.title ?? "").slice(0, 200),
    price: x.price?.value ? Number(x.price.value) : null,
    currency: x.price?.currency ?? null,
    seller: x.seller?.username ?? null,
    url: x.itemWebUrl ?? null,
  }));
}

export function amazonHits(items: Record<string, unknown>[]): SearchHit[] {
  let n = 0;
  return items
    .filter((x) => x.type === "amazon_serp" || x.type === "amazon_paid")
    .map((x) => ({
      rank: ++n,
      id: String(x.data_asin ?? ""),
      title: String(x.title ?? "").slice(0, 200),
      price: typeof x.price_from === "number" ? x.price_from : null,
      currency: typeof x.currency === "string" ? x.currency : null,
      seller: null,
      url: typeof x.url === "string" ? x.url : null,
    }));
}

async function store(db: Queryable, w: { id: string; company_id: string; own_ref: string | null }, hits: SearchHit[]): Promise<void> {
  const s = snapshot(hits, w.own_ref);
  await db.query(
    `insert into public.competitor_snapshots (watch_id, company_id, position, own_price, min_price, median_price, currency, results)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [w.id, w.company_id, s.position, s.ownPrice, s.minPrice, s.medianPrice, s.currency && /^[A-Z]{3}$/.test(s.currency) ? s.currency : null, JSON.stringify(s.top)],
  );
  await db.query(`update public.competitor_watches set last_checked_at = now(), pending_task = null, error = null where id = $1`, [w.id]);
}

interface WatchRow {
  id: string;
  company_id: string;
  channel: "ebay" | "amazon";
  query: string;
  own_ref: string | null;
  pending_task: string | null;
}

/** One watch: eBay now; Amazon posts a task or collects the posted one. */
export async function checkWatch(db: Queryable, cfg: ServerConfig, w: WatchRow, f: FetchLike = fetch): Promise<"done" | "waiting"> {
  try {
    if (w.channel === "ebay") {
      if (!cfg.commerce?.ebay) throw new WatchError("eBay is not set up on this platform yet (Platform setup → eBay).");
      await store(db, w, await ebaySearch(f, cfg.commerce.ebay, w.query));
      return "done";
    }
    const key = cfg.tokenEncryptionKey ? await readRankKey(db, cfg.tokenEncryptionKey, w.company_id) : null;
    if (!key) throw new WatchError("Amazon needs a DataForSEO key: add it on the Google positions page (Dashboard → map → position settings).");
    if (w.pending_task) {
      const j = await dfsCall(f, key, "GET", `/merchant/amazon/products/task_get/advanced/${encodeURIComponent(w.pending_task)}`).catch((e) => {
        // 40602 / 40601: the task is still in the queue.
        if (/in queue|40601|40602|Task Handed/i.test(String((e as Error).message))) return null;
        throw e;
      });
      const task = (j?.tasks as Record<string, unknown>[] | undefined)?.[0];
      const result = (task?.result as Record<string, unknown>[] | undefined)?.[0];
      if (!result) return "waiting";
      await store(db, w, amazonHits((result.items as Record<string, unknown>[] | undefined) ?? []));
      return "done";
    }
    const j = await dfsCall(f, key, "POST", "/merchant/amazon/products/task_post", [{ keyword: w.query, location_code: 2840, language_code: "en_US", depth: 100, tag: w.id }]);
    const id = (j.tasks as { id?: string }[] | undefined)?.[0]?.id;
    if (!id) throw new WatchError("DataForSEO did not take the Amazon search.");
    await db.query(`update public.competitor_watches set pending_task = $2, error = null where id = $1`, [w.id, id.slice(0, 100)]);
    return "waiting";
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 500) : "The check failed.";
    await db.query(`update public.competitor_watches set error = $2, last_checked_at = now() where id = $1`, [w.id, msg]);
    return "done";
  }
}

/** Maintenance: due watches (not checked for a day) and Amazon tasks waiting to be collected. */
export async function runCompetitorWork(db: Queryable, cfg: ServerConfig, deadline: number, f: FetchLike = fetch): Promise<number> {
  const due = (await db.query<WatchRow>(
    `select id, company_id, channel, query, own_ref, pending_task from public.competitor_watches
      where pending_task is not null or last_checked_at is null or last_checked_at < now() - make_interval(secs => $1)
      order by last_checked_at nulls first limit 40`,
    [DAY_MS / 1000],
  )).rows;
  let n = 0;
  for (const w of due) {
    if (Date.now() > deadline) break;
    await checkWatch(db, cfg, w, f);
    n++;
  }
  return n;
}

export interface WatchView {
  id: string;
  channel: "ebay" | "amazon";
  query: string;
  ownRef: string | null;
  productId: string | null;
  productTitle: string | null;
  lastCheckedAt: string | null;
  waiting: boolean;
  error: string | null;
  latest: { position: number | null; ownPrice: number | null; minPrice: number | null; medianPrice: number | null; currency: string | null; top: SearchHit[]; at: string } | null;
  /** Positions of the last checks, oldest first (null = not in the results). */
  history: (number | null)[];
}

export async function listWatches(db: Queryable, companyId: string): Promise<WatchView[]> {
  const r = await db.query<{
    id: string; channel: "ebay" | "amazon"; query: string; own_ref: string | null; product_id: string | null; title: string | null; last_checked_at: Date | null; pending_task: string | null; error: string | null;
    snaps: { position: number | null; own_price: string | null; min_price: string | null; median_price: string | null; currency: string | null; results: SearchHit[]; taken_at: string }[] | null;
  }>(
    `select w.id, w.channel, w.query, w.own_ref, w.product_id, p.title, w.last_checked_at, w.pending_task, w.error,
            (select jsonb_agg(s order by s.taken_at desc) from (
               select position, own_price, min_price, median_price, currency, results, taken_at from public.competitor_snapshots
                where watch_id = w.id order by taken_at desc limit 14) s) as snaps
       from public.competitor_watches w left join public.catalog_products p on p.id = w.product_id
      where w.company_id = $1 order by w.created_at`,
    [companyId],
  );
  const num = (v: string | number | null) => (v === null ? null : Number(v));
  return r.rows.map((x) => {
    const s = x.snaps ?? [];
    const l = s[0];
    return {
      id: x.id,
      channel: x.channel,
      query: x.query,
      ownRef: x.own_ref,
      productId: x.product_id,
      productTitle: x.title,
      lastCheckedAt: x.last_checked_at ? new Date(x.last_checked_at).toISOString() : null,
      waiting: Boolean(x.pending_task) || (!x.last_checked_at && !x.error),
      error: x.error,
      latest: l ? { position: l.position, ownPrice: num(l.own_price), minPrice: num(l.min_price), medianPrice: num(l.median_price), currency: l.currency, top: l.results ?? [], at: l.taken_at } : null,
      history: [...s].reverse().map((y) => y.position),
    };
  });
}
