import { afterAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadConfig } from "@/server/config";
import { connectMetaAccounts, metaOffers, nothingToChoose, usedElsewhere } from "@/server/oauth/metaConnect";
import { packMetaTokens } from "@/server/oauth/metaGrant";
import { forgetChannelSignIn, listStudioAccounts, saveDiscoveredAccounts, usableAccount } from "@/server/studio/accounts";
import { linkStudioDataSources } from "@/server/studio/dataLink";
import type { DiscoveredStudioAccount } from "@/server/studio/types";
import { cfg, createCompany, createVerifiedUser, pool } from "./helpers";

const KEY = cfg.tokenEncryptionKey!;
const ALL = new Set(["ads_read", "business_management", "pages_show_list", "pages_read_engagement", "read_insights", "instagram_basic", "instagram_manage_insights", "pages_manage_posts", "instagram_content_publish"]);
const page = (id: string): DiscoveredStudioAccount => ({ platform: "facebook_page", external_id: id, name: `Page ${id}`, details: {}, token: `page-${id}` });
const insta = (id: string, pageId: string): DiscoveredStudioAccount => ({ platform: "instagram", external_id: id, name: `@ig${id}`, details: { page_id: pageId }, token: `page-${pageId}` });
const ads: DiscoveredStudioAccount = { platform: "meta_ads", external_id: "act_5", name: "Ads (USD)", details: {}, token: "user-token", signInExpiresAt: "2027-02-20T00:00:00.000Z" };
const tokens = (list: DiscoveredStudioAccount[]) => packMetaTokens(list.map((a) => ({ id: a.external_id })), Object.fromEntries(list.map((a) => [a.external_id, a.token])));

afterAll(async () => {
  await pool.end();
});

describe("one Facebook sign-in", () => {
  it("fills the reports and the Media library together, keeps what was connected before, and ends both at once", async () => {
    const u = await createVerifiedUser("metaone");
    const companyId = await createCompany(u, "One Button");
    const who = { workspaceId: u.workspaceId, companyId, userId: u.id };
    const found = [page("1"), insta("2", "1"), ads];
    // Connected before the change: reports and the library separately.
    await saveDiscoveredAccounts(pool, KEY, who, found.slice(0, 2));
    await linkStudioDataSources({ ...who, db: pool, supabase: u.client, encryptionKey: KEY, found });
    const before = (await pool.query("select id from public.company_connections where company_id = $1 order by id", [companyId])).rows;
    const channelsBefore = (await listStudioAccounts(pool, companyId)).map((a) => a.id).sort();

    const offers = metaOffers(found, ALL);
    expect(offers.map((o) => [o.provider, o.read, o.publish])).toEqual([["facebook_page", true, true], ["instagram", true, true], ["meta_ads", true, false]]);
    expect(JSON.stringify(offers)).not.toMatch(/page-1|user-token/);
    expect(nothingToChoose(offers, await usedElsewhere(pool, u.workspaceId, companyId, ["1", "2", "act_5"]))).toBe(true);
    const r = await connectMetaAccounts({ ...who, db: pool, supabase: u.client, encryptionKey: KEY, accounts: offers, tokens: tokens(found) });
    expect(r).toEqual({ connected: 3, refused: false });
    expect((await pool.query("select id from public.company_connections where company_id = $1 order by id", [companyId])).rows).toEqual(before);
    const channels = await listStudioAccounts(pool, companyId);
    expect(channels.map((a) => a.id).sort()).toEqual(channelsBefore);
    const pageRow = channels.find((a) => a.platform === "facebook_page")!;
    expect((await usableAccount(pool, loadConfig(), companyId, pageRow.id)).token).toBe("page-1");

    await forgetChannelSignIn(pool, companyId, "facebook_page", "1");
    await expect(usableAccount(pool, loadConfig(), companyId, pageRow.id)).rejects.toMatchObject({ kind: "auth" });
    const left = await pool.query("select platform, ciphertext = 'removed' as gone from public.studio_accounts where company_id = $1 order by platform", [companyId]);
    expect(left.rows).toEqual([{ platform: "facebook_page", gone: true }, { platform: "instagram", gone: false }]);
  });

  it("asks which account belongs to the company when there are several, or when another company has it", async () => {
    const u = await createVerifiedUser("metatwo");
    const first = await createCompany(u, "First Shop");
    const second = await createCompany(u, "Second Shop");
    const offers = metaOffers([page("71")], ALL);
    await connectMetaAccounts({ db: pool, supabase: u.client, encryptionKey: KEY, userId: u.id, workspaceId: u.workspaceId, companyId: first, accounts: offers, tokens: tokens([page("71")]) });
    const elsewhere = await usedElsewhere(pool, u.workspaceId, second, ["71"]);
    expect([...elsewhere]).toEqual([["71", "First Shop"]]);
    expect(nothingToChoose(offers, elsewhere)).toBe(false);
    expect(nothingToChoose(metaOffers([page("71"), page("72")], ALL), new Map())).toBe(false);
  });

  it("posting refused on Facebook: reports still connect and the refusal is reported", async () => {
    const u = await createVerifiedUser("metaref");
    const companyId = await createCompany(u, "Read Only");
    const offers = metaOffers([page("81")], new Set([...ALL].filter((p) => p !== "pages_manage_posts")));
    const r = await connectMetaAccounts({ db: pool, supabase: u.client, encryptionKey: KEY, userId: u.id, workspaceId: u.workspaceId, companyId, accounts: offers, tokens: tokens([page("81")]) });
    expect(r).toEqual({ connected: 1, refused: true });
    expect(await listStudioAccounts(pool, companyId)).toEqual([]);
  });
});
