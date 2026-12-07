import "server-only";
import type { ServerConfig } from "../config";
import { decryptSecret, redact } from "../crypto";
import { type Queryable, withTransaction } from "../db";
import { getCompanyAccess } from "../auth/authz";
import type pg from "pg";
import type { FetchLike } from "../connectors/google";
import { type ClientFactory, checkAppDb, encodeSecret, newReaderPassword } from "../connectors/appDatabase";
import { revokeSupabaseGrant, setupReadOnlyAccess, type SupabaseTokens, supabasePoolerTarget } from "../connectors/supabaseMgmt";
import { createLiveConnection } from "./connect";
import { suggestStages } from "../../lib/funnel";

// "Connect with Supabase", after the user picked a project: one-time setup with the customer's
// permission (folder marketing_intel + read-only login mi_reader with the platform's own password),
// then the Supabase authorization is revoked. From then on the platform only reads that folder.

export type SupabaseConnectOutcome =
  | { kind: "connected"; connectionId: string }
  /** Login created, but the folder does not have the views the Funnel needs yet. */
  | { kind: "missing_views"; connectionId: string; missing: string[] }
  /** Login created, but the database did not accept it yet (the pooler may need a moment). */
  | { kind: "check_failed"; connectionId: string; message: string }
  | { kind: "error"; message: string };

export async function connectSupabaseProject(
  pool: pg.Pool,
  args: { userId: string; grantId: string; projectRef: string; cfg: ServerConfig; fetch?: FetchLike; dbFactory?: ClientFactory },
): Promise<SupabaseConnectOutcome> {
  const f = args.fetch ?? fetch;
  const cfg = args.cfg;
  if (!cfg.tokenEncryptionKey || !cfg.supabaseOAuth.clientId || !cfg.supabaseOAuth.clientSecret) return { kind: "error", message: "Connect with Supabase is not configured." };
  const grant = (
    await pool.query<{ id: string; workspace_id: string; company_id: string; ciphertext: string; accounts: { id: string; name: string }[] }>(
      `delete from public.oauth_pending_grants
        where id = $1 and user_id = $2 and provider_id = 'app_database' and expires_at > now()
        returning id, workspace_id, company_id, ciphertext, accounts`,
      [args.grantId, args.userId],
    )
  ).rows[0];
  if (!grant) return { kind: "error", message: "This connection attempt expired. Please connect again." };
  const tokens = JSON.parse(decryptSecret(grant.ciphertext, cfg.tokenEncryptionKey, `pending:${grant.id}`)) as SupabaseTokens;
  const client = { clientId: cfg.supabaseOAuth.clientId, clientSecret: cfg.supabaseOAuth.clientSecret, redirectUri: cfg.supabaseOAuth.redirectUri };
  try {
    if ((await getCompanyAccess(pool, args.userId, grant.company_id)) !== "manage") return { kind: "error", message: "Not found, or you do not have access." };
    const project = grant.accounts.find((a) => a.id === args.projectRef);
    if (!project) return { kind: "error", message: "Please choose one of the listed projects." };

    const password = newReaderPassword();
    let target;
    let missing: string[];
    try {
      target = await supabasePoolerTarget(f, tokens.accessToken, project.id);
      ({ missingViews: missing } = await setupReadOnlyAccess(f, tokens.accessToken, project.id, password));
    } catch (err) {
      const e = err as { code?: string; message?: string };
      console.error(JSON.stringify({ level: "warn", msg: "supabase.setup_failed", code: e.code, error: redact(String(e.message ?? "")).slice(0, 200) }));
      return {
        kind: "error",
        message:
          e.code === "permission_denied"
            ? "Supabase did not allow the setup. You need to be an owner or administrator of this project."
            : e.code === "auth_expired"
              ? "The Supabase sign-in expired. Please connect again."
              : "The setup in your Supabase project did not finish. Please try again.",
      };
    }

    const connectionId = await withTransaction(async (c) => {
      const id = await createLiveConnection(c, {
        workspaceId: grant.workspace_id,
        companyId: grant.company_id,
        userId: args.userId,
        provider: "app_database",
        account: { id: project.id, name: project.name || `Supabase project ${project.id}`, group: null },
        refreshToken: encodeSecret({ target: target!, password }),
        scopes: [],
        encryptionKey: cfg.tokenEncryptionKey!,
        localTime: "01:15",
      });
      await c.query(`update public.company_connections set status = 'pending_authorization' where id = $1`, [id]);
      return id;
    }, pool);
    if (missing!.length) return { kind: "missing_views", connectionId, missing: missing! };

    const checked = await finishAppDbConnection(pool, connectionId, { password, target: target! }, args.dbFactory);
    return checked ? { kind: "check_failed", connectionId, message: checked } : { kind: "connected", connectionId };
  } finally {
    // The admin-level authorization is never kept.
    await revokeSupabaseGrant(f, client, tokens.refreshToken);
  }
}

/**
 * Checks the read-only login and the views; on success the connection becomes connected with
 * suggested funnel steps. Returns a plain message when the check failed (null when it passed).
 */
export async function finishAppDbConnection(
  db: Queryable,
  connectionId: string,
  secret: { password: string; target: Parameters<typeof encodeSecret>[0]["target"] },
  factory?: ClientFactory,
): Promise<string | null> {
  let found: { events: string[]; people: number };
  try {
    found = await checkAppDb(secret, factory);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error(JSON.stringify({ level: "warn", msg: "app_db.check_failed", code: e.code, error: String(e.message ?? "").slice(0, 200) }));
    return e.code === "auth_expired"
      ? "The database did not accept the platform's login yet. Wait a minute and press Check connection."
      : e.code === "permission_denied"
        ? "The login works but cannot read marketing_intel yet."
        : e.code === "invalid_request" && /missing/.test(String(e.message))
          ? `Your database has no complete marketing_intel views yet (${String(e.message).replace(/^app database: /, "")}).`
          : e.code === "unavailable"
            ? "Could not reach the database. Please try again in a minute."
            : "The check failed. Please try again in a minute.";
  }
  const settings = (await db.query<{ settings: Record<string, unknown> | null }>(`select settings from public.company_connections where id = $1`, [connectionId])).rows[0]?.settings ?? {};
  await db.query(
    `update public.company_connections set status = 'connected', last_error = null,
            settings = coalesce(settings, '{}'::jsonb) || $2::jsonb, updated_at = now() where id = $1`,
    [connectionId, JSON.stringify({ funnel_stages: settings.funnel_stages ?? suggestStages(found!.events) })],
  );
  return null;
}
