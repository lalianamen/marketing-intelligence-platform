import { getPool, type Queryable } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import { loadConfig, type ServerConfig } from "./config";

// App keys of Meta, TikTok and TikTok ads that the platform owner pasted on the Platform setup page,
// and the Google Ads switch (row 'google_ads': it turns Google Ads on; its secret is an optional developer token).
// A saved key wins over the environment variable, so no Vercel change or redeploy is needed.
// The secret is encrypted with TOKEN_ENCRYPTION_KEY (AAD names the provider) and never sent back.

export type PlatformKeyProvider = "meta" | "tiktok" | "tiktok_ads" | "google_ads" | "ebay" | "etsy" | "google_merchant" | "x_twitter" | "microsoft_ads";
export const PLATFORM_KEY_PROVIDERS: PlatformKeyProvider[] = ["meta", "tiktok", "tiktok_ads", "etsy", "x_twitter"];

export interface PlatformKey {
  clientId: string;
  secret: string;
}

export interface PlatformKeyStatus {
  provider: PlatformKeyProvider;
  clientId: string;
  checkedAt: string | null;
  checkResult: string | null;
  updatedAt: string;
}

const aad = (p: PlatformKeyProvider) => `platform-key:${p}`;

/** Overlay saved keys on the environment config (pure: easy to test). */
export function applyPlatformKeys(cfg: ServerConfig, keys: Partial<Record<PlatformKeyProvider, PlatformKey>>): ServerConfig {
  const out: ServerConfig = { ...cfg, google: { ...cfg.google }, meta: { ...cfg.meta }, studio: { ...cfg.studio, tiktok: { ...cfg.studio.tiktok }, tiktokAds: { ...cfg.studio.tiktokAds }, x: { ...cfg.studio.x }, microsoftAds: { ...cfg.studio.microsoftAds } } };
  if (keys.meta) {
    out.meta.appId = keys.meta.clientId;
    out.meta.appSecret = keys.meta.secret;
  }
  if (keys.tiktok) {
    out.studio.tiktok.clientKey = keys.tiktok.clientId;
    out.studio.tiktok.clientSecret = keys.tiktok.secret;
  }
  if (keys.google_ads) {
    out.google.adsEnabled = true;
    if (keys.google_ads.secret && keys.google_ads.secret !== "-") out.google.adsDeveloperToken = keys.google_ads.secret;
  }
  if (keys.tiktok_ads) {
    out.studio.tiktokAds.appId = keys.tiktok_ads.clientId;
    out.studio.tiktokAds.secret = keys.tiktok_ads.secret;
  }
  if (keys.x_twitter) {
    out.studio.x.clientId = keys.x_twitter.clientId;
    out.studio.x.clientSecret = keys.x_twitter.secret;
  }
  // Microsoft Ads: the app's secret and the developer token are kept together as JSON.
  if (keys.microsoft_ads) {
    try {
      const m = JSON.parse(keys.microsoft_ads.secret) as { clientSecret?: string; developerToken?: string };
      if (m.clientSecret && m.developerToken) Object.assign(out.studio.microsoftAds, { clientId: keys.microsoft_ads.clientId, clientSecret: m.clientSecret, developerToken: m.developerToken });
    } catch {
      /* unreadable: treat as not saved */
    }
  }
  // Stores (products pack): eBay keeps Cert ID and RuName together as JSON in the secret.
  const commerce: NonNullable<ServerConfig["commerce"]> = { ...cfg.commerce };
  if (keys.ebay) {
    try {
      const e = JSON.parse(keys.ebay.secret) as { certId?: string; ruName?: string };
      if (e.certId && e.ruName) commerce.ebay = { appId: keys.ebay.clientId, certId: e.certId, ruName: e.ruName };
    } catch {
      /* unreadable: treat as not saved */
    }
  }
  if (keys.etsy) commerce.etsy = { keystring: keys.etsy.clientId, secret: keys.etsy.secret };
  if (keys.google_merchant) commerce.merchantRegistered = keys.google_merchant.clientId;
  out.commerce = commerce;
  return out;
}

export async function readPlatformKeys(db: Queryable, encKey: string): Promise<Partial<Record<PlatformKeyProvider, PlatformKey>>> {
  const r = await db.query<{ provider: PlatformKeyProvider; client_id: string; secret_ciphertext: string }>(
    "select provider, client_id, secret_ciphertext from public.platform_app_keys",
  );
  const out: Partial<Record<PlatformKeyProvider, PlatformKey>> = {};
  for (const row of r.rows) {
    try {
      out[row.provider] = { clientId: row.client_id, secret: decryptSecret(row.secret_ciphertext, encKey, aad(row.provider)) };
    } catch {
      // A key saved with another TOKEN_ENCRYPTION_KEY cannot be read: treat it as not saved.
    }
  }
  return out;
}

let cache: { at: number; keys: Partial<Record<PlatformKeyProvider, PlatformKey>> } | undefined;
const CACHE_MS = 30_000;

export function forgetPlatformKeyCache(): void {
  cache = undefined;
}

/**
 * The server config with the saved platform keys applied. If the table is missing (migration not
 * applied yet) or the database is unreachable, the environment config is used as it is.
 */
export async function loadConfigWithKeys(db: Queryable = getPool(), base: ServerConfig = loadConfig()): Promise<ServerConfig> {
  if (!base.tokenEncryptionKey) return base;
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    try {
      cache = { at: Date.now(), keys: await readPlatformKeys(db, base.tokenEncryptionKey) };
    } catch {
      return base;
    }
  }
  return applyPlatformKeys(base, cache.keys);
}

export async function listPlatformKeyStatus(db: Queryable): Promise<PlatformKeyStatus[]> {
  const r = await db.query<{ provider: PlatformKeyProvider; client_id: string; checked_at: Date | null; check_result: string | null; updated_at: Date }>(
    "select provider, client_id, checked_at, check_result, updated_at from public.platform_app_keys order by provider",
  );
  return r.rows.map((x) => ({
    provider: x.provider,
    clientId: x.client_id,
    checkedAt: x.checked_at ? new Date(x.checked_at).toISOString() : null,
    checkResult: x.check_result,
    updatedAt: new Date(x.updated_at).toISOString(),
  }));
}

/** Save a key. An empty secret keeps the one already saved (so the App ID can be fixed alone). */
export async function savePlatformKey(
  db: Queryable,
  encKey: string,
  provider: PlatformKeyProvider,
  clientId: string,
  secret: string | null,
  userId: string,
  check: { ok: boolean; message: string } | null,
): Promise<void> {
  const result = check ? `${check.ok ? "ok" : "fail"}: ${check.message}`.slice(0, 500) : null;
  if (secret) {
    await db.query(
      `insert into public.platform_app_keys (provider, client_id, secret_ciphertext, checked_at, check_result, updated_by)
       values ($1, $2, $3, case when $4::text is null then null else now() end, $4, $5)
       on conflict (provider) do update set client_id = excluded.client_id, secret_ciphertext = excluded.secret_ciphertext,
         checked_at = excluded.checked_at, check_result = excluded.check_result, updated_by = excluded.updated_by, updated_at = now()`,
      [provider, clientId, encryptSecret(secret, encKey, aad(provider)), result, userId],
    );
  } else {
    const r = await db.query(
      `update public.platform_app_keys set client_id = $2, checked_at = case when $3::text is null then null else now() end,
         check_result = $3, updated_by = $4, updated_at = now() where provider = $1`,
      [provider, clientId, result, userId],
    );
    if (r.rowCount === 0) throw new Error("Paste the secret too: there is no saved key yet.");
  }
  forgetPlatformKeyCache();
}

export async function recordPlatformCheck(db: Queryable, provider: PlatformKeyProvider, check: { ok: boolean; message: string }): Promise<void> {
  await db.query("update public.platform_app_keys set checked_at = now(), check_result = $2 where provider = $1", [
    provider,
    `${check.ok ? "ok" : "fail"}: ${check.message}`.slice(0, 500),
  ]);
}

export async function deletePlatformKey(db: Queryable, provider: PlatformKeyProvider): Promise<void> {
  await db.query("delete from public.platform_app_keys where provider = $1", [provider]);
  forgetPlatformKeyCache();
}

export async function isPlatformAdmin(db: Queryable, userId: string): Promise<boolean> {
  try {
    const r = await db.query("select 1 from public.platform_admins where user_id = $1", [userId]);
    return (r.rowCount ?? 0) > 0;
  } catch {
    return false;
  }
}
