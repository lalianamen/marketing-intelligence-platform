import { withTransaction, type Queryable } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import type { ServerConfig } from "../config";
import { ConnectorError } from "../connectors/types";
import { StudioError } from "./http";
import { refreshX, type XSignIn } from "./x";

// The one sign-in of an X account, used for posting and for the reports. (No "server-only" here:
// the background worker loads this file too.)

/** One step of a big video or a long load can take several minutes: the token must outlive it. */
const SPARE_MS = 10 * 60_000;

/**
 * A working access token. X replaces the refresh token on every use, so two refreshes at the same
 * time would end the sign-in: the row is locked, and whoever comes second gets the fresh token.
 */
export async function xAccess(cfg: ServerConfig, accountId: string): Promise<string> {
  const { clientId, clientSecret, redirectUri } = cfg.studio.x;
  const key = cfg.tokenEncryptionKey;
  if (!clientId || !clientSecret || !key) throw new StudioError("not_configured", "X is not set up on this server");
  return withTransaction(async (c) => {
    const row = (await c.query<{ ciphertext: string }>(`select ciphertext from public.studio_accounts where id = $1 and status = 'connected' for update`, [accountId])).rows[0];
    if (!row) throw new StudioError("auth", "x: the sign-in expired; connect X again");
    const now = JSON.parse(decryptSecret(row.ciphertext, key, accountId)) as XSignIn;
    if (now.until > Date.now() + SPARE_MS) return now.access;
    const fresh = await refreshX(fetch, { clientId, clientSecret, redirectUri }, now.refresh);
    await c.query(`update public.studio_accounts set ciphertext = $2, updated_at = now() where id = $1`, [accountId, encryptSecret(JSON.stringify(fresh), key, accountId)]);
    return fresh.access;
  });
}

/** For the reports: the sign-in of the same X account in the company's Media library. */
export async function xReportToken(db: Queryable, cfg: ServerConfig, companyId: string, externalId: string): Promise<string> {
  const row = (await db.query<{ id: string }>(`select id from public.studio_accounts where company_id = $1 and platform = 'x_twitter' and external_id = $2`, [companyId, externalId])).rows[0];
  if (!row) throw new ConnectorError("auth_expired", "x: the sign-in was removed; connect X again");
  try {
    return await xAccess(cfg, row.id);
  } catch (err) {
    if (!(err instanceof StudioError)) throw err;
    if (err.kind === "auth") await db.query(`update public.studio_accounts set status = 'expired', last_error = $2, updated_at = now() where id = $1`, [row.id, err.message]);
    const code = { auth: "auth_expired", permission: "permission_denied", rate: "rate_limited", invalid: "invalid_request", unavailable: "unavailable", not_configured: "not_configured" } as const;
    throw new ConnectorError(code[err.kind], err.message);
  }
}
