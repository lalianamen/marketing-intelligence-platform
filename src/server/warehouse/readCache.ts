import "server-only";
import { unstable_cache } from "next/cache";
import type { Queryable } from "../db";
import type { Warehouse, WarehouseProvider } from "./types";

// Pages read the same warehouse numbers on every reload, and each BigQuery query costs seconds
// (a job is created, then polled). The numbers only change when new data is loaded, so reads are
// remembered per company under a "data version": the time of the company's last finished load and
// the state of its connections. A new load, a disconnect or a data delete changes the version, and
// the next page view reads fresh numbers. Kept in two places: the server instance's memory (a warm
// instance answers at once) and Next's data cache, shared by all instances and kept between
// deployments. The second one matters most: with few visitors nearly every visit meets a fresh
// instance with an empty memory. Both are dropped after a while as a safety net.

const READS = new Set(["queryDaily", "queryCampaigns", "rawValues", "rawDailySum", "rawGroupSums", "queryRawPage"]);
const MAX_ENTRIES = 400;
const TTL_MS = 30 * 60 * 1000;
const SHARED_TTL_S = 24 * 60 * 60;

/** Keeps an answer outside this server instance. The key names the company and its data version. */
export type SharedCache = (key: string, load: () => Promise<unknown>) => Promise<unknown>;

// JSON turns a missing answer into nothing at all, so the value travels in a wrapper.
const nextDataCache: SharedCache = async (key, load) =>
  (await unstable_cache(async () => ({ value: await load() }), ["warehouse-read", key], { revalidate: SHARED_TTL_S })()).value;

const store = new Map<string, { at: number; value: Promise<unknown> }>();

function remember(key: string, load: () => Promise<unknown>): Promise<unknown> {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) {
    store.delete(key); // move to the end (most recent)
    store.set(key, hit);
    return hit.value;
  }
  const value = load();
  store.set(key, { at: Date.now(), value });
  value.catch(() => store.delete(key)); // a failed read is not remembered
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
  return value;
}

/** Data version of a company: changes whenever its warehouse data can have changed. */
export async function companyDataVersion(db: Queryable, companyId: string): Promise<string> {
  const r = await db.query<{ v: string | null }>(
    `select concat_ws('|',
        (select max(finished_at)::text from public.sync_runs where company_id = $1 and finished_at is not null),
        (select count(*)::text from public.sync_runs where company_id = $1 and status in ('queued', 'running')),
        (select string_agg(id::text || ':' || status || ':' || coalesce(updated_at::text, ''), ',' order by id)
           from public.company_connections where company_id = $1),
        (select status || ':' || coalesce(updated_at::text, '') from public.analytics_resources where company_id = $1),
        -- data deleted, restarted or cleared (each writes an audit entry)
        (select max(created_at)::text from public.audit_logs where company_id = $1)) as v`,
    [companyId],
  );
  return r.rows[0]?.v ?? "";
}

/** The same warehouse, with its read methods remembered under the given company data version. */
export function withReadCache(wh: Warehouse, scope: string, shared?: SharedCache): Warehouse {
  return new Proxy(wh, {
    get(target, prop, receiver) {
      const orig = Reflect.get(target, prop, receiver);
      if (typeof prop !== "string" || !READS.has(prop) || typeof orig !== "function") return orig;
      return (...args: unknown[]) => {
        const key = `${scope}\u001f${prop}\u001f${JSON.stringify(args)}`;
        const read = () => (orig as (...a: unknown[]) => Promise<unknown>).apply(target, args);
        return remember(key, () => (shared ? shared(key, read) : read()));
      };
    },
  });
}

/** getWarehouse for one company's page view: reads remembered until the company's data changes. */
export async function cachedWarehouseFor(
  db: Queryable,
  companyId: string,
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>,
): Promise<(p: WarehouseProvider) => Promise<Warehouse>> {
  const version = await companyDataVersion(db, companyId);
  const scope = `${companyId}\u001f${version}`;
  return async (p) => withReadCache(await getWarehouse(p), scope, nextDataCache);
}

export function clearReadCache(): void {
  store.clear();
}
