import { describe, expect, it, vi } from "vitest";
import { formPlace, phoneKey, PUBLIC_TEXT, publicLang, showPhone } from "@/lib/leads";
import { adDefaultsFrom } from "@/lib/studio/placeForm";
import { DEFAULT_AD_OPTIONS, metaAdProblem } from "@/lib/studio/adOptions";
import { DEFAULT_TARGETING } from "@/lib/studio/targeting";
import { leadEmail, type Lead } from "@/server/leads";
import { callRailLeads, lsaLeads, metaLeads } from "@/server/leadSources";
import { buildMetaCampaign, metaStudioDialogUrl, type MetaApp } from "@/server/studio/meta";
import { metaPageLeads } from "@/server/studio/metaLeads";
import type { CampaignJob } from "@/server/studio/types";

const APP: MetaApp = { appId: "1", appSecret: "s", apiVersion: "v27.0", redirectUri: "https://x.test/cb" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe("requests: small rules", () => {
  it("knows one phone in any spelling", () => {
    expect([phoneKey("(213) 555-0100"), phoneKey("1 213 555 0100"), phoneKey("+12135550100")]).toEqual(["+12135550100", "+12135550100", "+12135550100"]);
    expect([phoneKey("555-0100"), phoneKey(""), phoneKey("Anonymous"), phoneKey("+374 91 123456")]).toEqual([null, null, null, "+37491123456"]);
    expect(showPhone("+12135550100", "x")).toBe("(213) 555-0100");
  });
  it("picks the visitor's language and only known places", () => {
    expect([publicLang("es", "ru"), publicLang("xx", "hy-AM,en;q=0.5"), publicLang(undefined, "de,fr"), publicLang("toString", null)]).toEqual(["es", "hy", "en", "en"]);
    expect([formPlace("yelp"), formPlace("toString"), formPlace(null)]).toEqual(["yelp", null, null]);
    for (const x of Object.values(PUBLIC_TEXT)) expect(x.consent).toContain("{company}");
  });
});

describe("requests from the sources", () => {
  it("CallRail: a missed call waits, a voicemail counts as missed, outgoing calls are left out", () => {
    const base = { start_time: "2026-12-30T10:00:00.000-08:00", direction: "inbound", customer_phone_number: "+12135550100", source: "Google Ads" };
    const r = callRailLeads([{ ...base, id: 1, answered: true, duration: 90 }, { ...base, id: 2, answered: false }, { ...base, id: 3, answered: true, voicemail: true }, { ...base, id: 4, direction: "outbound" }, { ...base, id: 5, answered: true, lead_status: "not_a_lead" }]);
    expect(r.map((x) => [x.externalId, x.status, x.missed])).toEqual([["1", "talking", false], ["2", "new", true], ["3", "new", true], ["5", "lost", false]]);
    expect(r[0]!.receivedAt).toBe("2026-12-30T18:00:00.000Z");
  });
  it("Google Local Services: account time zone, erased people, old ones left out", () => {
    const row = (id: string, at: string, leadStatus: string) => ({ customer: { timeZone: "America/Los_Angeles" }, localServicesLead: { id, creationDateTime: at, leadType: "MESSAGE", leadStatus, contactDetails: { phoneNumber: "+12135550100", consumerName: "Ann" } } });
    const r = lsaLeads([row("1", "2026-12-30 10:00:00", "NEW"), row("2", "2026-12-30 10:00:00", "WIPED_OUT"), row("3", "2026-10-01 10:00:00", "NEW"), { localServicesLead: {} }], new Date("2026-12-01T00:00:00Z"));
    expect(r.map((x) => [x.externalId, x.kind, x.status, x.erased, x.receivedAt])).toEqual([["1", "message", "new", false, "2026-12-30T18:00:00.000Z"], ["2", "message", "new", true, "2026-12-30T18:00:00.000Z"]]);
  });
  it("Meta: name, phone, the owner's question and answers of other forms", () => {
    const [a, b] = metaLeads([
      { id: "7", created: "2026-12-30T18:00:00+0000", platform: "ig", campaign: "AC repair", answers: [{ name: "full_name", value: "Ann" }, { name: "phone_number", value: "+12135550100" }, { name: "need", value: "AC is leaking" }] },
      { id: "8", created: "2026-12-30T18:00:00+0000", platform: "", campaign: "", answers: [{ name: "first_name", value: "Bo" }, { name: "last_name", value: "Li" }, { name: "car_model", value: "Civic" }] },
    ]);
    expect(a).toMatchObject({ channel: "Instagram · AC repair", name: "Ann", phone: "+12135550100", message: "AC is leaking" });
    expect(b).toMatchObject({ channel: "Facebook / Instagram", name: "Bo Li", message: "car model: Civic" });
  });
  it("Meta: reads every form of the Page once and does without the ad's fields when refused", async () => {
    const seen: string[] = [];
    const f = vi.fn(async (url: string) => {
      const u = new URL(url);
      seen.push(`${u.pathname} ${u.searchParams.get("fields")}`);
      if (u.pathname.endsWith("/leadgen_forms")) return json({ data: [{ id: "11" }, { id: "12" }] });
      if (u.searchParams.get("fields")!.includes("campaign_name")) return json({ error: { code: 200, message: "no" } }, 403);
      return json({ data: [{ id: `l${u.pathname}`, created_time: "2026-12-30T18:00:00+0000", field_data: [{ name: "email", values: ["a@b.test"] }] }] });
    });
    const r = await metaPageLeads(f, APP, { id: "5", token: "page" }, [{ id: "12", page: "5" }, { id: "13", page: "5" }, { id: "99", page: "6" }], new Date(0));
    expect(r).toHaveLength(3);
    expect(r[0]!.answers).toEqual([{ name: "email", value: "a@b.test" }]);
    expect(seen.some((s) => s.includes("/99/"))).toBe(false);
  });
});

describe("the e-mail about a request", () => {
  const lead: Lead = { id: "1", source: "form", kind: "form", channel: "Instagram", name: "<b>Ann</b>\nBcc: x", phone: "2135550100", phoneKey: "+12135550100", email: null, message: "AC & heat", city: null, missed: false, seconds: null, receivedAt: "2026-12-30T18:00:00.000Z", status: "new", amount: null, note: null, times: 1 };
  it("is safe, in the owner's language and time, with a tap-to-call number", () => {
    const m = leadEmail("https://p.test/", "Cool Air", "America/Los_Angeles", "ru", [lead]);
    expect(m.subject).toBe("Cool Air: Заявка, <b>Ann</b> Bcc: x, (213) 555-0100");
    expect(m.html).toContain('href="tel:+12135550100"');
    expect(m.html).toContain("AC &amp; heat");
    expect(m.html).not.toContain("<b>");
    expect(m.text).toContain("10:00");
    expect(m.text).toContain("https://p.test/app/leads");
    expect(leadEmail("https://p.test", "Cool Air", "UTC", "en", [lead, lead]).subject).toBe("Cool Air: New requests: 2");
  });
});

describe("Meta ad with a request form", () => {
  it("asks Facebook for the extra permissions only when told to", () => {
    const scope = (...a: boolean[]) => new URL(metaStudioDialogUrl(APP, "st", ...a)).searchParams.get("scope")!;
    expect(scope(true)).not.toContain("leads_retrieval");
    expect(scope(false, true)).toMatch(/ads_management,leads_retrieval,pages_manage_ads$/);
  });
  it("says what is missing before anything is created", () => {
    const why = (age: number, leads: boolean) => metaAdProblem("leads", DEFAULT_AD_OPTIONS, { ...DEFAULT_TARGETING, ageMin: age }, { hasInstagram: true, leads });
    expect([why(18, true), why(18, false), why(16, true)]).toEqual([null, expect.stringContaining("Allow requests"), expect.stringContaining("18")]);
  });
  it("makes the form with the Page's token once, then the ad that opens it", async () => {
    const calls: { path: string; body: Record<string, unknown>; token: string | null }[] = [];
    const f = async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      const path = u.pathname.replace("/v27.0", "");
      if (init?.method !== "POST") return json(u.searchParams.get("fields") === "access_token" ? { access_token: "PAGE" } : { data: [] });
      calls.push({ path, body: JSON.parse(String(init.body)), token: u.searchParams.get("access_token") });
      return json(path.endsWith("adimages") ? { images: { a: { hash: "H" } } } : { id: `id${calls.length}` });
    };
    const job = (state: Record<string, unknown>): CampaignJob => ({
      account: { id: "a", platform: "meta_ads", external_id: "act_9", name: "Ads", token: "USER", details: { page_id: "5", leads: true } },
      campaign: { id: "abcdef12-0000", name: "AC", goal: "leads", businessName: "Cool Air", headline: "H", primaryText: "T", linkUrl: null, privacyUrl: "https://p.test/f/t/privacy", phone: null, dailyBudget: 10, currency: "USD", startAt: new Date(), endAt: null,
        targeting: { ...DEFAULT_TARGETING, area: "united_states" }, budgetType: "daily", options: { ...adDefaultsFrom(null).options, leadQuestion: "What to fix?", button: "SHOP_NOW" } },
      media: [{ id: "m", kind: "image", url: "u", file_name: "a.jpg", mime_type: "image/jpeg" } as never], logo: null, youtubeIds: {}, state, readFile: async () => Buffer.from("x"), fetch: f,
    }) as unknown as CampaignJob;
    const first = await buildMetaCampaign(APP, job({}));
    expect(first).toMatchObject({ done: false, state: { image_hash: "H", form_id: "id2", form_page: "5" } });
    const done = await buildMetaCampaign(APP, job(first.state!));
    const forms = calls.filter((c) => c.path === "/5/leadgen_forms");
    expect(forms).toHaveLength(1);
    expect(forms[0]).toMatchObject({ token: "PAGE", body: { locale: "EN_US", privacy_policy: { url: "https://p.test/f/t/privacy" }, questions: [{ type: "FULL_NAME" }, { type: "PHONE" }, { type: "CUSTOM", label: "What to fix?" }], thank_you_page: { button_type: "NONE" } } });
    expect(calls.find((c) => c.path.endsWith("/campaigns"))!.body.objective).toBe("OUTCOME_LEADS");
    expect(calls.find((c) => c.path.endsWith("/adsets"))!.body).toMatchObject({ optimization_goal: "LEAD_GENERATION", destination_type: "ON_AD", promoted_object: { page_id: "5" } });
    const story = (calls.find((c) => c.path.endsWith("/adcreatives"))!.body.object_story_spec as { link_data: { call_to_action: unknown } }).link_data;
    expect(story.call_to_action).toEqual({ type: "LEARN_MORE", value: { link: "https://fb.me/", lead_gen_form_id: "id2" } });
    expect(done).toMatchObject({ done: true, state: { form_id: "id2" } });
  });
});
