import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool, withTransaction } from "@/server/db";
import { createLiveConnection } from "@/server/oauth/connect";
import { type MetaGrantAccount, packMetaTokens } from "@/server/oauth/metaGrant";
import { metaOAuthConfigured } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { getCompanyAccess } from "@/server/auth/authz";
import { encryptSecret, redact, sha256Hex } from "@/server/crypto";
import { exchangeMetaCode, listMetaAdAccounts, listMetaPages, META_REPORT_SCOPES, type MetaAppConfig } from "@/server/connectors/meta";

// Facebook callback: single-use state bound to the same signed-in user, company
// access re-checked, code exchanged for a long-lived token (stored encrypted,
// never shown). Ad accounts, Facebook Pages and Instagram accounts come from the same sign-in:
// one of them → connected at once; several → the user ticks them.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const cfg = await loadConfigWithKeys();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections?oauth=${encodeURIComponent(msg)}`, cfg.appUrl));
  if (!metaOAuthConfigured(cfg)) return back("Facebook connections are not configured.");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const state = url.searchParams.get("state") ?? "";
  // The Media library's sign-in returns to this same address (one address in the Meta app for both).
  if (state) {
    const studio = await getPool().query("select 1 from public.studio_oauth_states where state_hash = $1 and provider = 'meta' and user_id = $2", [sha256Hex(state), user.id]);
    if (studio.rowCount) return NextResponse.redirect(new URL(`/api/studio/oauth/meta/callback${url.search}`, cfg.appUrl));
  }
  if (url.searchParams.get("error")) return back("Facebook sign-in was cancelled or denied.");
  const code = url.searchParams.get("code") ?? "";
  if (!state || !code) return back("Invalid response from Facebook.");

  const db = getPool();
  const st = (
    await db.query<{ company_id: string; workspace_id: string }>(
      `update public.oauth_states set used_at = now()
        where state_hash = $1 and used_at is null and expires_at > now() and user_id = $2 and provider_id = 'meta_ads'
        returning company_id, workspace_id`,
      [sha256Hex(state), user.id],
    )
  ).rows[0];
  if (!st) return back("This connection attempt expired. Please try again.");
  if ((await getCompanyAccess(db, user.id, st.company_id)) !== "manage") return back("Not found, or you do not have access.");

  const app: MetaAppConfig = { appId: cfg.meta.appId!, appSecret: cfg.meta.appSecret!, apiVersion: cfg.meta.apiVersion, redirectUri: cfg.meta.redirectUri };
  const accounts: MetaGrantAccount[] = [];
  const tokens: Record<string, string> = {};
  const warn = (msg: string, err: unknown) => {
    const e = err as { code?: string; message?: string };
    console.error(JSON.stringify({ level: "warn", msg, code: e.code, error: redact(String(e.message ?? "")) }));
  };
  try {
    const signIn = await exchangeMetaCode(fetch, app, code);
    // The person may allow only ads or only Pages: one refused list must not hide the other.
    const [ads, pages] = await Promise.allSettled([listMetaAdAccounts(fetch, app, signIn.token), listMetaPages(fetch, app, signIn.token)]);
    if (ads.status === "rejected" && pages.status === "rejected") throw ads.reason;
    if (ads.status === "rejected") warn("meta.ads_list_failed", ads.reason);
    else for (const a of ads.value) {
      accounts.push({ ...a, provider: "meta_ads", signInExpiresAt: signIn.expiresAt });
      tokens[a.id] = signIn.token;
    }
    if (pages.status === "rejected") warn("meta.pages_list_failed", pages.reason);
    else for (const p of pages.value) {
      accounts.push({ id: p.id, name: p.name, group: null, provider: p.provider });
      tokens[p.id] = p.token;
    }
  } catch (err) {
    warn("meta.oauth_failed", err);
    return back((err as { code?: string }).code === "permission_denied"
      ? "Facebook did not allow reading your accounts. Please connect again and allow the access it asks for."
      : "Facebook did not accept the sign-in. Please try again.");
  }
  if (accounts.length === 0) {
    return back("Facebook shared no ad account, Page or Instagram account. Connect again with the Facebook account that manages your business and tick them in Facebook's window.");
  }
  if (accounts.length === 1) {
    const id = await withTransaction((c) =>
      createLiveConnection(c, {
        workspaceId: st.workspace_id,
        companyId: st.company_id,
        userId: user.id,
        provider: accounts[0]!.provider,
        account: accounts[0]!,
        refreshToken: tokens[accounts[0]!.id]!,
        scopes: META_REPORT_SCOPES,
        encryptionKey: cfg.tokenEncryptionKey!,
      }),
    );
    return NextResponse.redirect(new URL(`/app/connections/${id}?setup=1`, cfg.appUrl));
  }
  const offered = accounts.slice(0, 500);
  const grant = await db.query<{ id: string }>(
    `insert into public.oauth_pending_grants (user_id, workspace_id, company_id, provider_id, ciphertext, scopes, accounts)
     values ($1, $2, $3, 'meta_ads', 'pending', $4, $5) returning id`,
    [user.id, st.workspace_id, st.company_id, META_REPORT_SCOPES, JSON.stringify(offered)],
  );
  const grantId = grant.rows[0]!.id;
  await db.query(`update public.oauth_pending_grants set ciphertext = $2 where id = $1`, [grantId, encryptSecret(packMetaTokens(offered, tokens), cfg.tokenEncryptionKey!, `pending:${grantId}`)]);
  return NextResponse.redirect(new URL(`/app/connections/choose?grant=${grantId}`, cfg.appUrl));
}
