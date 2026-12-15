import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cfg, createVerifiedUser, pool } from "./helpers";
import { deletePlatformKey, forgetPlatformKeyCache, isPlatformAdmin, listPlatformKeyStatus, loadConfigWithKeys, readPlatformKeys, savePlatformKey } from "@/server/platformKeys";

const KEY = cfg.tokenEncryptionKey ?? Buffer.alloc(32, 3).toString("base64");

describe("platform app keys", () => {
  beforeAll(async () => {
    await pool.query("delete from public.platform_app_keys");
    forgetPlatformKeyCache();
  });
  afterAll(async () => {
    await pool.query("delete from public.platform_app_keys");
    forgetPlatformKeyCache();
  });

  it("stores the secret encrypted, overlays it on the config and keeps it when only the ID changes", async () => {
    const u = await createVerifiedUser("padmin");
    expect(await isPlatformAdmin(pool, u.id)).toBe(false);
    await pool.query("insert into public.platform_admins (user_id) values ($1)", [u.id]);
    expect(await isPlatformAdmin(pool, u.id)).toBe(true);

    await savePlatformKey(pool, KEY, "meta", "123456789012345", "meta-secret-xyz", u.id, { ok: true, message: "fine" });
    const raw = await pool.query<{ secret_ciphertext: string }>("select secret_ciphertext from public.platform_app_keys where provider = 'meta'");
    expect(raw.rows[0]!.secret_ciphertext).not.toContain("meta-secret-xyz");

    const withKeys = await loadConfigWithKeys(pool, { ...cfg, tokenEncryptionKey: KEY });
    expect(withKeys.meta.appId).toBe("123456789012345");
    expect(withKeys.meta.appSecret).toBe("meta-secret-xyz");

    await savePlatformKey(pool, KEY, "meta", "543210987654321", null, u.id, null);
    expect((await readPlatformKeys(pool, KEY)).meta).toEqual({ clientId: "543210987654321", secret: "meta-secret-xyz" });
    expect((await listPlatformKeyStatus(pool)).map((s) => s.provider)).toEqual(["meta"]);

    await expect(savePlatformKey(pool, KEY, "tiktok", "aw1", null, u.id, null)).rejects.toThrow(/secret/);

    await deletePlatformKey(pool, "meta");
    expect(await readPlatformKeys(pool, KEY)).toEqual({});
  });
});
