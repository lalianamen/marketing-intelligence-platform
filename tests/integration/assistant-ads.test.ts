import { afterAll, expect, it, vi } from "vitest";

const ctx = vi.hoisted(() => ({ value: null as unknown }));
const switched = vi.hoisted(() => [] as { on: boolean }[]);
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/server/appContext", () => ({ getManageContext: async () => ctx.value }));
vi.mock("@/server/i18n", () => ({ getLocale: async () => "en" }));
vi.mock("@/server/studio/siteText", () => ({ readSitePage: async () => null }));
vi.mock("@/server/studio/data", async (real) => ({ ...(await real<object>()), kickStudio: () => {} }));
vi.mock("@/server/studio/storage", () => ({ signedDownloadUrls: async () => new Map() }));
vi.mock("@/server/studio/platformCalls", async (real) => ({ ...(await real<object>()), switchCampaign: async (_: unknown, x: { on: boolean }) => void switched.push(x) }));
vi.mock("@/server/studio/accounts", async (real) => ({ ...(await real<object>()), usableAccount: async () => ({ platform: "google_ads" }) }));
vi.mock("@/server/listingAi", () => ({
  listingAiProviders: async () => [{ id: "gemini", label: "Gemini" }],
  askAi: async (_d: unknown, _k: string, _u: string, _p: string, prompt: string) => ({
    ok: true,
    text: prompt.includes("Telegram message")
      ? JSON.stringify({ headline: "AC repair in Glendale", text: "Homeowners: is your AC not cooling? We repair it. Call us.", interests: [], telegram: "Hello! We repair AC in Glendale.", topics: ["home repair"], category: "NONE" })
      : JSON.stringify({ groups: [{ name: "AC repair", about: "", keywords: ["ac repair glendale", "air conditioner repair", "ac not cooling", "ac repair near me", "ac service"], headlines: ["AC Repair in Glendale", "AC Not Cooling?", "Call Us Today", "Air Conditioner Repair", "Home AC Service"], descriptions: ["We repair air conditioners for homeowners in Glendale.", "Tell us what happened and we will help you."] }], negatives: ["jobs"], callouts: ["Local team"] }),
  }),
}));

import { cardAdsAction, createCardAdsAction, draftCardAction, switchOnCardAdsAction } from "@/app/app/assistant/adActions";
import { readPrepared } from "@/lib/assistant/adRequest";
import { mayPrepareAds, prepareAds } from "@/server/assistant/prepareAds";
import { encryptSecret } from "@/server/crypto";
import { getPool } from "@/server/db";
import { cfg, createCompany, createVerifiedUser, pool } from "./helpers";

afterAll(async () => {
  await pool.end();
  await getPool().end();
});

it("prepares from a request; only the person's presses create the ads and switch them on", async () => {
  const u = await createVerifiedUser("askads");
  const viewer = await createVerifiedUser("askadsviewer");
  const id = await createCompany(u, "Cool Air");
  await pool.query(`insert into public.company_members (company_id, workspace_id, user_id, role) values ($1, $2, $3, 'company_viewer')`, [id, u.workspaceId, viewer.id]);
  const company = { id, workspace_id: u.workspaceId, name: "Cool Air", timezone: "America/Los_Angeles", website: "https://coolair.example" };
  ctx.value = { userId: u.id, company };
  const account = (await pool.query<{ id: string }>(`insert into public.studio_accounts (workspace_id, company_id, platform, external_id, name, ciphertext, details, connected_by) values ($1, $2, 'google_ads', '1', 'Ads', 'x', '{"currency":"USD"}', $3) returning id`, [u.workspaceId, id, u.id])).rows[0]!.id;
  await pool.query(`update public.studio_accounts set ciphertext = $2 where id = $1`, [account, encryptSecret("t", cfg.tokenEncryptionKey!, account)]);
  const count = async () => (await pool.query(`select 1 from public.studio_campaigns where company_id = $1`, [id])).rowCount;

  const base = { db: pool, encKey: cfg.tokenEncryptionKey!, userId: u.id, company, provider: "gemini" as const, locale: "en" as const };
  const ask = { customers: "homeowners", offer: "AC repair", places: ["Glendale, CA"], goal: "calls", daily_budget: 20 };
  expect(await mayPrepareAds(pool, viewer.id, id)).toBe(false);
  await expect(prepareAds({ ...base, userId: viewer.id }, ask)).rejects.toThrow();
  expect(JSON.parse(await prepareAds(base, { ...ask, places: [] })).error).toContain("city");

  const old = readPrepared("prepare_ads", await prepareAds(base, ask))!;
  await new Promise((r) => setTimeout(r, 5));
  const raw = await prepareAds(base, ask);
  const now = readPrepared("prepare_ads", raw)!;
  expect(now).toMatchObject({ daily_budget: 20 });
  expect(now.warnings[0]!.text).toContain("did not open");
  expect(JSON.parse(raw)).toMatchObject({ connected_channels: ["google_ads"], search_ad: { headlines: ["AC Repair in Glendale", "AC Not Cooling?", "Call Us Today"] } });
  expect(await count()).toBe(0);

  // An older card, or the card of another company, makes nothing.
  const order = { channels: [{ channel: "google_ads", account, budget: "20" }], phone: "818 555 0100", end: "", mediaId: "" };
  expect(await createCardAdsAction(id, old.draft, order)).toMatchObject({ ok: false });
  expect(await createCardAdsAction(u.id, now.draft, order)).toMatchObject({ ok: false });
  expect(await draftCardAction(id, now.draft)).toMatchObject({ ok: true, card: { ads: [], accounts: [{ channel: "google_ads" }], form: { places: "Glendale, CA" } } });
  expect(await createCardAdsAction(id, now.draft, { ...order, phone: "" })).toMatchObject({ ok: true, results: [{ ok: false }], ads: [] });

  const made = await createCardAdsAction(id, now.draft, order);
  expect(made).toMatchObject({ ok: true, results: [{ ok: true }], ads: [{ channel: "google_ads", status: "creating", budget: 20 }] });
  expect(await createCardAdsAction(id, now.draft, order)).toMatchObject({ ok: true, results: [], ads: [{}] });
  expect(await count()).toBe(1);

  const ad = (made as { ads: { id: string }[] }).ads[0]!.id;
  expect(await switchOnCardAdsAction(id, now.draft, [ad])).toMatchObject({ ads: [{ status: "creating" }] });
  await pool.query(`update public.studio_campaigns set status = 'paused' where id = $1`, [ad]);
  expect(await switchOnCardAdsAction(id, now.draft, [])).toMatchObject({ ads: [{ status: "paused" }] });
  expect(switched).toHaveLength(0);
  expect(await switchOnCardAdsAction(id, now.draft, [ad])).toMatchObject({ ok: true, errors: [], ads: [{ status: "active" }] });
  expect(switched).toMatchObject([{ on: true }]);
  expect(await cardAdsAction(id, now.draft)).toMatchObject({ ads: [{ status: "active" }] });
});
