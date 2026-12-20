import { describe, expect, it, vi } from "vitest";
import { BUSINESS_TYPES } from "@/lib/businessTypes";
import { PACKS, packFor, typesWithoutPack } from "@/lib/packs";
import { dashboardTemplate, sanitizeBlocks } from "@/lib/boards";
import { buildCatalog } from "@/lib/metricCatalog";
import { adDefaultsFrom } from "@/lib/studio/placeForm";
import { firstUserContent } from "@/server/assistant/chat";
import { buildGaql, buildLsaGaql, countLsaLeads, GoogleAdsConnector } from "@/server/connectors/googleAds";
import { sourceState } from "@/components/PackChecklist";

describe("business packs", () => {
  it("every business type belongs to exactly one pack", () => {
    expect(typesWithoutPack()).toEqual([]);
    const all = PACKS.flatMap((p) => p.types);
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual([...BUSINESS_TYPES].sort());
  });

  it("maps old types to directions; unknown types are Other", () => {
    expect(packFor("digital_products").id).toBe("saas");
    expect(packFor("b2b_leads").id).toBe("saas");
    expect(packFor("local_service").id).toBe("local");
    expect(packFor("retail_store").id).toBe("local");
    expect(packFor("ecommerce").id).toBe("products");
    expect(packFor("nonsense").id).toBe("other");
    expect(packFor(null).id).toBe("other");
  });

  it("local business gets its own dashboard; SaaS keeps the standard one", () => {
    const local = dashboardTemplate("local_service");
    expect(local.some((b) => b.series.some((s) => s.expr === "gads.lsa_leads"))).toBe(true);
    expect(sanitizeBlocks(local.map((b, i) => ({ ...b, id: `blk${i}x` })))).toHaveLength(local.length); // every widget survives cleaning
    expect(dashboardTemplate("digital_products")).toEqual(dashboardTemplate());
    // the template is a copy: changing it does not change the pack
    expect(local[0]!.type).toBe("zones"); // a local business sees its zones first
    dashboardTemplate("local_service")[1]!.series[0]!.expr = "changed";
    expect(dashboardTemplate("local_service")[1]!.series[0]!.expr).toBe("x.ad_spend");
  });

  it("Local Services leads count as leads", () => {
    const cat = buildCatalog(["google_ads"]);
    const leads = cat.find((m) => m.id === "x.leads");
    expect(cat.some((m) => m.id === "gads.lsa_leads")).toBe(true);
    expect(leads?.sumOf).toContain("gads.lsa_leads");
  });

  it("the pack's starting ad goal applies only when nothing was saved", () => {
    expect(adDefaultsFrom(undefined, "calls").goal).toBe("calls");
    expect(adDefaultsFrom({ goal: "traffic" }, "calls").goal).toBe("traffic");
    expect(adDefaultsFrom(undefined).goal).toBe("traffic");
    expect(packFor("local_service").adGoal?.meta_ads).toBe("calls");
  });

  it("the assistant hears the direction and its notes", () => {
    const text = firstUserContent({ name: "Cool Air", website: null, timezone: "America/Los_Angeles", business_type: "local_service" }, "2026-12-20", "How are leads?");
    expect(text).toContain("Business type: Local business / Local service business");
    expect(text).toContain("About this kind of business:");
    expect(text).toMatch(/seasonal/);
    expect(text.endsWith("Question: How are leads?")).toBe(true);
  });

  it("checklist states: connected, problem, coming, to do", () => {
    const pack = packFor("local_service");
    const gads = pack.sources.find((s) => s.provider === "google_ads")!;
    const calls = pack.sources.find((s) => s.provider === "field_service_crm")!;
    expect(sourceState(gads, [])).toBe("todo");
    expect(sourceState(gads, [{ provider_id: "google_ads", mode: "live", status: "connected" }])).toBe("connected");
    expect(sourceState(gads, [{ provider_id: "google_ads", mode: "live", status: "expired" }])).toBe("problem");
    expect(sourceState(gads, [{ provider_id: "google_ads", mode: "simulated", status: "connected" }])).toBe("todo");
    expect(sourceState(calls, [])).toBe("soon");
    for (const s of pack.sources.filter((x) => x.soon)) expect(s.meanwhile).toBeTruthy(); // never a dead end
  });
});

describe("Google Ads: Local Services leads", () => {
  it("asks for the channel type and never for contact details", () => {
    expect(buildGaql("2026-11-01", "2026-11-02")).toContain("campaign.advertising_channel_type");
    expect(buildLsaGaql()).toContain("FROM local_services_lead");
    expect(buildLsaGaql()).not.toMatch(/contact_details|note\./);
  });

  it("counts leads per campaign and day inside the window, by kind; wiped-out leads are not counted", () => {
    const lead = (id: string, at: string, type: string, extra: Record<string, unknown> = {}) => ({ localServicesLead: { id, creationDateTime: at, leadType: type, leadStatus: "NEW", ...extra }, campaign: { id: "77", name: "LSA" } });
    const days = countLsaLeads(
      [
        lead("1", "2026-11-01 09:00:00", "PHONE_CALL", { leadCharged: true }),
        lead("2", "2026-11-01 15:30:00", "MESSAGE"),
        lead("3", "2026-11-02 08:00:00", "BOOKING"),
        lead("4", "2026-11-02 09:00:00", "PHONE_CALL", { leadStatus: "WIPED_OUT" }),
        lead("5", "2026-10-31 23:59:00", "PHONE_CALL"),
        { localServicesLead: { id: "6" } },
      ],
      "2026-11-01",
      "2026-11-02",
    );
    expect(days).toEqual([
      { campaignId: "77", campaignName: "LSA", date: "2026-11-01", leads: 2, phone_calls: 1, messages: 1, bookings: 0, other: 0, charged: 1 },
      { campaignId: "77", campaignName: "LSA", date: "2026-11-02", leads: 1, phone_calls: 0, messages: 0, bookings: 1, other: 0, charged: 0 },
    ]);
  });

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const token = () => json(200, { access_token: "at", expires_in: 3600 });
  const ctx = { window: { from: "2026-11-01", to: "2026-11-02" }, externalAccountId: "1234567890", companyId: "c", companyTimezone: "America/Los_Angeles", credentials: { refreshToken: "rt" }, now: new Date("2026-11-03T12:00:00Z") };
  const customer = { id: "1234567890", descriptiveName: "Cool Air", currencyCode: "USD", timeZone: "America/Los_Angeles" };

  it("puts LSA leads on the campaign rows and adds a row for a day with leads but no spend", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(
        json(200, [
          {
            results: [
              { segments: { date: "2026-11-01" }, customer, campaign: { id: "77", name: "LSA", advertisingChannelType: "LOCAL_SERVICES" }, metrics: { costMicros: "60000000", impressions: "10", clicks: "2" } },
              { segments: { date: "2026-11-01" }, customer, campaign: { id: "5", name: "Search", advertisingChannelType: "SEARCH" }, metrics: { costMicros: "1000000" } },
            ],
          },
        ]),
      )
      .mockResolvedValueOnce(
        json(200, [
          {
            results: [
              { localServicesLead: { id: "1", creationDateTime: "2026-11-01 10:00:00", leadType: "PHONE_CALL", leadStatus: "BOOKED", leadCharged: true }, campaign: { id: "77", name: "LSA" } },
              { localServicesLead: { id: "2", creationDateTime: "2026-11-02 10:00:00", leadType: "MESSAGE", leadStatus: "NEW" }, campaign: { id: "77", name: "LSA" } },
            ],
          },
        ]),
      )
      .mockResolvedValueOnce(json(200, [{ results: [] }])) // ads by city: none;
    const c = new GoogleAdsConnector({ clientId: "id", clientSecret: "s", apiVersion: "v26", fetch: f });
    const out = await c.fetchDaily(ctx);
    const lsa1 = out.records.find((r) => r.campaign_id === "77" && r.date === "2026-11-01")!;
    const lsa2 = out.records.find((r) => r.campaign_id === "77" && r.date === "2026-11-02")!;
    const search = out.records.find((r) => r.campaign_id === "5")!;
    expect(lsa1.metrics).toMatchObject({ spend: 60, leads: 1 });
    expect(lsa1.raw.local_services_leads).toMatchObject({ phone_calls: 1, charged: 1 });
    expect(lsa2.metrics).toMatchObject({ spend: 0, clicks: 0, leads: 1 });
    expect(lsa2).toMatchObject({ account_name: "Cool Air", currency: "USD" });
    expect(search.metrics.leads).toBeNull(); // not an LSA campaign: leads are not tracked there
    expect(out.notes).toEqual([]);
    expect(f).toHaveBeenCalledTimes(4);
  });

  it("no LSA campaign: no second query", async () => {
    const f = vi.fn().mockResolvedValueOnce(token()).mockResolvedValueOnce(json(200, [{ results: [{ segments: { date: "2026-11-01" }, customer, campaign: { id: "5", name: "Search", advertisingChannelType: "SEARCH" }, metrics: {} }] }]))
      .mockResolvedValueOnce(json(200, [{ results: [] }]));
    const c = new GoogleAdsConnector({ clientId: "id", clientSecret: "s", apiVersion: "v26", fetch: f });
    await c.fetchDaily(ctx);
    expect(f).toHaveBeenCalledTimes(3); // campaigns + ads by city, no LSA query
  });

  it("a failing leads query keeps the ad numbers and leaves a note", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(json(200, [{ results: [{ segments: { date: "2026-11-01" }, customer, campaign: { id: "77", name: "LSA", advertisingChannelType: "LOCAL_SERVICES" }, metrics: { costMicros: "5000000" } }] }]))
      .mockResolvedValueOnce(json(400, { error: { status: "INVALID_ARGUMENT", message: "bad query" } }))
      .mockResolvedValueOnce(json(200, [{ results: [] }]));
    const c = new GoogleAdsConnector({ clientId: "id", clientSecret: "s", apiVersion: "v26", fetch: f });
    const out = await c.fetchDaily(ctx);
    expect(out.records[0]!.metrics.spend).toBe(5);
    expect(out.notes[0]).toMatch(/Local Services leads did not load/);
  });
});

describe("niches inside a pack", async () => {
  const { nicheFor, assistantHints } = await import("@/lib/packs");
  it("a body shop is recognised from the Industry text and gets its own AI notes and questions", () => {
    for (const text of ["Auto body shop", "Collision repair", "body shop", "Кузовной ремонт", "Paint & body"]) expect(nicheFor("local_service", text)?.id).toBe("body_shop");
    expect(nicheFor("local_service", "HVAC services")).toBeNull();
    expect(nicheFor("digital_products", "body shop")).toBeNull(); // only inside its pack
    const h = assistantHints("local_service", "Auto body shop");
    expect(h.notes.length).toBeGreaterThan(assistantHints("local_service", "HVAC").notes.length);
    expect(h.questions[0]).toMatch(/body shop near me/);
    expect(firstUserContent({ name: "Shop", website: null, timezone: "America/Los_Angeles", business_type: "local_service", industry: "Collision repair" }, "2026-12-20", "q")).toMatch(/Industry: Collision repair[\s\S]*DRP/);
  });
});
