import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig, supabaseOAuthConfigured } from "@/server/config";
import { getCompanyAccess } from "@/server/auth/authz";
import { decryptSecret, encryptSecret, redact, sha256Hex } from "@/server/crypto";
import { exchangeSupabaseCode, listSupabaseProjects, revokeSupabaseGrant } from "@/server/connectors/supabaseMgmt";

// Supabase OAuth callback: single-use state bound to the same signed-in user, company access
// re-checked, code exchanged with the PKCE verifier. The grant waits (encrypted, at most 30
// minutes) while the user picks the project; it is used once for the setup and then revoked.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const cfg = loadConfig();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections/app-database?error=${encodeURIComponent(msg)}`, cfg.appUrl));
  if (!supabaseOAuthConfigured(cfg)) return back("Connect with Supabase is not configured.");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  if (url.searchParams.get("error")) return back("Supabase sign-in was cancelled or denied.");
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  if (!state || !code) return back("Invalid response from Supabase.");

  const db = getPool();
  const st = (
    await db.query<{ company_id: string; workspace_id: string; code_verifier_ciphertext: string }>(
      `update public.oauth_states set used_at = now()
        where state_hash = $1 and used_at is null and expires_at > now() and user_id = $2 and provider_id = 'app_database'
        returning company_id, workspace_id, code_verifier_ciphertext`,
      [sha256Hex(state), user.id],
    )
  ).rows[0];
  if (!st) return back("This connection attempt expired. Please try again.");
  if ((await getCompanyAccess(db, user.id, st.company_id)) !== "manage") return back("Not found, or you do not have access.");

  const client = { clientId: cfg.supabaseOAuth.clientId!, clientSecret: cfg.supabaseOAuth.clientSecret!, redirectUri: cfg.supabaseOAuth.redirectUri };
  let tokens;
  try {
    tokens = await exchangeSupabaseCode(fetch, client, code, decryptSecret(st.code_verifier_ciphertext, cfg.tokenEncryptionKey!, "oauth-verifier"));
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "supabase.oauth_exchange_failed", error: redact(String((err as Error).message)) }));
    return back("Supabase did not accept the sign-in. Please try again.");
  }
  let projects;
  try {
    projects = (await listSupabaseProjects(fetch, tokens.accessToken)).filter((p) => !p.status || /ACTIVE|HEALTHY/i.test(p.status));
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "supabase.oauth_projects_failed", error: redact(String((err as Error).message)) }));
    await revokeSupabaseGrant(fetch, client, tokens.refreshToken);
    return back("Could not read your Supabase projects. Please try again.");
  }
  if (projects.length === 0) {
    await revokeSupabaseGrant(fetch, client, tokens.refreshToken);
    return back("This Supabase organization has no active projects you can connect.");
  }
  const grant = await db.query<{ id: string }>(
    `insert into public.oauth_pending_grants (user_id, workspace_id, company_id, provider_id, ciphertext, scopes, accounts)
     values ($1, $2, $3, 'app_database', 'pending', '{}', $4) returning id`,
    [user.id, st.workspace_id, st.company_id, JSON.stringify(projects.map((p) => ({ id: p.ref, name: p.name, group: p.region })))],
  );
  const grantId = grant.rows[0]!.id;
  await db.query(`update public.oauth_pending_grants set ciphertext = $2 where id = $1`, [
    grantId,
    encryptSecret(JSON.stringify(tokens), cfg.tokenEncryptionKey!, `pending:${grantId}`),
  ]);
  return NextResponse.redirect(new URL(`/app/connections/app-database?grant=${grantId}`, cfg.appUrl));
}
