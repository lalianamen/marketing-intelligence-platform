import { deflateRawSync } from "node:zlib";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { Block } from "@/lib/boards";
import { addDays, localDate } from "@/lib/dates";
import { DEFAULT_TARGETING } from "@/lib/studio/targeting";
import { loadBoardData } from "@/server/analytics/engine";
import type { ServerConfig } from "@/server/config";
import { encryptSecret } from "@/server/crypto";
import { listCampaigns } from "@/server/studio/data";
import { linkStudioDataSources } from "@/server/studio/dataLink";
import { runStudioWork } from "@/server/studio/runner";
import { drain, runSyncOnce } from "@/worker/worker";
import { cfg, createCompany, createVerifiedUser, onlyCompanies, pool, workerDeps } from "./helpers";

const KEY = cfg.tokenEncryptionKey!;
const msCfg: ServerConfig = { ...cfg, studio: { ...cfg.studio, microsoftAds: { ...cfg.studio.microsoftAds, clientId: "cid", clientSecret: "sec", developerToken: "dev" } } };
const day = addDays(localDate(new Date(), "UTC"), -5);

function zip(text: string): Uint8Array<ArrayBuffer> {
  const data = deflateRawSync(Buffer.from(text));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(data.length, 20);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt32LE(30 + data.length, 16);
  return new Uint8Array(Buffer.concat([local, data, entry, end]));
}

/** Only Microsoft is faked; the local Supabase keeps its real network. */
function fakeMicrosoft(ads: () => Response) {
  const real = globalThis.fetch;
  const seen: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(input instanceof Request ? input.url : String(input));
    if (!/(microsoftonline|bingads\.microsoft)\.com$|^files\.example$/.test(u.hostname)) return real(input, init);
    const path = u.pathname.replace(/^\/\w+\/v13\//, "");
    seen.push(`${init?.method ?? "GET"} ${path}`);
    if (path.endsWith("/token")) return Response.json({ access_token: "a", refresh_token: "r2" });
    if (path === "/rep.zip") return new Response(zip(`TimePeriod,AccountName,CampaignId,CampaignName,CurrencyCode,Impressions,Clicks,Spend,ConversionsQualified,Revenue\n${day},Cool Air,900,Search,USD,100,4,9.20,1,50`));
    if (path === "Ads") return ads();
    const answers: Record<string, unknown> = {
      "Account/Query": { Account: {} },
      "GeoLocationsFileUrl/Query": { FileUrl: "https://files.example/places" },
      Campaigns: { CampaignIds: [900] }, CampaignCriterions: {}, AdGroups: { AdGroupIds: [70] }, Keywords: {},
      "GenerateReport/Submit": { ReportRequestId: "rep" },
      "GenerateReport/Poll": { ReportRequestStatus: { Status: "Success", ReportDownloadUrl: "https://files.example/rep.zip" } },
    };
    if (path === "/places") return new Response("Location Id,Bing Display Name,Location Type,Replaces,Status,AdWords Location Id\n190,United States,Country,,Active,2840");
    if (!(path in answers)) throw new Error(`unexpected call ${path}`);
    return Response.json(answers[path]);
  });
  return seen;
}

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await pool.end();
});

async function account(companyId: string, workspaceId: string): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query(
    `insert into public.studio_accounts (id, workspace_id, company_id, platform, external_id, name, details, ciphertext) values ($1, $2, $3, 'microsoft_ads', '111~222', 'Cool Air', '{"currency":"USD"}', $4)`,
    [id, workspaceId, companyId, encryptSecret("r1", KEY, id)],
  );
  return id;
}

describe("Microsoft Ads: search ads on Bing", () => {
  it("builds the ad switched off; a refused one leaves nothing behind and can be tried again", async () => {
    const u = await createVerifiedUser("msbuild");
    const companyId = await createCompany(u, "Bing Co");
    const acc = await account(companyId, u.workspaceId);
    const plan = { groups: [{ name: "AC", keywords: ["ac repair"], headlines: ["A", "B", "C"], descriptions: ["D", "E"] }], match: "PHRASE", negatives: [], callouts: [], maxClick: null };
    const id = (
      await pool.query<{ id: string }>(
        `insert into public.studio_campaigns (workspace_id, company_id, account_id, name, goal, media_ids, link_url, daily_budget, start_at, area, targeting, search)
         values ($1, $2, $3, 'Search', 'traffic', '{}', 'https://coolair.example/', 5, now(), '{"id":"united_states"}', $4, $5) returning id`,
        [u.workspaceId, companyId, acc, { ...DEFAULT_TARGETING, area: "united_states" }, plan],
      )
    ).rows[0]!.id;
    const seen = fakeMicrosoft(() => Response.json({ PartialErrors: [{ Code: 9, Message: "Bad text" }] }));
    await runStudioWork({ budgetMs: 20_000, db: pool, cfg: msCfg });
    expect((await pool.query("select status, error, state from public.studio_campaigns where id = $1", [id])).rows[0]).toEqual({ status: "failed", error: "microsoft ads: Bad text", state: {} });
    expect(seen.at(-1)).toBe("DELETE Campaigns");

    vi.unstubAllGlobals();
    fakeMicrosoft(() => Response.json({ AdIds: [1] }));
    await pool.query("update public.studio_campaigns set status = 'creating', error = null, attempts = 0, next_attempt_at = now() where id = $1", [id]);
    await runStudioWork({ budgetMs: 20_000, db: pool, cfg: msCfg });
    expect((await listCampaigns(pool, companyId))[0]).toMatchObject({ status: "paused", platform: "microsoft_ads", search_ref: "900", skipped: null });
  }, 60_000);

  it("its spend reaches the dashboard by itself", async () => {
    const u = await createVerifiedUser("msreport");
    const companyId = await createCompany(u, "Bing Report Co");
    await onlyCompanies([companyId]);
    await drain(await workerDeps());
    await account(companyId, u.workspaceId);
    const found = [{ platform: "microsoft_ads" as const, external_id: "111~222", name: "Cool Air", details: { currency: "USD" }, token: "r1" }];
    expect(await linkStudioDataSources({ db: pool, supabase: u.client, encryptionKey: KEY, userId: u.id, workspaceId: u.workspaceId, companyId, found })).toBe(1);
    fakeMicrosoft(() => Response.json({}));
    const deps = await workerDeps({ cfg: msCfg });
    for (let i = 0; i < 30 && (await runSyncOnce(deps)) !== null; i++);
    expect((await pool.query("select status, error_message from public.sync_runs where company_id = $1 and status <> 'succeeded'", [companyId])).rows).toEqual([]);
    const block = { id: "b", type: "metric", title: "", chart: "number", grain: "day", compare: false, width: "half", series: [{ expr: "msads.spend" }, { expr: "msads.clicks" }, { expr: "x.ad_spend" }] } as unknown as Block;
    const data = await loadBoardData(pool, deps.getWarehouse, u.id, companyId, { from: day, to: day }, [block]);
    expect(data.blocks[0]!.series.map((x) => x.total)).toEqual([9.2, 4, 9.2]);
  }, 60_000);
});
