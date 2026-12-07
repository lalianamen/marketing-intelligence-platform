import { createHash } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig, supabaseOAuthConfigured } from "@/server/config";
import { requireCompanyAccess } from "@/server/auth/authz";
import { encryptSecret, randomToken, sha256Hex } from "@/server/crypto";
import { SUPABASE_AUTHORIZE_URL } from "@/server/connectors/supabaseMgmt";

// Starts Supabase's own consent screen (authorization code + PKCE + state).
// The user never types a database password into this app.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const cfg = loadConfig();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections/app-database?error=${encodeURIComponent(msg)}`, cfg.appUrl));
  if (!supabaseOAuthConfigured(cfg)) return NextResponse.redirect(new URL("/app/connections/app-database", cfg.appUrl));
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const companyId = url.searchParams.get("company") ?? "";
  const db = getPool();
  let workspaceId: string;
  try {
    ({ workspaceId } = await requireCompanyAccess(db, user.id, companyId, "manage"));
  } catch {
    return back("Not found, or you do not have access.");
  }
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 10, 3600) as ok", [`oauth:${user.id}`]);
  if (!rl.rows[0]?.ok) return back("Too many attempts. Please try again later.");

  const state = randomToken(32);
  const verifier = randomToken(48);
  await db.query(
    `insert into public.oauth_states (state_hash, user_id, workspace_id, company_id, provider_id, code_verifier_ciphertext, external_account_id, expires_at)
     values ($1, $2, $3, $4, 'app_database', $5, '', now() + interval '10 minutes')`,
    [sha256Hex(state), user.id, workspaceId, companyId, encryptSecret(verifier, cfg.tokenEncryptionKey!, "oauth-verifier")],
  );
  const auth = new URL(SUPABASE_AUTHORIZE_URL);
  auth.search = new URLSearchParams({
    client_id: cfg.supabaseOAuth.clientId!,
    redirect_uri: cfg.supabaseOAuth.redirectUri,
    response_type: "code",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return NextResponse.redirect(auth.toString());
}
