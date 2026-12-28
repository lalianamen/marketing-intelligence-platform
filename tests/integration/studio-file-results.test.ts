import { afterAll, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/server/crypto";
import { listCampaigns } from "@/server/studio/data";
import { loadLibraryResults, type ResultsCache } from "@/server/studio/fileResults";
import { cfg as base, createCompany, createVerifiedUser, pool } from "./helpers";

vi.mock("server-only", () => ({}));

const cfg = { ...base, meta: { ...base.meta, appId: "1", appSecret: "s" }, google: { ...base.google, clientId: "c", clientSecret: "s" } };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const noCache: ResultsCache = (_k, load) => load();

afterAll(() => pool.end());

describe("what each library file has brought", () => {
  it("joins placements, Meta's numbers and GA4 sales; another company sees nothing", async () => {
    const u = await createVerifiedUser("results");
    const company = await createCompany(u, "Results Co");
    const other = await createCompany(u, "Other Co");
    const q = async (sql: string, v: unknown[]) => (await pool.query<{ id: string }>(sql, v)).rows[0]!.id;
    const media = await q(`insert into public.studio_media (workspace_id, company_id, kind, storage_path, file_name, mime, size_bytes, status) values ($1, $2, 'video', $3, 'a.mp4', 'video/mp4', 10, 'ready') returning id`, [u.workspaceId, company, `${company}/a.mp4`]);
    const account = async (platform: string, ext: string) => {
      const id = await q(`insert into public.studio_accounts (workspace_id, company_id, platform, external_id, name, ciphertext, details) values ($1, $2, $3, $4, $5, 'x', '{"currency":"USD"}') returning id`, [u.workspaceId, company, platform, ext, ext]);
      await pool.query(`update public.studio_accounts set ciphertext = $2 where id = $1`, [id, encryptSecret("tok", cfg.tokenEncryptionKey!, id)]);
      return id;
    };
    const ads = await account("meta_ads", "act_9");
    const ig = await account("instagram", "77");
    const ad = await q(
      `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, daily_budget, start_at, area, status, state)
       values ($1, $2, $3, 'Ad', 'traffic', $4, 5, now(), '{"id":"us"}', 'active', '{"campaign_id":"c1","tracked":true}') returning id`,
      [u.workspaceId, company, ads, [media]],
    );
    const post = await q(`insert into public.studio_posts (workspace_id, company_id, media_ids, status) values ($1, $2, $3, 'published') returning id`, [u.workspaceId, company, [media]]);
    await pool.query(`insert into public.studio_post_targets (post_id, company_id, account_id, status, external_id, state, published_at) values ($1, $2, $3, 'published', 'p1', '{"tracked":false}', now())`, [post, company, ig]);
    const ga4 = await q(`insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id) values ($1, $2, 'ga4', 'live', 'connected', '123') returning id`, [u.workspaceId, company]);
    await pool.query(`insert into public.connection_secrets (connection_id, workspace_id, company_id, ciphertext) values ($1, $2, $3, $4)`, [ga4, u.workspaceId, company, encryptSecret("refresh", cfg.tokenEncryptionKey!, ga4)]);

    const tag = `fb-${ad.slice(0, 8)}`;
    const f = async (url: string) => {
      if (url.includes("oauth2")) return json({ access_token: "a" });
      if (url.includes("runReport")) return json({ rows: [{ dimensionValues: [{ value: tag }], metricValues: [{ value: "30" }, { value: "4" }, { value: "2" }, { value: "58" }] }], metadata: { currencyCode: "USD" } });
      if (url.includes("act_9/insights")) return json({ data: [{ campaign_id: "c1", publisher_platform: "facebook", spend: "12", impressions: "1000", inline_link_clicks: "40" }] });
      return json({ error: { code: 190, message: "expired" } }, 400);
    };
    const r = await loadLibraryResults(pool, cfg, company, { fetch: f, cache: noCache });
    expect(r.salesFrom).toBe("ga4");
    expect(r.files[media]!.channels).toEqual([
      { channel: "facebook", paid: true, views: 1000, clicks: 40, spend: 12, spendCurrency: "USD", visits: 30, leads: 4, sales: 2, revenue: 58 },
      { channel: "instagram", paid: false, views: null, clicks: null, spend: null, spendCurrency: null, visits: null, leads: null, sales: null, revenue: null },
    ]);
    expect(r.problems.map((p) => p.who)).toEqual(["Instagram · 77"]);
    expect((await listCampaigns(pool, company))[0]!.campaign_ref).toBe("c1");
    expect((await loadLibraryResults(pool, cfg, other, { fetch: f, cache: noCache })).files).toEqual({});
  });
});
