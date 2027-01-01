import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const later: (() => Promise<void>)[] = [];
vi.mock("next/server", async (real) => ({ ...(await real<typeof import("next/server")>()), after: (f: () => Promise<void>) => void later.push(f) }));
import { encryptSecret } from "@/server/crypto";
import { eraseLead, leadSettings, leadSummary, listLeads, saveLeads, saveLeadSettings, sendLeadAlerts, updateLead, type NewLead } from "@/server/leads";
import { leadSources, runLeadWork } from "@/server/leadSources";
import { saveDiscoveredAccounts } from "@/server/studio/accounts";
import { POST } from "@/app/api/leads/form/[token]/route";
import { cfg as base, createCompany, createVerifiedUser, pool } from "./helpers";

const cfg = { ...base, email: { ...base.email, resendApiKey: "re_x", from: "a@b.test" }, meta: { ...base.meta, appId: "1", appSecret: "s" } };
const KEY = cfg.tokenEncryptionKey!;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const call = (id: string, x: Partial<NewLead> = {}): NewLead => ({ source: "callrail", externalId: id, kind: "call", channel: "Google Ads", phone: "+12135550100", receivedAt: ago(30), missed: true, ...x });
const deadline = () => Date.now() + 30_000;

afterAll(async () => {
  await pool.end();
});

async function company(label: string) {
  const u = await createVerifiedUser(label);
  const id = await createCompany(u, "Cool Air");
  return { u, id, who: { companyId: id, workspaceId: u.workspaceId } };
}

describe("requests and calls", () => {
  it("one person is one line, a later answered call ends the waiting, the owner's marks stay, erased stays erased", async () => {
    const { id, who } = await company("leads1");
    expect(await saveLeads(pool, who, [call("1", { receivedAt: ago(60) }), call("2"), call("3", { phone: "+12135550199" })])).toBe(3);
    expect((await listLeads(pool, id, "new")).map((l) => [l.phoneKey, l.times])).toEqual(expect.arrayContaining([["+12135550100", 2], ["+12135550199", 1]]));
    expect((await leadSummary(pool, id)).waiting).toBe(2);

    await saveLeads(pool, who, [call("4", { missed: false, status: "talking", receivedAt: ago(5) })]);
    expect((await listLeads(pool, id, "new")).map((l) => l.phoneKey)).toEqual(["+12135550199"]);

    const [waiting] = await listLeads(pool, id, "new");
    await updateLead(pool, id, waiting!.id, { status: "won", amount: 450, note: "AC" });
    expect(await saveLeads(pool, who, [call("3", { phone: "+12135550199", name: "Ann" })])).toBe(0);
    const [won] = await listLeads(pool, id, "won");
    expect(won).toMatchObject({ name: "Ann", amount: 450, note: "AC" });
    expect((await leadSummary(pool, id)).channels).toEqual([{ source: "callrail", channel: "Google Ads", leads: 2, missed: 3, won: 1, money: 450 }]);

    const [talking] = await listLeads(pool, id, "talking");
    await eraseLead(pool, id, { id: talking!.id });
    await saveLeads(pool, who, [call("1"), call("2"), call("4")]);
    const left = await pool.query(`select count(*)::int as n from public.leads where company_id = $1 and phone_key = '+12135550100'`, [id]);
    expect(left.rows[0].n).toBe(0);
    // Somebody else's company cannot be changed with a known id.
    const other = await company("leads1b");
    expect(await updateLead(pool, other.id, won!.id, { status: "lost", amount: null, note: null })).toBe(false);
  });

  it("the public form: checks, limits, the place it came from, one letter to the owner", async () => {
    const { u, id, who } = await company("leads2");
    const s = await leadSettings(pool, who, "ru");
    expect((await leadSettings(pool, who)).token).toBe(s.token);
    const ip = randomUUID();
    const send = async (f: Record<string, string>, token = s.token) => {
      const body = new URLSearchParams({ lang: "es", from: "yelp", ...f });
      const r = await POST(new NextRequest(`http://x.test/api/leads/form/${token}`, { method: "POST", body, headers: { "x-forwarded-for": ip } }), { params: Promise.resolve({ token }) });
      return r.headers.get("location");
    };
    expect(await send({ phone: "12" })).toBe(`/f/${s.token}?lang=es&from=yelp&problem=phone`);
    expect(await send({ phone: "2135550100", company_site: "spam" })).toContain("ok=1");
    expect(await listLeads(pool, id, "all")).toEqual([]);
    expect(await send({ phone: "2135550100", name: "Ann", need: "AC" })).toContain("ok=1");
    expect(await listLeads(pool, id, "new")).toMatchObject([{ channel: "Yelp", name: "Ann", message: "AC" }]);
    expect(later).toHaveLength(1);
    for (let i = 0; i < 5; i++) await send({ phone: "2135550101" });
    expect(await send({ phone: "2135550102" })).toContain("problem=busy");
    await saveLeadSettings(pool, id, { formOn: false }, "ru");
    expect(await send({ phone: "2135550103" })).not.toContain("ok=1");
    expect(await send({ phone: "2135550103" }, "nosuchtoken12345")).not.toContain("ok=1");

    const mail: { to: string[]; subject: string }[] = [];
    const post = async (_: unknown, init?: RequestInit) => (mail.push(JSON.parse(String(init!.body))), json({ id: "m" }));
    expect(await sendLeadAlerts(pool, cfg, async () => json({}, 500), id)).toBe(0);
    expect(await sendLeadAlerts(pool, cfg, post, id)).toBe(1);
    expect(await sendLeadAlerts(pool, cfg, post, id)).toBe(0);
    expect(mail).toHaveLength(1);
    expect([mail[0]!.to].flat()).toEqual([u.email]);
    expect(mail[0]!.subject).toContain("Новые заявки: 6");
  });

  it("reads CallRail and the Facebook Page when due, keeps the error, and only for companies that allowed it", async () => {
    const { u, id, who } = await company("leads3");
    const conn = randomUUID();
    await pool.query(`insert into public.company_connections (id, company_id, workspace_id, provider_id, mode, status, external_account_id, external_account_name) values ($1, $2, $3, 'callrail', 'live', 'connected', '123/456', 'Cool Air')`, [conn, id, u.workspaceId]);
    await pool.query(`insert into public.connection_secrets (connection_id, workspace_id, company_id, ciphertext) values ($1, $2, $3, $4)`, [conn, u.workspaceId, id, encryptSecret("key", KEY, conn)]);
    const page = { platform: "facebook_page" as const, external_id: "5", name: "Page", details: {}, token: "page" };
    await saveDiscoveredAccounts(pool, KEY, { ...who, userId: u.id }, [page]);
    expect((await leadSources(pool, id)).map((x) => x.source)).toEqual(["callrail"]);
    await saveDiscoveredAccounts(pool, KEY, { ...who, userId: u.id }, [{ ...page, details: { leads: true } }]);
    expect((await leadSources(pool, id)).map((x) => x.source)).toEqual(["callrail", "meta_form"]);

    let down = true;
    const f = async (url: string) => {
      if (url.includes("callrail")) return down ? json({ error: "x" }, 401) : json({ total_pages: 1, calls: [{ id: "CAL1", start_time: ago(10), direction: "inbound", answered: false, customer_phone_number: "+12135550100", customer_name: "Ann", source: "Google Ads" }] });
      if (url.includes("leadgen_forms")) return json({ data: [{ id: "11" }] });
      return json({ data: [{ id: "L1", created_time: ago(5), platform: "fb", campaign_name: "AC", field_data: [{ name: "phone_number", values: ["+12135550155"] }] }] });
    };
    const mail = async () => json({ id: "m" });
    expect(await runLeadWork(pool, cfg, { deadline: deadline(), companyId: id, fetch: f, emailFetch: mail })).toEqual({ sources: 2, added: 1, emails: 1 });
    let rows = await leadSources(pool, id);
    expect(rows.map((x) => [x.source, Boolean(x.error), Boolean(x.last_at)])).toEqual([["callrail", true, false], ["meta_form", false, true]]);
    down = false;
    expect(await runLeadWork(pool, cfg, { deadline: deadline(), companyId: id, fetch: f, emailFetch: mail })).toEqual({ sources: 2, added: 1, emails: 1 });
    rows = await leadSources(pool, id);
    expect(rows.every((x) => !x.error && x.last_at)).toBe(true);
    expect((await listLeads(pool, id, "new")).map((l) => l.channel).sort()).toEqual(["Facebook · AC", "Google Ads"]);
    // Allowing again without request forms takes the Page off the list.
    await saveDiscoveredAccounts(pool, KEY, { ...who, userId: u.id }, [page]);
    expect((await leadSources(pool, id)).map((x) => x.source)).toEqual(["callrail"]);
    // Customers' data is closed to the browser role.
    expect((await u.client.from("leads").select("id")).data ?? []).toEqual([]);
    expect((await pool.query("select private.wake_leads() as n").catch((e) => ({ rows: [{ n: String(e.message) }] }))).rows[0].n).toBeDefined();
  });
});
