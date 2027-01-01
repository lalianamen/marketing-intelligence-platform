import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { readMagicOrder, type MagicOrder } from "@/lib/studio/magic";
import { encryptSecret } from "@/server/crypto";
import { prepareMagic, publishMagic } from "@/server/studio/magic";
import { runStudioWork } from "@/server/studio/runner";
import { StudioError } from "@/server/studio/http";
import { cfg, createCompany, createVerifiedUser, pool } from "./helpers";

const fake = vi.hoisted(() => ({ asked: [] as { prompt: string; jpeg?: string }[], switched: [] as boolean[], refuse: false, during: async () => {} }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/studio/siteText", () => ({ readSitePage: async () => ({ title: "Cool Air", description: "", headings: [], text: "AC repair", phone: "+12135550100", links: [{ url: "https://coolair.example/repair", text: "Repair" }] }) }));
vi.mock("@/server/i18n", () => ({ getLocale: async () => "en" }));
vi.mock("@/server/listingAi", () => ({
  seesPictures: () => true,
  listingAiProviders: async () => [{ id: "anthropic", label: "Claude" }],
  askAi: async (_d: unknown, _k: unknown, _u: unknown, _p: unknown, prompt: string, jpeg?: string) => {
    fake.asked.push({ prompt, jpeg });
    if (jpeg === "TEXTONLY") return { ok: false, message: "this model does not support image input" };
    return { ok: true, text: JSON.stringify({ saw: "An AC unit", headline: "AC not cooling?", text: "We fix it. Call us.", places: ["Glendale, CA"], radius: 10, interests: [], link: "https://coolair.example/repair", button: "CONTACT_US" }) };
  },
}));
vi.mock("@/server/studio/platformCalls", () => ({
  campaignStep: async () => {
    await fake.during();
    return { done: true, externalId: "c1", state: { campaign_id: "c1" } };
  },
  switchCampaign: async (_c: unknown, s: { on: boolean }) => {
    if (fake.refuse) throw new StudioError("invalid", "meta: no payment method");
    fake.switched.push(s.on);
  },
  metaApp: () => ({}), googleAdsCfg: () => ({}), microsoftAdsCfg: () => ({}), publishStep: async () => ({ done: true, externalId: "1" }),
}));
beforeEach(() => void Object.assign(fake, { asked: [], switched: [], refuse: false, during: async () => {} }));
afterAll(() => pool.end());

it("prepares an ad from a file, publishes it once, and switches it on when it is built", async () => {
  const u = await createVerifiedUser("magic");
  const company = await createCompany(u, "Cool Air");
  const who = { userId: u.id, company: { id: company, workspace_id: u.workspaceId, timezone: "America/Los_Angeles", name: "Cool Air", website: "coolair.example", industry: "HVAC" } };
  const file = async (n: string) =>
    (await pool.query<{ id: string }>(`insert into public.studio_media (workspace_id, company_id, kind, storage_path, file_name, mime, size_bytes, status, created_by) values ($1, $2, 'image', $3, 'ac.jpg', 'image/jpeg', 10, 'ready', $4) returning id`, [u.workspaceId, company, `${company}/${n}.jpg`, u.id])).rows[0]!.id;
  const media = await file("a");
  const key = cfg.tokenEncryptionKey!;
  const ask = (jpeg: string) => prepareMagic(pool, key, who, { media, aim: "calls", wish: "", jpeg, reader: "English" });
  expect(await ask("AAA")).toEqual({ ok: false, error: "Connect an ad account first." });
  expect(fake.asked).toHaveLength(0);

  const meta = (await pool.query<{ id: string }>(`insert into public.studio_accounts (workspace_id, company_id, platform, external_id, name, ciphertext, details, connected_by) values ($1, $2, 'meta_ads', 'act_1', 'Ads', 'x', '{"currency":"USD"}', $3) returning id`, [u.workspaceId, company, u.id])).rows[0]!.id;
  await pool.query(`update public.studio_accounts set ciphertext = $2 where id = $1`, [meta, encryptSecret("t", key, meta)]);

  const made = await ask("AAA");
  if (!made.ok) throw new Error(made.error);
  expect(made.plan).toMatchObject({ seen: true, phone: "+12135550100", draft: { places: ["Glendale, CA"], link: "https://coolair.example/repair", button: "CONTACT_US" }, channels: [{ account: meta, goal: "calls", fits: true, budget: 20, problem: null }] });
  expect(await ask("TEXTONLY")).toMatchObject({ ok: true, plan: { seen: false } });
  expect((await pool.query(`select 1 from public.studio_campaigns where company_id = $1`, [company])).rowCount).toBe(0);

  const order = (o: Partial<MagicOrder> = {}): MagicOrder => {
    const d = made.plan.draft;
    const r = readMagicOrder({ media, aim: "calls", headline: d.headline, text: d.text, places: d.places.join("\n"), radius: "10", ageMin: "18", ageMax: "65", link: d.link, phone: made.plan.phone, end: made.plan.end, logo: "", interests: [], button: d.button, category: d.category, channels: [{ account: meta, budget: "20" }], ...o });
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const row = async (id: string) => (await pool.query(`select id, status, error, publish_when_ready, daily_budget::float as budget, goal, end_at is not null as ends, options->>'button' as button from public.studio_campaigns where company_id = $1 and media_ids[1] = $2`, [company, id])).rows;
  const work = () => runStudioWork({ budgetMs: 5000, db: pool, cfg });

  expect(await publishMagic(pool, who, order({ phone: "" }))).toMatchObject({ ok: false, account: meta });
  expect(await publishMagic(pool, who, order())).toEqual({ ok: true, count: 1 });
  expect(await publishMagic(pool, who, order())).toMatchObject({ ok: false });
  expect(await row(media)).toMatchObject([{ status: "creating", publish_when_ready: true, budget: 20, goal: "calls", ends: true, button: "CONTACT_US" }]);
  await work();
  expect(fake.switched).toEqual([true]);
  expect(await row(media)).toMatchObject([{ status: "active", publish_when_ready: false, error: null }]);

  // "Do not switch on", pressed while the ad is being built.
  const second = await file("b");
  await publishMagic(pool, who, order({ media: second }));
  fake.during = async () => void (await pool.query(`update public.studio_campaigns set publish_when_ready = false where company_id = $1 and status = 'creating'`, [company]));
  await work();
  expect(await row(second)).toMatchObject([{ status: "paused", publish_when_ready: false }]);

  // The platform refuses to switch on: the ad stays ready, with the reason, and is not tried again by itself.
  fake.during = async () => {};
  fake.refuse = true;
  const third = await file("c");
  await publishMagic(pool, who, order({ media: third }));
  await work();
  expect(await row(third)).toMatchObject([{ status: "paused", publish_when_ready: false, error: expect.stringContaining("no payment method") }]);
  expect(fake.switched).toEqual([true]);
  await pool.query(`delete from public.companies where id = $1`, [company]);
});
