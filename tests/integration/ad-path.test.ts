import { afterAll, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/server/crypto";
import { loadAdAdvice } from "@/server/studio/adPath";
import type { ResultsCache } from "@/server/studio/fileResults";
import { cfg as base, createCompany, createVerifiedUser, pool } from "./helpers";

vi.mock("server-only", () => ({}));

const cfg = { ...base, google: { ...base.google, clientId: "c", clientSecret: "s", adsEnabled: true, adsApiVersion: "v26" } };
const json = (b: unknown) => new Response(JSON.stringify(b));
const noCache: ResultsCache = (_k, load) => load();

afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("the road of an ad and its advice", () => {
  it("joins Google's money with GA4's people; advice follows; another company sees nothing", async () => {
    const u = await createVerifiedUser("adpath");
    const company = await createCompany(u, "Path Co", "America/Los_Angeles");
    const other = await createCompany(u, "Other Co");
    const q = async (sql: string, v: unknown[]) => (await pool.query<{ id: string }>(sql, v)).rows[0]!.id;
    const account = await q(`insert into public.studio_accounts (workspace_id, company_id, platform, external_id, name, ciphertext, details) values ($1, $2, 'google_ads', '1234567890', 'Ads', 'x', '{"currency":"USD"}') returning id`, [u.workspaceId, company]);
    await pool.query(`update public.studio_accounts set ciphertext = $2 where id = $1`, [account, encryptSecret("refresh", cfg.tokenEncryptionKey!, account)]);
    const ref = "customers/1234567890/campaigns/77";
    const ad = await q(
      `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, daily_budget, start_at, area, status, state, search, created_at)
       values ($1, $2, $3, 'Search', 'traffic', '{}', 10, now(), '{"id":"us"}', 'active', $4, '{"groups":[]}', '2026-12-28T06:32:00Z') returning id`,
      [u.workspaceId, company, account, JSON.stringify({ campaign: ref, tracked: true })],
    );
    const ga4 = await q(`insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id) values ($1, $2, 'ga4', 'live', 'connected', '123') returning id`, [u.workspaceId, company]);
    await pool.query(`insert into public.connection_secrets (connection_id, workspace_id, company_id, ciphertext) values ($1, $2, $3, $4)`, [ga4, u.workspaceId, company, encryptSecret("refresh", cfg.tokenEncryptionKey!, ga4)]);

    const tag = `gg-${ad.slice(0, 8)}`;
    let leads = "0";
    const asked: string[] = [];
    const f = async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = String(init?.body ?? "");
      if (url.includes("oauth2")) return json({ access_token: "a" });
      if (url.includes("runReport")) {
        asked.push(body);
        if (body.includes("sessionManualTerm")) return json({ rows: [["good", leads], ["bad", "0"]].map(([t, n]) => ({ dimensionValues: [{ value: tag }, { value: t }], metricValues: [{ value: n }] })) });
        return json({ rows: [{ dimensionValues: [{ value: tag }], metricValues: [{ value: "39" }, { value: leads }, { value: "0" }, { value: "0" }] }], metadata: { currencyCode: "USD" } });
      }
      asked.push(body);
      if (body.includes("search_term_view")) return json({ results: [["free answers", "bad"], ["exam prep", "good"]].map(([t, k]) => ({ searchTermView: { searchTerm: t, status: "NONE" }, segments: { keyword: { info: { text: k } } }, metrics: { clicks: "10", costMicros: "18000000" } })) });
      if (body.includes("FROM campaign ")) return json({ results: [{ campaign: { id: "77" }, metrics: { impressions: "900", clicks: "41", costMicros: "40000000" } }] });
      return json({ results: [] });
    };
    vi.stubGlobal("fetch", f);
    const load = (c: string, range?: { from: string; to: string }) => loadAdAdvice(pool, cfg, c, range, { fetch: f, cache: noCache, now: new Date("2027-01-03T20:00:00Z") });

    const a = await load(company);
    expect(a.problems).toEqual([]);
    expect(a.paths).toEqual([{ campaign: ad, name: "Search", platform: "google_ads", currency: "USD", spend: 40, clicks: 41, visits: 39, steps: [], signups: 0, from: "ga4", buyers: 0, revenue: 0, revenueCurrency: "USD" }]);
    expect(a.advice.map((x) => [x.kind, x.subject])).toEqual([["term", "free answers"], ["term", "exam prep"]]);
    // The evening in Los Angeles on the 27th, although it was already the 28th in UTC.
    expect(a.words[ad]!.since).toBe("2026-12-27");

    leads = "2";
    expect((await load(company)).advice.map((x) => x.kind)).toEqual(["count_words"]);
    // Counting starts tomorrow: the searches are still listed, nobody is judged yet.
    await pool.query(`update public.studio_campaigns set state = state || '{"words_from":"2027-01-04"}' where id = $1`, [ad]);
    const soon = await load(company);
    expect([soon.advice, soon.words[ad]!.since, soon.words[ad]!.rows.length]).toEqual([[], "2026-12-27", 2]);
    await pool.query(`update public.studio_campaigns set state = state || '{"words_from":"2027-01-01"}' where id = $1`, [ad]);
    const b = await load(company);
    expect(b.advice.map((x) => [x.kind, x.subject])).toEqual([["term", "free answers"]]);
    expect(b.words[ad]!.since).toBe("2027-01-01");

    asked.length = 0;
    await load(company, { from: "2026-12-28", to: "2027-01-02" });
    expect(asked.some((x) => x.includes("BETWEEN '2026-12-28' AND '2027-01-02'") && x.includes("FROM campaign "))).toBe(true);
    expect(asked.some((x) => x.includes('"startDate":"2026-12-28","endDate":"2027-01-02"'))).toBe(true);

    expect((await load(other)).paths).toEqual([]);
  });
});
