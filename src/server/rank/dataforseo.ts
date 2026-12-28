import type { FetchLike } from "../studio/http";

// DataForSEO SERP API (Google organic), standard queue: tasks are posted in batches of up to
// 100 and collected later (about 5 minutes on average, at most 45). Billed per SERP page of 10
// results at post time; collecting is free. Docs: https://docs.dataforseo.com/v3/serp/google/organic/overview/

const API = "https://api.dataforseo.com/v3";

export interface DfsKey {
  login: string;
  password: string;
}

export interface RankTask {
  keyword: string;
  lat: number;
  lng: number;
  /** A whole area instead of a point: { location_code: 2840 } or { location_name: "California,United States" }. */
  area?: { location_code: number } | { location_name: string } | null;
  depth: number;
  /** Google's interface and results language: en, es, ru. */
  language?: string;
  /** Ours: comes back with the task, so a result can be matched to its row. */
  tag: string;
}

export interface PostedTask {
  tag: string;
  id: string | null;
  error: string | null;
}

export type TaskOutcome =
  | { state: "waiting" }
  | { state: "failed"; error: string }
  | { state: "done"; items: SerpItem[] };

export interface SerpItem {
  type: string;
  rank_group?: number;
  domain?: string | null;
  url?: string | null;
  title?: string | null;
  description?: string | null;
  /** local_pack items carry the business on Google Maps. */
  cid?: string | null;
}

export class DfsError extends Error {
  constructor(
    message: string,
    readonly auth = false,
  ) {
    super(message);
  }
}

const auth = (k: DfsKey) => `Basic ${Buffer.from(`${k.login}:${k.password}`).toString("base64")}`;

export async function dfsCall(f: FetchLike, key: DfsKey, method: "GET" | "POST", path: string, body?: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await f(`${API}${path}`, {
      method,
      headers: { authorization: auth(key), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new DfsError(`Could not reach DataForSEO (${e instanceof Error ? e.message.slice(0, 80) : "network error"}).`);
  }
  if (res.status === 401 || res.status === 403) throw new DfsError("DataForSEO did not accept the login and API password.", true);
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // keep {}
  }
  const code = Number(json.status_code ?? 0);
  if (!res.ok || (code && code !== 20000)) {
    const msg = String(json.status_message ?? `HTTP ${res.status}`).slice(0, 200);
    throw new DfsError(`DataForSEO: ${msg}`, code === 40100 || code === 40101 || code === 40104);
  }
  return json;
}

/** The account's balance in USD; also proves the login and API password. */
export async function dfsBalance(key: DfsKey, f: FetchLike = fetch): Promise<number> {
  const json = await dfsCall(f, key, "GET", "/appendix/user_data");
  const task = (json.tasks as Record<string, unknown>[] | undefined)?.[0];
  const result = (task?.result as Record<string, unknown>[] | undefined)?.[0];
  const money = result?.money as { balance?: number } | undefined;
  return Number(money?.balance ?? 0);
}

/** "lat,lng,radius": Google is asked as if from that point (radius in DataForSEO's units, 200 = the docs' example). */
export function coordinate(lat: number, lng: number): string {
  return `${lat.toFixed(7)},${lng.toFixed(7)},200`;
}

/** Post up to 100 tasks per call. Each task's id, or why it was refused. */
export async function dfsPostTasks(key: DfsKey, tasks: RankTask[], f: FetchLike = fetch): Promise<PostedTask[]> {
  const out: PostedTask[] = [];
  for (let i = 0; i < tasks.length; i += 100) {
    const batch = tasks.slice(i, i + 100);
    const json = await dfsCall(
      f,
      key,
      "POST",
      "/serp/google/organic/task_post",
      batch.map((t) => ({ keyword: t.keyword, ...(t.area ?? { location_coordinate: coordinate(t.lat, t.lng) }), language_code: t.language ?? "en", device: "desktop", depth: t.depth, tag: t.tag })),
    );
    const got = (json.tasks as Record<string, unknown>[] | undefined) ?? [];
    for (const [j, t] of batch.entries()) {
      const r = got.find((x) => (x.data as { tag?: string } | undefined)?.tag === t.tag) ?? got[j];
      const ok = r && Number(r.status_code) === 20100;
      out.push({ tag: t.tag, id: ok ? String(r.id) : null, error: ok ? null : String(r?.status_message ?? "not accepted").slice(0, 200) });
    }
  }
  return out;
}

/** Ids of finished tasks not collected yet (up to 1000; the list is limited to 20 calls a minute). */
export async function dfsReadyTasks(key: DfsKey, f: FetchLike = fetch): Promise<Set<string>> {
  const json = await dfsCall(f, key, "GET", "/serp/google/organic/tasks_ready");
  const out = new Set<string>();
  for (const task of (json.tasks as Record<string, unknown>[] | undefined) ?? []) {
    for (const r of (task.result as { id?: string }[] | null | undefined) ?? []) if (r?.id) out.add(String(r.id));
  }
  return out;
}

/** One posted task: still in the queue, failed, or its results. */
export async function dfsGetTask(key: DfsKey, id: string, f: FetchLike = fetch): Promise<TaskOutcome> {
  if (!/^[0-9a-f-]{10,64}$/i.test(id)) return { state: "failed", error: "bad task id" };
  const json = await dfsCall(f, key, "GET", `/serp/google/organic/task_get/regular/${id}`);
  const task = (json.tasks as Record<string, unknown>[] | undefined)?.[0];
  const code = Number(task?.status_code ?? 0);
  // 40601 Task Handed, 40602 Task in Queue: not ready yet.
  if (code === 40601 || code === 40602) return { state: "waiting" };
  if (code !== 20000) return { state: "failed", error: String(task?.status_message ?? "failed").slice(0, 200) };
  const result = (task?.result as { items?: SerpItem[] }[] | undefined)?.[0];
  return { state: "done", items: result?.items ?? [] };
}

/** One search answered at once (dearer than the queue). `cost`: what DataForSEO took for it, in USD. */
export async function dfsLiveSearch(key: DfsKey, q: { keyword: string; language: string; depth: number }, f: FetchLike = fetch): Promise<{ items: SerpItem[]; cost: number }> {
  const json = await dfsCall(f, key, "POST", "/serp/google/organic/live/regular", [{ keyword: q.keyword, location_code: 2840, language_code: q.language, device: "desktop", depth: q.depth }]);
  const task = (json.tasks as Record<string, unknown>[] | undefined)?.[0];
  const code = Number(task?.status_code ?? 0);
  // 40102: Google found nothing. Not an error for the person.
  if (code === 40102) return { items: [], cost: Number(json.cost ?? 0) };
  if (code !== 20000) throw new DfsError(`DataForSEO: ${String(task?.status_message ?? "no answer").slice(0, 200)}`);
  const result = (task?.result as { items?: SerpItem[] | null }[] | null | undefined)?.[0];
  return { items: result?.items ?? [], cost: Number(json.cost ?? 0) };
}

const host = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0]!
    .trim();

/** Does this result belong to the site (the domain itself or a subdomain)? */
export function isOurs(itemDomain: string | null | undefined, domain: string): boolean {
  const d = host(domain);
  const h = host(itemDomain);
  return Boolean(d && h && (h === d || h.endsWith(`.${d}`)));
}

/**
 * Where the site stands: first organic result of the domain (1 = top), and its place in the
 * Google Maps block on the results page (matched by domain or business name). null = not found.
 */
export function findPositions(items: SerpItem[], domain: string, businessName = ""): { position: number | null; url: string | null; localPosition: number | null } {
  const organic = items.filter((i) => i.type === "organic").sort((a, b) => (a.rank_group ?? 0) - (b.rank_group ?? 0));
  const hit = organic.find((i) => isOurs(i.domain ?? i.url, domain));
  const name = businessName.trim().toLowerCase();
  const local = items
    .filter((i) => i.type === "local_pack")
    .sort((a, b) => (a.rank_group ?? 0) - (b.rank_group ?? 0))
    .find((i) => isOurs(i.domain ?? i.url, domain) || (name.length >= 3 && (i.title ?? "").toLowerCase().includes(name)));
  return { position: hit?.rank_group ?? null, url: hit?.url ?? null, localPosition: local?.rank_group ?? null };
}
