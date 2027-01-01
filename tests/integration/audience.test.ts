import { afterAll, expect, it, vi } from "vitest";
import { loadKit, orderKit, prepareKit } from "@/server/studio/audienceKit";
import { readKitForm } from "@/lib/studio/audience";
import { readOrder } from "@/lib/studio/audienceOrder";
import { encryptSecret } from "@/server/crypto";
import { cfg, createCompany, createVerifiedUser, pool } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/server/studio/siteText", () => ({ readSitePage: async () => null }));
vi.mock("@/server/i18n", () => ({ getLocale: async () => "en" }));
afterAll(() => pool.end());

it("prepares a kit, makes the ticked ads switched off, and one refusal does not stop the others", async () => {
  const u = await createVerifiedUser("aud");
  const company = await createCompany(u, "Cool Air");
  const other = await createCompany(u, "Other");
  const who = { userId: u.id, company: { id: company, workspace_id: u.workspaceId, timezone: "America/Los_Angeles", name: "Cool Air" } };
  const account = async (platform: string) => {
    const id = (await pool.query<{ id: string }>(`insert into public.studio_accounts (workspace_id, company_id, platform, external_id, name, ciphertext, details, connected_by) values ($1, $2, $3, '1', $3, 'x', '{"currency":"USD"}', $4) returning id`, [u.workspaceId, company, platform, u.id])).rows[0]!.id;
    await pool.query(`update public.studio_accounts set ciphertext = $2 where id = $1`, [id, encryptSecret("t", cfg.tokenEncryptionKey!, id)]);
    return id;
  };
  const [google, meta] = [await account("google_ads"), await account("meta_ads")];
  const media = (await pool.query<{ id: string }>(`insert into public.studio_media (workspace_id, company_id, kind, storage_path, file_name, mime, size_bytes, status, created_by) values ($1, $2, 'image', $3, 'a.jpg', 'image/jpeg', 10, 'ready', $4) returning id`, [u.workspaceId, company, `${company}/a.jpg`, u.id])).rows[0]!.id;

  const today = new Date().toISOString().slice(0, 10);
  expect(await orderKit(pool, who, today, readOrder({ channels: [{ channel: "google_ads", account: google, budget: "10" }] }))).toMatchObject([{ ok: false }]);

  const form = readKitForm({ audience: "contractors", places: "Glendale, CA", radius: "20", what: "AC installation", link: "coolair.example", goal: "calls" }, false);
  if (!form.ok) throw new Error(form.error);
  const kit = await prepareKit(pool, cfg.tokenEncryptionKey!, who, { form: form.value, locale: "en", provider: null, metaAccount: null });
  if (!kit.ok) throw new Error(kit.error);
  expect(await loadKit(pool, company)).toMatchObject({ form: { places: "Glendale, CA" }, campaigns: [], kit: { problems: [] } });
  expect(await loadKit(pool, other)).toBeNull();

  const order = (phone: string, mediaId: string) =>
    readOrder({ channels: [{ channel: "google_ads", account: google, budget: "10" }, { channel: "meta_ads", account: meta, budget: "8" }], phone, search: kit.kit.search, feed: { ...kit.kit.feed, mediaId, interests: [{ id: "77", name: "Construction" }] } });
  expect((await orderKit(pool, who, today, order("", media))).map((r) => r.ok)).toEqual([false, false]);
  expect((await orderKit(pool, who, today, order("213 555 0100", ""))).map((r) => r.ok)).toEqual([true, false]);
  expect((await orderKit(pool, who, today, order("213 555 0100", media))).map((r) => r.ok)).toEqual([true, true]);

  const made = (await loadKit(pool, company))!;
  expect(made.campaigns).toHaveLength(3);
  expect(made.form.phone).toBe("213 555 0100");
  const rows = (await pool.query(`select c.status, c.phone, c.daily_budget::float as budget, c.targeting, c.options, c.search, a.platform from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id where c.company_id = $1 order by a.platform`, [company])).rows;
  expect(rows.map((r) => [r.platform, r.status, r.budget])).toEqual([["google_ads", "creating", 10], ["google_ads", "creating", 10], ["meta_ads", "creating", 8]]);
  expect(rows[2]).toMatchObject({ phone: "+12135550100", targeting: { area: "custom", places: [{ q: "Glendale, CA" }], radiusMiles: 20 }, options: { interests: [{ id: "77" }], category: "NONE" } });
  expect(rows[0].search.groups[0].keywords).toContain("ac installation for contractors");

  await pool.query(`delete from public.companies where id = $1`, [company]);
  expect(await loadKit(pool, company)).toBeNull();
});
