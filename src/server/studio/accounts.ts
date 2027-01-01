import "server-only";
import { randomUUID } from "node:crypto";
import type { Queryable } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { type ServerConfig } from "../config";
import { refreshAccessToken } from "../connectors/google";
import type { StudioPlatform } from "../../lib/studio/platforms";
import { StudioError } from "./http";
import { refreshTikTok } from "./tiktok";
import { refreshMicrosoft } from "./microsoftApi";
import { xAccess } from "./xSignIn";
import type { DiscoveredStudioAccount, StudioAccountRef } from "./types";

// Connected Ad Studio accounts. Each row keeps its own encrypted token (AAD = row id), so a row
// copied elsewhere cannot be decrypted. Tokens never leave the server.

export interface StudioAccountRow {
  id: string;
  platform: StudioPlatform;
  external_id: string;
  name: string;
  details: Record<string, unknown>;
  /** Saved defaults that prefill Place: { post: PostOptions } or { ad: AdDefaults }. */
  defaults?: Record<string, unknown>;
  status: "connected" | "expired";
  last_error: string | null;
  updated_at: string;
}

export async function saveDiscoveredAccounts(
  db: Queryable,
  key: string,
  who: { workspaceId: string; companyId: string; userId: string },
  list: DiscoveredStudioAccount[],
): Promise<number> {
  for (const a of list) {
    const r = await db.query<{ id: string }>(
      `insert into public.studio_accounts (id, workspace_id, company_id, platform, external_id, name, ciphertext, details, connected_by)
       values ($1, $2, $3, $4, $5, $6, 'pending', $7, $8)
       on conflict (company_id, platform, external_id) do update
         set name = excluded.name,
             -- keep what the person chose (e.g. which Page the ads show as) unless it is gone
             details = excluded.details || (public.studio_accounts.details - 'currency' - 'timezone' - 'leads'),
             status = 'connected', last_error = null, connected_by = excluded.connected_by, updated_at = now()
       returning id`,
      [randomUUID(), who.workspaceId, who.companyId, a.platform, a.external_id, a.name.slice(0, 200), JSON.stringify(a.details), who.userId],
    );
    const id = r.rows[0]!.id;
    await db.query(`update public.studio_accounts set ciphertext = $2 where id = $1`, [id, encryptSecret(a.token, key, id)]);
  }
  if (list.length) {
    await db.query(
      `insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata)
       values ($1, $2::uuid, $3, 'studio.accounts_connected', 'company', $2::text, $4)`,
      [who.workspaceId, who.companyId, who.userId, JSON.stringify({ platforms: [...new Set(list.map((a) => a.platform))], count: list.length })],
    );
  }
  return list.length;
}

export async function listStudioAccounts(db: Queryable, companyId: string): Promise<StudioAccountRow[]> {
  const r = await db.query<StudioAccountRow>(
    `select id, platform, external_id, name, details, defaults, status, last_error, updated_at
       from public.studio_accounts where company_id = $1 order by platform, name`,
    [companyId],
  );
  return r.rows;
}

export async function markAccountExpired(db: Queryable, accountId: string, message: string): Promise<void> {
  await db.query(`update public.studio_accounts set status = 'expired', last_error = $2, updated_at = now() where id = $1`, [accountId, message.slice(0, 500)]);
}

/** Running campaigns must be switched off before the sign-in that controls them goes. */
export async function hasRunningCampaigns(db: Queryable, companyId: string, platform: string, externalId: string): Promise<boolean> {
  const r = await db.query(
    `select 1 from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id
      where a.company_id = $1 and a.platform = $2 and a.external_id = $3 and c.status = 'active' limit 1`,
    [companyId, platform, externalId],
  );
  return Boolean(r.rowCount);
}

/** Disconnected in Connectors: the stored sign-in goes, the history of posts stays. */
export async function forgetChannelSignIn(db: Queryable, companyId: string, platform: string, externalId: string): Promise<void> {
  await db.query(
    `update public.studio_accounts set ciphertext = 'removed', status = 'expired', last_error = 'Disconnected in Connectors', updated_at = now()
      where company_id = $1 and platform = $2 and external_id = $3`,
    [companyId, platform, externalId],
  );
}

/** The account with a token ready for a call (refreshing it where the platform needs that). */
export async function usableAccount(db: Queryable, cfg: ServerConfig, companyId: string, accountId: string): Promise<StudioAccountRef> {
  const key = cfg.tokenEncryptionKey;
  if (!key) throw new StudioError("not_configured", "Ad Studio is not set up on this server");
  const r = await db.query<StudioAccountRow & { ciphertext: string }>(
    `select id, platform, external_id, name, details, status, last_error, updated_at, ciphertext
       from public.studio_accounts where id = $1 and company_id = $2`,
    [accountId, companyId],
  );
  const row = r.rows[0];
  if (!row) throw new StudioError("invalid", "the account is no longer connected");
  if (row.status === "expired") throw new StudioError("auth", `${row.name}: the sign-in expired; connect it again in Ad Studio → Accounts`);
  const stored = decryptSecret(row.ciphertext, key, row.id);
  let token = stored;
  try {
    if (row.platform === "tiktok") {
      const t = cfg.studio.tiktok;
      if (!t.clientKey || !t.clientSecret) throw new StudioError("not_configured", "TikTok is not set up on this server");
      const fresh = await refreshTikTok(fetch, { clientKey: t.clientKey, clientSecret: t.clientSecret, redirectUri: t.redirectUri, audited: t.audited }, stored);
      token = fresh.access;
      if (fresh.refresh && fresh.refresh !== stored) await db.query(`update public.studio_accounts set ciphertext = $2, updated_at = now() where id = $1`, [row.id, encryptSecret(fresh.refresh, key, row.id)]);
    } else if (row.platform === "x_twitter") {
      token = await xAccess(cfg, row.id);
    } else if (row.platform === "microsoft_ads") {
      const { clientId, clientSecret, developerToken, redirectUri } = cfg.studio.microsoftAds;
      if (!clientId || !clientSecret || !developerToken) throw new StudioError("not_configured", "Microsoft Ads is not set up on this server");
      const fresh = await refreshMicrosoft(fetch, { clientId, clientSecret, developerToken, redirectUri }, stored);
      token = fresh.access;
      if (fresh.refresh !== stored) await db.query(`update public.studio_accounts set ciphertext = $2, updated_at = now() where id = $1`, [row.id, encryptSecret(fresh.refresh, key, row.id)]);
    } else if (row.platform === "youtube" || row.platform === "google_ads" || row.platform === "google_business") {
      if (!cfg.google.clientId || !cfg.google.clientSecret) throw new StudioError("not_configured", "Google is not set up on this server");
      token = await refreshAccessToken({ clientId: cfg.google.clientId, clientSecret: cfg.google.clientSecret }, stored);
    }
  } catch (err) {
    if (err instanceof StudioError) throw err;
    const e = err as { code?: string; message?: string };
    if (e.code === "auth_expired") throw new StudioError("auth", `${row.name}: the sign-in expired; connect it again in Ad Studio → Accounts`);
    throw new StudioError("unavailable", `could not refresh the sign-in (${e.code ?? "error"})`);
  }
  return { id: row.id, platform: row.platform, external_id: row.external_id, name: row.name, details: row.details, token };
}

/** Saves what prefills Place for this account ({ post: … } for pages/channels, { ad: … } for ad accounts). */
export async function saveAccountDefaults(db: Queryable, companyId: string, accountId: string, kind: "post" | "ad", value: Record<string, unknown>): Promise<void> {
  await db.query(
    `update public.studio_accounts set defaults = defaults || jsonb_build_object($3::text, $4::jsonb), updated_at = now() where company_id = $1 and id = $2`,
    [companyId, accountId, kind, JSON.stringify(value)],
  );
}
