import { describe, expect, it, vi } from "vitest";
import { CallRailConnector, countCalls, listCallRailTargets, parseCallRailId } from "@/server/connectors/callrail";
import { buildCatalog } from "@/lib/metricCatalog";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ctx = { window: { from: "2026-12-01", to: "2026-12-02" }, externalAccountId: "ACC123/COM456", companyId: "c", companyTimezone: "America/Los_Angeles", credentials: { refreshToken: "k".repeat(32) }, now: new Date("2026-12-03T12:00:00Z") };

describe("CallRail", () => {
  it("reads account and company ids", () => {
    expect(parseCallRailId("ACC123")).toEqual({ account: "ACC123", company: null });
    expect(parseCallRailId("ACC123/COM456")).toEqual({ account: "ACC123", company: "COM456" });
    expect(parseCallRailId("ACC123/../x")).toBeNull();
  });

  it("counts inbound calls per day and source; outbound calls are not leads", () => {
    const m = countCalls(
      [
        { start_time: "2026-12-01T09:00:00-08:00", answered: true, duration: 120, direction: "inbound", source: "Google My Business", first_call: true },
        { start_time: "2026-12-01T10:00:00-08:00", answered: false, voicemail: true, duration: 30, direction: "inbound", source: "Google My Business", first_call: false },
        { start_time: "2026-12-01T11:00:00-08:00", answered: true, duration: 60, direction: "outbound", source: "Google My Business" },
        { start_time: "2026-12-02T11:00:00-08:00", answered: true, duration: 60, direction: "inbound", source: "Google Ads" },
        { start_time: "2026-11-30T11:00:00-08:00", answered: true, direction: "inbound", source: "Google Ads" },
      ],
      "2026-12-01",
      "2026-12-02",
    );
    expect(m.get("2026-12-01|google my business")).toMatchObject({ calls: 2, answered: 1, missed: 1, voicemails: 1, first: 1, firstKnown: true, seconds: 150 });
    expect(m.get("2026-12-02|google ads")).toMatchObject({ calls: 1, firstKnown: false });
    expect(m.size).toBe(2);
  });

  it("loads every page, sends the key as CallRail asks, keeps no caller details", async () => {
    const call = (day: string, extra: Record<string, unknown> = {}) => ({ start_time: `2026-12-0${day}T09:00:00-08:00`, answered: true, duration: 90, direction: "inbound", source: "Website", customer_name: "John Smith", customer_phone_number: "+18185550100", ...extra });
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(200, { page: 1, total_pages: 2, calls: [call("1"), call("1", { answered: false })] }))
      .mockResolvedValueOnce(json(200, { page: 2, total_pages: 2, calls: [call("2")] }));
    const out = await new CallRailConnector({ fetch: f }).fetchDaily(ctx);
    expect(f).toHaveBeenCalledTimes(2);
    const url = String(f.mock.calls[0]![0]);
    expect(url).toContain("/v3/a/ACC123/calls.json?");
    expect(url).toContain("company_id=COM456");
    expect(url).toContain("time_zone=America%2FLos_Angeles");
    expect(((f.mock.calls[0]![1] as RequestInit).headers as Record<string, string>).authorization).toBe(`Token token="${"k".repeat(32)}"`);
    expect(out.records).toHaveLength(2);
    expect(out.records[0]!.metrics.leads).toBe(2);
    expect(out.records[0]!.raw).toMatchObject({ calls: 2, answered: 1, missed: 1, average_seconds: 90 });
    expect(JSON.stringify(out.records)).not.toMatch(/John|8185550100/);
  });

  it("asks again without extra fields when the account rejects them", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(400, { error: "unknown field" })).mockResolvedValueOnce(json(200, { total_pages: 1, calls: [] }));
    const out = await new CallRailConnector({ fetch: f }).fetchDaily(ctx);
    expect(String(f.mock.calls[0]![0])).toContain("fields=");
    expect(String(f.mock.calls[1]![0])).not.toContain("fields=");
    expect(out.notes[0]).toMatch(/did not return call sources/);
  });

  it("a wrong key is an expired sign-in, not a silent empty load", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(401, { error: "HTTP Token: Access denied." }));
    await expect(new CallRailConnector({ fetch: f }).fetchDaily(ctx)).rejects.toMatchObject({ code: "auth_expired" });
  });

  it("lists one target per account, or one per company when there are several", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(200, { accounts: [{ id: "ACC1", name: "Agency" }] }))
      .mockResolvedValueOnce(json(200, { companies: [{ id: "COM1", name: "Glendale Body Shop" }, { id: "COM2", name: "Other" }] }));
    expect(await listCallRailTargets(f, "k")).toEqual([
      { id: "ACC1/COM1", name: "Glendale Body Shop (Agency)" },
      { id: "ACC1/COM2", name: "Other (Agency)" },
    ]);
  });

  it("real calls replace Business Profile call taps in Leads and calls (no double count)", () => {
    const both = buildCatalog(["google_business_profile", "callrail"]).find((m) => m.id === "x.leads")!;
    expect(both.sumOf).toContain("callrail.calls");
    expect(both.sumOf).not.toContain("gbp.contacts");
    expect(buildCatalog(["google_business_profile"]).find((m) => m.id === "x.leads")!.sumOf).toContain("gbp.contacts");
  });
});
