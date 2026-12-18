import type { Queryable } from "../db";
import { requireCompanyAccess } from "../auth/authz";
import { decryptSecret, encryptSecret } from "../crypto";
import type { FetchLike } from "../studio/http";
import { dfsGetTask, dfsPostTasks, dfsReadyTasks, findPositions, type DfsKey } from "./dataforseo";
import { areaLocation, milesBetween, type RankPlace } from "../../lib/rankPlaces";
import { keywordLang, keywordText } from "../../lib/rankLang";

// Google positions by city or ZIP: settings per company (with the company's own DataForSEO
// account: the company pays for its checks, not the platform), posting due checks and
// collecting the results. Called by the job runner (hourly) and by "Check now"; pages only read
// the stored rows.

export interface RankTracker {
  companyId: string;
  mode: "cities" | "zips";
  places: RankPlace[];
  keywords: string[];
  domain: string;
  businessName: string;
  depth: number;
  everyDays: number;
  enabled: boolean;
  nextRunAt: string | null;
  lastPostedAt: string | null;
  provider: "dataforseo";
  /** The company's API login; the secret is never read back to pages. */
  apiLogin: string | null;
  keySaved: boolean;
  keyCheckResult: string | null;
}

/** The tables arrive with a migration; before it is applied, rank tracking simply looks unset. */
const missing = (e: unknown) => (e as { code?: string } | null)?.code === "42P01";

export async function getTracker(db: Queryable, companyId: string): Promise<RankTracker | null> {
  try {
    const r = await db.query<{
      company_id: string; mode: "cities" | "zips"; places: RankPlace[]; keywords: string[]; domain: string; business_name: string;
      depth: number; every_days: number; enabled: boolean; next_run_at: Date | null; last_posted_at: Date | null;
      provider: "dataforseo"; api_login: string | null; has_key: boolean; key_check_result: string | null;
    }>(
      `select company_id, mode, places, keywords, domain, business_name, depth, every_days, enabled, next_run_at, last_posted_at,
              provider, api_login, api_secret_ciphertext is not null as has_key, key_check_result
         from public.rank_trackers where company_id = $1`,
      [companyId],
    );
    const x = r.rows[0];
    if (!x) return null;
    return {
      companyId: x.company_id, mode: x.mode, places: x.places, keywords: x.keywords, domain: x.domain, businessName: x.business_name,
      depth: x.depth, everyDays: x.every_days, enabled: x.enabled,
      nextRunAt: x.next_run_at ? new Date(x.next_run_at).toISOString() : null,
      lastPostedAt: x.last_posted_at ? new Date(x.last_posted_at).toISOString() : null,
      provider: x.provider, apiLogin: x.api_login, keySaved: x.has_key, keyCheckResult: x.key_check_result,
    };
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

export async function saveTracker(
  db: Queryable,
  userId: string,
  companyId: string,
  t: Pick<RankTracker, "mode" | "places" | "keywords" | "domain" | "businessName" | "depth" | "everyDays" | "enabled">,
): Promise<void> {
  await requireCompanyAccess(db, userId, companyId, "manage");
  await db.query(
    `insert into public.rank_trackers (company_id, workspace_id, mode, places, keywords, domain, business_name, depth, every_days, enabled, next_run_at, updated_by)
     select c.id, c.workspace_id, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, case when $9 then now() end, $10 from public.companies c where c.id = $1
     on conflict (company_id) do update set mode = excluded.mode, places = excluded.places, keywords = excluded.keywords, domain = excluded.domain,
       business_name = excluded.business_name, depth = excluded.depth, every_days = excluded.every_days, enabled = excluded.enabled,
       next_run_at = case when not excluded.enabled then null
                          when rank_trackers.next_run_at is null or rank_trackers.last_posted_at is null then now()
                          else rank_trackers.last_posted_at + make_interval(days => excluded.every_days) end,
       updated_by = excluded.updated_by, updated_at = now()`,
    [companyId, t.mode, JSON.stringify(t.places), t.keywords, t.domain, t.businessName, t.depth, t.everyDays, t.enabled, userId],
  );
}

/** "Check now": due at once (posted by the next run of the job runner, or right away by the caller). */
export async function checkNow(db: Queryable, userId: string, companyId: string): Promise<void> {
  await requireCompanyAccess(db, userId, companyId, "manage");
  await db.query(`update public.rank_trackers set next_run_at = now() where company_id = $1 and enabled`, [companyId]);
}

export const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "Washington, D.C.",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana",
  ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska",
  NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio",
  OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas",
  UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
const ABBR = Object.fromEntries(Object.entries(STATES).map(([a, n]) => [n.toLowerCase(), a]));

/** A typed US city ("Glendale, CA" / "Glendale, California") at its centre, or null when unknown. */
export async function resolveCity(city: string, state: string): Promise<RankPlace | null> {
  // Loaded here, not at the top: the job runner imports this file outside React server code.
  const { placeOf } = await import("../geo/places");
  const st = state.trim();
  const full = STATES[st.toUpperCase()] ?? st;
  const at = placeOf("United States", full, city);
  if (!at || at.precision !== "city") return null;
  const ab = STATES[st.toUpperCase()] ? st.toUpperCase() : (ABBR[full.toLowerCase()] ?? st);
  const label = ab ? `${city.trim()}, ${ab}` : city.trim();
  return { key: `city:${city.trim().toLowerCase()}|${ab.toLowerCase()}`, label, lat: at.lat, lng: at.lng };
}

let zips: Record<string, [string, string, number, number]> | null = null;
/** A US ZIP code at its centre ("90012 · Los Angeles, CA"), or null when unknown. */
export async function resolveZip(zip: string): Promise<RankPlace | null> {
  if (!zips) zips = (await import("../geo/uszip.json")).default as unknown as Record<string, [string, string, number, number]>;
  const z = zips[zip];
  if (!z) return null;
  return { key: `zip:${zip}`, label: `${zip} · ${z[0]}, ${z[1]}`, lat: z[2], lng: z[3] };
}

/** All ZIP codes whose centre is within `miles` of the given ZIP, nearest first (the ZIP itself first). */
export async function zipsWithin(zip: string, miles: number, limit = 200): Promise<{ center: RankPlace | null; places: RankPlace[]; total: number }> {
  const center = await resolveZip(zip);
  if (!center || !(miles > 0)) return { center, places: center ? [center] : [], total: center ? 1 : 0 };
  const near: [number, RankPlace][] = [];
  for (const [z, v] of Object.entries(zips!)) {
    if (Math.abs(v[2] - center.lat) > miles / 60 || Math.abs(v[3] - center.lng) > miles / 40) continue;
    const d = milesBetween(center.lat, center.lng, v[2], v[3]);
    if (d <= miles) near.push([z === zip ? -1 : d, { key: `zip:${z}`, label: `${z} · ${v[0]}, ${v[1]}`, lat: v[2], lng: v[3] }]);
  }
  near.sort((a, b) => a[0] - b[0]);
  return { center, places: near.slice(0, limit).map((x) => x[1]), total: near.length };
}

const keyAad = (companyId: string) => `rank-key:${companyId}`;

/** Save the company's own DataForSEO login + API password (checked by the caller first). An empty secret keeps the saved one. */
export async function saveRankKey(
  db: Queryable,
  encKey: string,
  userId: string,
  companyId: string,
  login: string,
  secret: string | null,
  check: { ok: boolean; message: string },
): Promise<void> {
  await requireCompanyAccess(db, userId, companyId, "manage");
  const result = `${check.ok ? "ok" : "fail"}: ${check.message}`.slice(0, 500);
  await db.query(
    `insert into public.rank_trackers (company_id, workspace_id, enabled, api_login, api_secret_ciphertext, key_checked_at, key_check_result, updated_by)
     select c.id, c.workspace_id, false, $2, $3, now(), $4, $5 from public.companies c where c.id = $1
     on conflict (company_id) do update set api_login = excluded.api_login,
       api_secret_ciphertext = coalesce(excluded.api_secret_ciphertext, rank_trackers.api_secret_ciphertext),
       key_checked_at = now(), key_check_result = excluded.key_check_result, updated_by = excluded.updated_by, updated_at = now()`,
    [companyId, login, secret ? encryptSecret(secret, encKey, keyAad(companyId)) : null, result, userId],
  );
}

export async function removeRankKey(db: Queryable, userId: string, companyId: string): Promise<void> {
  await requireCompanyAccess(db, userId, companyId, "manage");
  await db.query(`update public.rank_trackers set api_login = null, api_secret_ciphertext = null, key_checked_at = null, key_check_result = null where company_id = $1`, [companyId]);
}

/** The company's saved key (server only), or null. */
export async function readRankKey(db: Queryable, encKey: string, companyId: string): Promise<DfsKey | null> {
  const r = await db.query<{ api_login: string | null; api_secret_ciphertext: string | null }>(
    `select api_login, api_secret_ciphertext from public.rank_trackers where company_id = $1`,
    [companyId],
  );
  const x = r.rows[0];
  if (!x?.api_login || !x.api_secret_ciphertext) return null;
  try {
    return { login: x.api_login, password: decryptSecret(x.api_secret_ciphertext, encKey, keyAad(companyId)) };
  } catch {
    return null;
  }
}

export interface RankWorkSummary {
  posted: number;
  collected: number;
  failed: number;
}

/**
 * Post the checks of every tracker that is due (one row per query × place × day) and collect
 * results of posted checks, within the time budget. Safe to run concurrently: a tracker is
 * claimed by moving its next_run_at forward before posting.
 */
export async function runRankWork(db: Queryable, encKey: string | undefined, deadline: number, f: FetchLike = fetch): Promise<RankWorkSummary> {
  const sum: RankWorkSummary = { posted: 0, collected: 0, failed: 0 };
  if (!encKey) return sum;
  const keys = new Map<string, DfsKey | null>();
  const keyFor = async (companyId: string) => {
    if (!keys.has(companyId)) keys.set(companyId, await readRankKey(db, encKey, companyId));
    return keys.get(companyId)!;
  };
  try {
    // 1) Due trackers: claim, then post.
    const due = (
      await db.query<{ company_id: string; places: RankPlace[]; keywords: string[]; depth: number; every_days: number }>(
        `update public.rank_trackers set next_run_at = now() + make_interval(days => every_days), last_posted_at = now()
          where company_id in (select company_id from public.rank_trackers where enabled and api_secret_ciphertext is not null and next_run_at <= now()
                                and jsonb_array_length(places) > 0 and cardinality(keywords) > 0 limit 5 for update skip locked)
          returning company_id, places, keywords, depth, every_days`,
      )
    ).rows;
    for (const t of due) {
      if (Date.now() > deadline) break;
      const key = await keyFor(t.company_id);
      if (!key) continue;
      const day = new Date().toISOString().slice(0, 10);
      const tasks = t.keywords.flatMap((k) => t.places.map((p) => ({ keyword: k, place: p })));
      const ins = await db.query<{ id: string; keyword: string; place_key: string; lat: number; lng: number }>(
        `insert into public.rank_checks (company_id, checked_on, keyword, place_key, place_label, lat, lng, depth)
         select $1, $2::date, x.keyword, x.place_key, x.place_label, x.lat, x.lng, $3
           from jsonb_to_recordset($4::jsonb) as x(keyword text, place_key text, place_label text, lat float8, lng float8)
         on conflict (company_id, checked_on, keyword, place_key) do nothing
         returning id::text, keyword, place_key, lat, lng`,
        [t.company_id, day, t.depth, JSON.stringify(tasks.map((x) => ({ keyword: x.keyword, place_key: x.place.key, place_label: x.place.label, lat: x.place.lat, lng: x.place.lng })))],
      );
      if (ins.rows.length === 0) continue;
      let posted;
      try {
        posted = await dfsPostTasks(key, ins.rows.map((r) => ({ keyword: keywordText(r.keyword), language: keywordLang(r.keyword), lat: r.lat, lng: r.lng, area: areaLocation(r.place_key), depth: t.depth, tag: r.id })), f);
      } catch (e) {
        const msg = (e instanceof Error ? e.message : "post failed").slice(0, 500);
        await db.query(`update public.rank_checks set status = 'failed', error = $2, done_at = now() where id = any($1::bigint[])`, [ins.rows.map((r) => r.id), msg]);
        sum.failed += ins.rows.length;
        continue;
      }
      for (const p of posted) {
        if (p.id) {
          await db.query(`update public.rank_checks set task_id = $2 where id = $1::bigint`, [p.tag, p.id]);
          sum.posted++;
        } else {
          await db.query(`update public.rank_checks set status = 'failed', error = $2, done_at = now() where id = $1::bigint`, [p.tag, p.error]);
          sum.failed++;
        }
      }
    }

    // 2) Collect: posted checks older than a minute. DataForSEO lists the finished ones (tasks_ready),
    // so those are fetched first; polling only the oldest 200 one by one stalled when they were still
    // queued and newer ones were done. A few of the oldest are still polled to catch failed tasks.
    const all = (
      await db.query<{ id: string; task_id: string; company_id: string; posted_at: Date }>(
        `select id::text, task_id, company_id, posted_at from public.rank_checks
          where status = 'posted' and task_id is not null and posted_at < now() - interval '1 minute'
          order by posted_at limit 5000`,
      )
    ).rows;
    const ready = new Set<string>();
    for (const c of new Set(all.map((w) => w.company_id))) {
      try {
        const key = await keyFor(c);
        if (key) for (const id of await dfsReadyTasks(key, f)) ready.add(id);
      } catch {
        // Fall back to polling below.
      }
    }
    const waiting = [...all.filter((w) => ready.has(w.task_id)).slice(0, 400), ...all.filter((w) => !ready.has(w.task_id)).slice(0, 16)];
    const trackers = new Map<string, { domain: string; business_name: string }>();
    for (const c of new Set(waiting.map((w) => w.company_id))) {
      const r = await db.query<{ domain: string; business_name: string }>(`select domain, business_name from public.rank_trackers where company_id = $1`, [c]);
      if (r.rows[0]) trackers.set(c, r.rows[0]);
    }
    for (let i = 0; i < waiting.length && Date.now() < deadline; i += 8) {
      await Promise.all(
        waiting.slice(i, i + 8).map(async (w) => {
          const tr = trackers.get(w.company_id);
          try {
            const key = await keyFor(w.company_id);
            if (!key) return;
            const out = await dfsGetTask(key, w.task_id, f);
            if (out.state === "waiting") {
              // DataForSEO keeps the queue under 45 minutes; give up after a day.
              if (Date.now() - new Date(w.posted_at).getTime() > 86_400_000) {
                await db.query(`update public.rank_checks set status = 'failed', error = 'no result after a day', done_at = now() where id = $1::bigint`, [w.id]);
                sum.failed++;
              }
              return;
            }
            if (out.state === "failed") {
              await db.query(`update public.rank_checks set status = 'failed', error = $2, done_at = now() where id = $1::bigint`, [w.id, out.error]);
              sum.failed++;
              return;
            }
            const pos = findPositions(out.items, tr?.domain ?? "", tr?.business_name ?? "");
            await db.query(
              `update public.rank_checks set status = 'done', position = $2, url = $3, local_position = $4, done_at = now() where id = $1::bigint`,
              [w.id, pos.position, pos.url?.slice(0, 2000) ?? null, pos.localPosition],
            );
            sum.collected++;
          } catch (e) {
            // Network or account trouble: try again on the next run; keep the reason to see it.
            await db.query(`update public.rank_checks set error = $2 where id = $1::bigint and status = 'posted'`, [w.id, (e instanceof Error ? e.message : "collect failed").slice(0, 500)]).catch(() => undefined);
          }
        }),
      );
    }
  } catch (e) {
    if (missing(e)) return sum;
    throw e;
  }
  return sum;
}

export interface RankRowOut {
  keyword: string;
  placeKey: string;
  placeLabel: string;
  lat: number;
  lng: number;
  checkedOn: string;
  depth: number;
  position: number | null;
  localPosition: number | null;
  url: string | null;
}

/** The latest finished check of each query × place up to the period's end + 2 days (periods end yesterday in the company's time zone; check days are UTC), up to 60 days back. */
export async function latestRanks(db: Queryable, companyId: string, range: { from: string; to: string }): Promise<{ rows: RankRowOut[]; pending: number }> {
  try {
    const r = await db.query<{ keyword: string; place_key: string; place_label: string; lat: number; lng: number; checked_on: string; depth: number; position: number | null; local_position: number | null; url: string | null }>(
      `select distinct on (keyword, place_key) keyword, place_key, place_label, lat, lng, checked_on::text, depth, position, local_position, url
         from public.rank_checks
        where company_id = $1 and status = 'done' and checked_on <= $3::date + 2 and checked_on >= least($2::date, $3::date - 60)
        order by keyword, place_key, checked_on desc`,
      [companyId, range.from, range.to],
    );
    const p = await db.query<{ n: string }>(`select count(*)::text as n from public.rank_checks where company_id = $1 and status = 'posted'`, [companyId]);
    return {
      rows: r.rows.map((x) => ({ keyword: x.keyword, placeKey: x.place_key, placeLabel: x.place_label, lat: x.lat, lng: x.lng, checkedOn: x.checked_on, depth: x.depth, position: x.position, localPosition: x.local_position, url: x.url })),
      pending: Number(p.rows[0]?.n ?? 0),
    };
  } catch (e) {
    if (missing(e)) return { rows: [], pending: 0 };
    throw e;
  }
}
