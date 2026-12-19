import { describe, expect, it, vi } from "vitest";
import { ADS_ERRORS, adsAccountId, adsErrorFromBody, listAdsCustomers, parseAdsAccountId } from "@/server/connectors/google";
import { GoogleAdsConnector } from "@/server/connectors/googleAds";
import { adsIds } from "@/server/studio/google";
import { loadConfig } from "@/server/config";
import { applyPlatformKeys } from "@/server/platformKeys";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (body: unknown) => json(200, body);
const adsFailure = (code: Record<string, string>, status = 403) =>
  json(status, { error: { code: status, status: "PERMISSION_DENIED", message: "The caller does not have permission", details: [{ "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure", errors: [{ errorCode: code, message: "x" }] }] } });

describe("Google Ads account ids", () => {
  it("keeps the manager (login-customer-id) next to the client account", () => {
    expect(adsAccountId("1234567890", "9876543210")).toBe("1234567890~9876543210");
    expect(adsAccountId("1234567890", "1234567890")).toBe("1234567890");
    expect(adsAccountId("1234567890")).toBe("1234567890");
    expect(parseAdsAccountId("123-456-7890~987-654-3210")).toEqual({ customerId: "1234567890", loginCustomerId: "9876543210" });
    expect(parseAdsAccountId("1234567890")).toEqual({ customerId: "1234567890", loginCustomerId: null });
    expect(parseAdsAccountId("12345")).toBeNull();
    expect(adsIds("1234567890~9876543210")).toEqual({ cid: "1234567890", login: "9876543210" });
  });
});

describe("Google Ads errors in plain words", () => {
  it("names the missing step", () => {
    expect(adsErrorFromBody(403, JSON.stringify({ error: { details: [{ reason: "SERVICE_DISABLED" }] } }))?.message).toBe(ADS_ERRORS.apiOff);
    expect(adsErrorFromBody(403, '{"errorCode":{"authorizationError":"DEVELOPER_TOKEN_NOT_APPROVED"}}')?.message).toBe(ADS_ERRORS.testOnly);
    expect(adsErrorFromBody(403, '{"errorCode":{"authorizationError":"USER_PERMISSION_DENIED"}}')).toMatchObject({ code: "permission_denied", message: ADS_ERRORS.noAccess });
    expect(adsErrorFromBody(403, '{"errorCode":{"authorizationError":"CUSTOMER_NOT_ENABLED"}}')?.message).toBe(ADS_ERRORS.notEnabled);
    expect(adsErrorFromBody(500, "boom")).toBeNull();
  });
});

describe("Google Ads discovery", () => {
  it("lists client accounts under a manager with the manager as login id, without duplicates", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(ok({ resourceNames: ["customers/1111111111", "customers/9999999999"] }))
      .mockResolvedValueOnce(ok({ results: [{ customer: { descriptiveName: "LICENA Ads", manager: false } }] }))
      .mockResolvedValueOnce(ok({ results: [{ customer: { descriptiveName: "Agency MCC", manager: true } }] }))
      .mockResolvedValueOnce(
        ok({
          results: [
            { customerClient: { id: "2222222222", descriptiveName: "HVAC client", manager: false } },
            { customerClient: { id: "1111111111", descriptiveName: "LICENA Ads", manager: false } },
            { customerClient: { id: "3333333333", manager: false } },
          ],
        }),
      );
    const r = await listAdsCustomers("tok", { apiVersion: "v26", fetch: f });
    expect(r).toEqual([
      { id: "1111111111", name: "LICENA Ads", group: null },
      { id: "2222222222~9999999999", name: "HVAC client", group: "Agency MCC" },
      { id: "3333333333~9999999999", name: "Google Ads 333-333-3333", group: "Agency MCC" },
    ]);
    const clientsCall = f.mock.calls[3]!;
    expect(String(clientsCall[0])).toBe("https://googleads.googleapis.com/v26/customers/9999999999/googleAds:search");
    expect((clientsCall[1] as { headers: Record<string, string> }).headers["login-customer-id"]).toBe("9999999999");
    expect(JSON.parse(String((clientsCall[1] as RequestInit).body)).query).toContain("FROM customer_client");
  });

  it("a Google account without Google Ads gives an empty list (plain message later)", async () => {
    const f = vi.fn().mockResolvedValueOnce(adsFailure({ authenticationError: "NOT_ADS_USER" }, 401));
    expect(await listAdsCustomers("tok", { apiVersion: "v26", fetch: f })).toEqual([]);
  });

  it("test-only API access is reported, not hidden behind an id-only account", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(ok({ resourceNames: ["customers/1111111111"] }))
      .mockResolvedValue(adsFailure({ authorizationError: "DEVELOPER_TOKEN_NOT_APPROVED" }));
    await expect(listAdsCustomers("tok", { apiVersion: "v26", fetch: f })).rejects.toMatchObject({ message: ADS_ERRORS.testOnly });
  });
});

describe("Google Ads data connector", () => {
  it("sends the manager from the saved account id as login-customer-id", async () => {
    const f = vi.fn().mockResolvedValueOnce(ok({ access_token: "a" })).mockResolvedValueOnce(ok([{ results: [] }]));
    const c = new GoogleAdsConnector({ clientId: "id", clientSecret: "s", apiVersion: "v26", loginCustomerId: "1112223333", fetch: f });
    await c.fetchDaily({
      externalAccountId: "2222222222~9999999999",
      credentials: { refreshToken: "r" },
      window: { from: "2026-12-01", to: "2026-12-02" },
      companyTimezone: "America/Los_Angeles",
    } as never);
    expect(String(f.mock.calls[1]![0])).toBe("https://googleads.googleapis.com/v26/customers/2222222222/googleAds:searchStream");
    expect(((f.mock.calls[1]![1] as RequestInit).headers as Record<string, string>)["login-customer-id"]).toBe("9999999999");
  });

  it("an account without access shows the plain reason", async () => {
    const f = vi.fn().mockResolvedValueOnce(ok({ access_token: "a" })).mockResolvedValueOnce(adsFailure({ authorizationError: "USER_PERMISSION_DENIED" }));
    const c = new GoogleAdsConnector({ clientId: "id", clientSecret: "s", apiVersion: "v26", fetch: f });
    await expect(
      c.fetchDaily({ externalAccountId: "1234567890", credentials: { refreshToken: "r" }, window: { from: "2026-12-01", to: "2026-12-02" }, companyTimezone: "UTC" } as never),
    ).rejects.toMatchObject({ code: "permission_denied", message: ADS_ERRORS.noAccess });
  });
});

describe("Platform setup: Google Ads switch", () => {
  it("a saved switch turns Google Ads on; '-' means no developer token", () => {
    const base = loadConfig({} as NodeJS.ProcessEnv);
    expect(base.google.adsEnabled).toBe(false);
    const on = applyPlatformKeys(base, { google_ads: { clientId: "enabled", secret: "-" } });
    expect(on.google.adsEnabled).toBe(true);
    expect(on.google.adsDeveloperToken).toBeUndefined();
    expect(base.google.adsEnabled).toBe(false);
    const legacy = ["legacy", "dev", "token"].join("_");
    expect(applyPlatformKeys(base, { google_ads: { clientId: "enabled", secret: legacy } }).google.adsDeveloperToken).toBe(legacy);
  });
});
