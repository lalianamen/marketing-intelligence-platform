import { afterAll, expect, it, vi } from "vitest";
import { finishStart, loadStart, makeFirstAd, openStarts, saveStart } from "@/server/start/start";
import { emptyFacts } from "@/lib/start/facts";
import { encryptSecret } from "@/server/crypto";
import { cfg, createCompany, createVerifiedUser, pool } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/server/studio/siteText", () => ({ readSitePage: async () => null }));
vi.mock("@/server/i18n", () => ({ getLocale: async () => "en" }));
vi.mock("@/server/studio/searchAds", async (original) => ({
  ...(await original<typeof import("@/server/studio/searchAds")>()),
  checkTypedPlaces: async (_db: unknown, _c: string, _a: string, typed: string[]) => ({ cities: [], whole: [], missing: typed.filter((p) => p.startsWith("Smallville")) }),
}));
afterAll(() => pool.end());

it("leads from the confirmed facts to one ad, switched off", async () => {
  const u = await createVerifiedUser("start");
  const company = await createCompany(u, "Cool Air");
  const who = { userId: u.id, company: { id: company, workspace_id: u.workspaceId, timezone: "America/Los_Angeles", name: "Cool Air" } };
  const x = { locale: "en" as const, provider: null, appUrl: "https://platform.example" };
  const facts = { ...emptyFacts(), name: "Cool Air", kind: "hvac" as const, services: ["AC repair", "Furnace repair"], places: ["Glendale, CA", "Burbank, CA", "Smallville, CA"], phone: "(818) 555-0100" };

  expect(await saveStart(pool, cfg.tokenEncryptionKey!, who, facts, x)).toEqual({ ok: true });
  expect((await loadStart(pool, company))!.draft!.groups.map((g) => g.name)).toEqual(["AC Repair", "Furnace Repair"]);
  expect((await openStarts(pool, [company])).get(company)).toBe("connect");

  const account = (await pool.query<{ id: string }>(`insert into public.studio_accounts (workspace_id, company_id, platform, external_id, name, ciphertext, details, connected_by) values ($1, $2, 'google_ads', '1', 'Ads', 'x', '{"currency":"USD"}', $3) returning id`, [u.workspaceId, company, u.id])).rows[0]!.id;
  await pool.query(`update public.studio_accounts set ciphertext = $2 where id = $1`, [account, encryptSecret("t", cfg.tokenEncryptionKey!, account)]);
  expect((await openStarts(pool, [company])).get(company)).toBe("create");

  // A refused budget leaves the way open; two presses at once make one ad.
  expect((await makeFirstAd(pool, who, { account, budget: "0", appUrl: x.appUrl })).ok).toBe(false);
  const two = await Promise.all([1, 2].map(() => makeFirstAd(pool, who, { account, budget: "20", appUrl: x.appUrl })));
  expect(two.map((r) => r.ok).sort()).toEqual([false, true]);
  const rows = (await pool.query(`select id, status, goal, phone, link_url, daily_budget::float as budget, targeting from public.studio_campaigns where company_id = $1`, [company])).rows;
  expect(rows).toHaveLength(1);
  // No website: the ad opens the company's own request page.
  expect(rows[0]).toMatchObject({ status: "creating", goal: "calls", phone: "+18185550100", budget: 20, targeting: { places: [{ q: "Glendale, CA" }, { q: "Burbank, CA" }], radiusMiles: 15 } });
  expect(rows[0].link_url).toMatch(/^https:\/\/platform\.example\/f\/[\w-]+\?from=google_ads$/);
  expect((await loadStart(pool, company))!.facts).toMatchObject({ places: ["Glendale, CA", "Burbank, CA"], unknown: ["Smallville, CA"] });
  expect((await openStarts(pool, [company])).get(company)).toBe("check");

  await finishStart(pool, company);
  expect((await openStarts(pool, [company])).size).toBe(0);
  // Another person cannot read it past the server.
  expect((await u.client.from("company_starts").select("*")).data ?? []).toEqual([]);
});
