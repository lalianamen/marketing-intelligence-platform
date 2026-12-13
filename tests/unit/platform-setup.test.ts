import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "@/server/config";
import { applyPlatformKeys } from "@/server/platformKeys";
import { checkGoogleClient, checkMetaKeys, checkTikTokAdsKeys, checkTikTokKeys } from "@/server/platformCheck";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("Platform setup: saved app keys", () => {
  it("saved keys win over the environment, the rest stays as it was", () => {
    const base = loadConfig({ META_APP_ID: "1", META_APP_SECRET: "env", TIKTOK_CLIENT_KEY: "tk", TIKTOK_CLIENT_SECRET: "ts" } as unknown as NodeJS.ProcessEnv);
    const cfg = applyPlatformKeys(base, { meta: { clientId: "999", secret: "db" }, tiktok_ads: { clientId: "777", secret: "ads" } });
    expect(cfg.meta).toMatchObject({ appId: "999", appSecret: "db", apiVersion: base.meta.apiVersion });
    expect(cfg.studio.tiktok).toMatchObject({ clientKey: "tk", clientSecret: "ts" });
    expect(cfg.studio.tiktokAds).toMatchObject({ appId: "777", secret: "ads" });
    expect(base.meta.appId).toBe("1"); // the original object is not changed
  });
});

describe("Platform setup: live key checks", () => {
  it("Meta: accepted keys return the app name; the secret never shows in the answer", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json({ access_token: "app|token" }))
      .mockResolvedValueOnce(json({ name: "LICENA Studio", id: "123456789012345" }));
    const r = await checkMetaKeys("123456789012345", "s3cret-value", "v27.0", f as never);
    expect(r).toEqual({ ok: true, message: "Meta accepted the keys of the app “LICENA Studio”." });
    expect(String(f.mock.calls[0]![0])).toContain("grant_type=client_credentials");
  });

  it("Meta: wrong secret and malformed id are explained", async () => {
    const f = vi.fn().mockResolvedValue(json({ error: { message: "Error validating client secret." } }, 400));
    const r = await checkMetaKeys("123456789012345", "bad", "v27.0", f as never);
    expect(r.ok).toBe(false);
    expect(r.message).toContain("Error validating client secret");
    expect((await checkMetaKeys("abc", "x", "v27.0", f as never)).ok).toBe(false);
  });

  it("TikTok: client token means the keys are right", async () => {
    const ok = vi.fn().mockResolvedValue(json({ access_token: "clt.x", expires_in: 7200 }));
    expect((await checkTikTokKeys("aw123", "sec", ok as never)).ok).toBe(true);
    const bad = vi.fn().mockResolvedValue(json({ error: "invalid_client", error_description: "Client key or secret is incorrect." }, 401));
    const r = await checkTikTokKeys("aw123", "sec", bad as never);
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toContain("Client key or secret is incorrect");
  });

  it("TikTok ads: shape check only", () => {
    expect(checkTikTokAdsKeys("7123456789012345678", "0123456789abcdef0123").ok).toBe(true);
    expect(checkTikTokAdsKeys("app", "0123456789abcdef0123").ok).toBe(false);
    expect(checkTikTokAdsKeys("7123456789012345678", "short").ok).toBe(false);
  });

  it("Google: invalid_grant means the client is known; invalid_client means wrong keys", async () => {
    const known = vi.fn().mockResolvedValue(json({ error: "invalid_grant", error_description: "Malformed auth code." }, 400));
    expect((await checkGoogleClient("id", "sec", "https://x/cb", known as never)).ok).toBe(true);
    const wrong = vi.fn().mockResolvedValue(json({ error: "invalid_client", error_description: "The OAuth client was not found." }, 401));
    const r = await checkGoogleClient("id", "sec", "https://x/cb", wrong as never);
    expect(r.ok).toBe(false);
    expect(r.message).toContain("not found");
  });

  it("network failure is a plain sentence", async () => {
    const f = vi.fn().mockRejectedValue(new Error("fetch failed"));
    expect((await checkTikTokKeys("a", "b", f as never)).message).toContain("Could not reach the platform");
  });
});
