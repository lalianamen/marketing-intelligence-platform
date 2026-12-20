import { describe, expect, it, vi } from "vitest";
import {
  addSiteOwner,
  createGaProperty,
  createScopes,
  CREATE_ERRORS,
  findAccountByName,
  gaSnippet,
  getMetaTag,
  normalizeSite,
  provisionAccountTicket,
  tryVerify,
} from "@/server/connectors/googleCreate";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("create Google services from a connector", () => {
  it("normalizes the site address", () => {
    expect(normalizeSite("licena.us")).toBe("https://licena.us/");
    expect(normalizeSite("https://WWW.Example.com/page?x=1")).toBe("https://www.example.com/");
    expect(normalizeSite("http://example.com")).toBe("http://example.com/");
    expect(normalizeSite("localhost")).toBeNull();
    expect(normalizeSite("https://user:pw@example.com")).toBeNull();
    expect(normalizeSite("")).toBeNull();
  });

  it("asks only the scopes each service needs", () => {
    expect(createScopes("ga4", false)).toEqual(["https://www.googleapis.com/auth/analytics.readonly", "https://www.googleapis.com/auth/analytics.edit"]);
    expect(createScopes("ga4", true)).toContain("https://www.googleapis.com/auth/analytics.manage.users");
    expect(createScopes("google_search_console", false)).toContain("https://www.googleapis.com/auth/siteverification");
  });

  it("reuses the Analytics account named like the company", () => {
    expect(findAccountByName([{ id: "1", name: "Other" }, { id: "2", name: " Body  Shop " }], "body shop")?.id).toBe("2");
    expect(findAccountByName([{ id: "1", name: "Other" }], "Body Shop")).toBeNull();
  });

  it("asks Google for a terms ticket and builds the terms link", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(200, { accountTicketId: "abc123" }));
    const r = await provisionAccountTicket(f, "tok", { name: "Body Shop", regionCode: "us", redirectUri: "https://app/cb" });
    expect(r.tosUrl).toBe("https://analytics.google.com/analytics/web/?provisioningSignup=false#/termsofservice/abc123");
    const body = JSON.parse(f.mock.calls[0]![1].body);
    expect(body).toEqual({ account: { displayName: "Body Shop", regionCode: "US" }, redirectUri: "https://app/cb" });
  });

  it("creates a property and a web stream and returns the measurement id", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json(200, { name: "properties/987" }))
      .mockResolvedValueOnce(json(200, { webStreamData: { measurementId: "G-ABC123XYZ" } }));
    const r = await createGaProperty(f, "tok", { accountId: "55", name: "Body Shop", site: "https://shop.example/", timeZone: "America/Los_Angeles" });
    expect(r).toEqual({ propertyId: "987", measurementId: "G-ABC123XYZ" });
    expect(f.mock.calls[0]![0]).toBe("https://analyticsadmin.googleapis.com/v1beta/properties");
    expect(JSON.parse(f.mock.calls[0]![1].body).parent).toBe("accounts/55");
    expect(JSON.parse(f.mock.calls[1]![1].body).webStreamData.defaultUri).toBe("https://shop.example");
    expect(gaSnippet("G-ABC123XYZ")).toContain("gtag/js?id=G-ABC123XYZ");
  });

  it("says in plain words when an API is off", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(403, { error: { message: "Site Verification API has not been used in project 123 before or it is disabled", status: "PERMISSION_DENIED" } }));
    await expect(tryVerify(f, "tok", "https://a.example/", "ANALYTICS")).rejects.toThrow(CREATE_ERRORS.verifyApiOff);
  });

  it("treats 'token not found on the site' as not verified yet", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(400, { error: { message: "The necessary verification token could not be found on your site." } }));
    expect(await tryVerify(f, "tok", "https://a.example/", "META")).toEqual({ ok: false });
    const ok = vi.fn().mockResolvedValueOnce(json(200, { id: "https%3A%2F%2Fa.example%2F", owners: ["me@x.com"] }));
    expect(await tryVerify(ok, "tok", "https://a.example/", "ANALYTICS")).toEqual({ ok: true, id: "https%3A%2F%2Fa.example%2F" });
  });

  it("gets the meta tag and adds an owner without dropping the current ones", async () => {
    const tag = '<meta name="google-site-verification" content="abcdefghijklmnop_123" />';
    expect(await getMetaTag(vi.fn().mockResolvedValueOnce(json(200, { token: tag, method: "META" })), "tok", "https://a.example/")).toBe(tag);
    const f = vi.fn()
      .mockResolvedValueOnce(json(200, { id: "https%3A%2F%2Fa.example%2F", owners: ["me@x.com"], site: { identifier: "https://a.example/", type: "SITE" } }))
      .mockResolvedValueOnce(json(200, {}));
    await addSiteOwner(f, "tok", "https%3A%2F%2Fa.example%2F", "owner@x.com");
    expect(f.mock.calls[1]![0]).toBe("https://www.googleapis.com/siteVerification/v1/webResource/https%3A%2F%2Fa.example%2F");
    expect(JSON.parse(f.mock.calls[1]![1].body).owners).toEqual(["me@x.com", "owner@x.com"]);
  });
});
