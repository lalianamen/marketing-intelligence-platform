import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { getTracker, latestRanks, readRankKey, resolveCity, resolveZip, runRankWork, saveRankKey, saveTracker } from "@/server/rank/tracker";
import { loadReachMap } from "@/server/reachMap";
import { totalsByPlace } from "@/lib/reachMap";
import { US_BIG_CITIES } from "@/lib/rankPlaces";
import { drain } from "@/worker/worker";
import { cfg, createCompany, createVerifiedUser, onlyCompanies, pool, type TestUser, workerDeps } from "./helpers";

// Google positions by city / ZIP: settings, posting due checks, collecting results, the map layer.
// DataForSEO is replaced by a fake that answers like the real API.

let owner: TestUser;
let stranger: TestUser;
let company: string;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/** Fake DataForSEO: accepts every task; Los Angeles has the site at #2 and in the Maps block at #1, elsewhere not found. */
function fakeDfs() {
  const tasks = new Map<string, { keyword: string; coord: string }>();
  const got = new Set<string>();
  let n = 0;
  const f = async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/task_post")) {
      const body = JSON.parse(String(init!.body)) as { keyword: string; location_coordinate: string; tag: string }[];
      return json({
        status_code: 20000,
        tasks: body.map((b) => {
          const id = `00000000-0000-0000-0000-${String(++n).padStart(12, "0")}`;
          tasks.set(id, { keyword: b.keyword, coord: b.location_coordinate });
          return { id, status_code: 20100, data: { tag: b.tag } };
        }),
      });
    }
    if (u.endsWith("/tasks_ready")) {
      return json({ status_code: 20000, tasks: [{ status_code: 20000, result: [...tasks.keys()].filter((k) => !got.has(k)).map((id) => ({ id })) }] });
    }
    const id = u.split("/").pop()!;
    got.add(id);
    const t = tasks.get(id)!;
    const la = t.coord.startsWith("34.0522");
    return json({
      status_code: 20000,
      tasks: [{ status_code: 20000, result: [{ items: la
        ? [{ type: "local_pack", rank_group: 1, domain: "coolair.example", title: "Cool Air" }, { type: "organic", rank_group: 1, domain: "big.com" }, { type: "organic", rank_group: 2, domain: "coolair.example", url: "https://coolair.example/" }]
        : [{ type: "organic", rank_group: 1, domain: "big.com" }] }] }],
    });
  };
  return { f: f as typeof fetch, tasks };
}

beforeAll(async () => {
  owner = await createVerifiedUser("rank");
  stranger = await createVerifiedUser("rankx");
  company = await createCompany(owner, "Rank Co");
  await onlyCompanies([company]);
  await drain(await workerDeps());
});
afterAll(async () => {
  await pool.end();
});

describe("Google positions by city", () => {
  it("resolves typed cities and ZIP codes to points", async () => {
    expect(await resolveCity("Glendale", "CA")).toMatchObject({ key: "city:glendale|ca", label: "Glendale, CA" });
    expect(await resolveCity("Nowhereville", "CA")).toBeNull();
    expect(await resolveZip("90012")).toMatchObject({ key: "zip:90012", label: "90012 · Los Angeles, CA" });
    expect(await resolveZip("00000")).toBeNull();
  });

  it("only managers save settings", async () => {
    const t = { mode: "cities" as const, places: US_BIG_CITIES.slice(1, 3), keywords: ["ac repair", "hvac"], domain: "coolair.example", businessName: "Cool Air", depth: 30, everyDays: 7, enabled: true };
    await expect(saveTracker(pool, stranger.id, company, t)).rejects.toThrow();
    await saveTracker(pool, owner.id, company, t);
    expect(await getTracker(pool, company)).toMatchObject({ mode: "cities", keywords: ["ac repair", "hvac"], enabled: true, keySaved: false });
    // No account of the company's own yet: nothing is posted (the platform never pays).
    expect((await runRankWork(pool, cfg.tokenEncryptionKey, Date.now() + 20_000, fakeDfs().f)).posted).toBe(0);
  });

  it("keeps the company's own account encrypted; only managers save it", async () => {
    const ok = { ok: true, message: "ok" };
    await expect(saveRankKey(pool, cfg.tokenEncryptionKey!, stranger.id, company, "me@example.test", "api-pass", ok)).rejects.toThrow();
    await saveRankKey(pool, cfg.tokenEncryptionKey!, owner.id, company, "me@example.test", "api-pass", ok);
    const raw = (await pool.query(`select api_secret_ciphertext from public.rank_trackers where company_id = $1`, [company])).rows[0].api_secret_ciphertext as string;
    expect(raw).not.toContain("api-pass");
    expect(await readRankKey(pool, cfg.tokenEncryptionKey!, company)).toEqual({ login: "me@example.test", password: "api-pass" });
    expect(await getTracker(pool, company)).toMatchObject({ keySaved: true, apiLogin: "me@example.test", enabled: true });
  });

  it("posts due checks once, collects them, and shows them on the map", async () => {
    const dfs = fakeDfs();
    const first = await runRankWork(pool, cfg.tokenEncryptionKey, Date.now() + 20_000, dfs.f);
    expect(first.posted).toBe(4); // 2 searches × 2 cities (Los Angeles, Chicago)
    // Not due any more: a second run posts nothing.
    expect((await runRankWork(pool, cfg.tokenEncryptionKey, Date.now() + 20_000, dfs.f)).posted).toBe(0);
    // Results are collected after a minute in the queue.
    await pool.query(`update public.rank_checks set posted_at = now() - interval '5 minutes' where company_id = $1`, [company]);
    const got = await runRankWork(pool, cfg.tokenEncryptionKey, Date.now() + 20_000, dfs.f);
    expect(got.collected).toBe(4);
    const today = new Date().toISOString().slice(0, 10);
    const { rows, pending } = await latestRanks(pool, company, { from: today, to: today });
    expect(pending).toBe(0);
    expect(rows.map((r) => [r.keyword, r.placeLabel, r.position, r.localPosition]).sort()).toEqual([
      ["ac repair", "Chicago, IL", null, null],
      ["ac repair", "Los Angeles, CA", 2, 1],
      ["hvac", "Chicago, IL", null, null],
      ["hvac", "Los Angeles, CA", 2, 1],
    ]);

    const deps = await workerDeps();
    const d = await loadReachMap(pool, deps.getWarehouse, owner.id, company, { from: today, to: today });
    expect(d.rank).toMatchObject({ configured: true, pending: 0 });
    const rank = { ...d, rows: d.rows.filter((r) => r.src === "rank") };
    // Weakest first: Chicago not found (31 = past the 30 checked), Los Angeles #2.
    expect(totalsByPlace(rank, {}, "rankPos").map((t) => [t.place.city, t.place.region, t.m.rankPos, t.m.mapsPos])).toEqual([
      ["Chicago", "Illinois", 31, 4],
      ["Los Angeles", "California", 2, 1],
    ]);
  });
});
