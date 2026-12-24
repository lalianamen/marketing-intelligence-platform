import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { packMetaTokens } from "@/server/oauth/metaGrant";
import { connectMetaAccounts, metaOffers, nothingToChoose, usedElsewhere } from "@/server/oauth/metaConnect";
import { metaOAuthConfigured } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { getCompanyAccess } from "@/server/auth/authz";
import { encryptSecret, redact, sha256Hex } from "@/server/crypto";
import { META_REPORT_SCOPES } from "@/server/connectors/meta";
import { discoverMetaAccounts, exchangeMetaStudioCode, grantedMetaPermissions } from "@/server/studio/meta";
import type { DiscoveredStudioAccount } from "@/server/studio/types";
import { kickJobs } from "@/server/jobs/kick";
import { afterMetaConnect, BACK_COOKIE, META_CONNECT, UUID } from "@/lib/studio/guides";

// Facebook callback: single-use state bound to the same signed-in user, company access re-checked,
// code exchanged for a long-lived token (stored encrypted, never shown). Ad accounts, Facebook Pages
// and Instagram come from this one sign-in, for the reports and for posting. One of each → connected
// at once; a choice to make → the user ticks them.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const cfg = await loadConfigWithKeys();
  const to = (path: string) => {
    const res = NextResponse.redirect(new URL(path, cfg.appUrl));
    res.cookies.delete({ name: BACK_COOKIE, path: "/api/oauth/meta" });
    return res;
  };
  const cookie = request.cookies.get(BACK_COOKIE)?.value ?? "";
  const media = UUID.test(cookie) ? cookie : null;
  const back = (msg: string) => to(`${META_CONNECT}?${new URLSearchParams({ error: msg, ...(media ? { media } : {}) })}`);
  if (!metaOAuthConfigured(cfg)) return back("Facebook connections are not configured.");
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  if (url.searchParams.get("error")) return back("Facebook sign-in was cancelled or denied.");
  const state = url.searchParams.get("state") ?? "";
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

  const app = { appId: cfg.meta.appId!, appSecret: cfg.meta.appSecret!, apiVersion: cfg.meta.apiVersion, redirectUri: cfg.meta.redirectUri };
  let found: DiscoveredStudioAccount[];
  let granted: Set<string>;
  try {
    const signIn = await exchangeMetaStudioCode(fetch, app, code);
    [found, granted] = await Promise.all([discoverMetaAccounts(fetch, app, signIn.token, signIn.expiresAt), grantedMetaPermissions(fetch, app, signIn.token)]);
  } catch (err) {
    const e = err as { kind?: string; message?: string };
    console.error(JSON.stringify({ level: "warn", msg: "meta.oauth_failed", kind: e.kind, error: redact(String(e.message ?? "")) }));
    return back(e.kind === "permission"
      ? "Facebook did not allow reading your accounts. Please connect again and allow the access it asks for."
      : "Facebook did not accept the sign-in. Please try again.");
  }
  // Nothing shared: the page shows how to create or share a Page.
  if (found.length === 0) return to(`${META_CONNECT}?${new URLSearchParams({ missing: "page", ...(media ? { media } : {}) })}`);
  const accounts = metaOffers(found, granted).slice(0, 500);
  if (accounts.length === 0) return back("Facebook did not allow reading your accounts. Please connect again and allow the access it asks for.");
  const tokens = packMetaTokens(accounts, Object.fromEntries(found.map((a) => [a.external_id, a.token])));

  const elsewhere = await usedElsewhere(db, st.workspace_id, st.company_id, accounts.map((a) => a.id));
  if (nothingToChoose(accounts, elsewhere)) {
    const r = await connectMetaAccounts({
      db, supabase, encryptionKey: cfg.tokenEncryptionKey!, userId: user.id, workspaceId: st.workspace_id, companyId: st.company_id, accounts, tokens,
    });
    if (r.connected === 0) return back("The accounts could not be saved. Please try again.");
    kickJobs();
    return to(afterMetaConnect({ ...r, accounts, media }));
  }
  const grant = await db.query<{ id: string }>(
    `insert into public.oauth_pending_grants (user_id, workspace_id, company_id, provider_id, ciphertext, scopes, accounts)
     values ($1, $2, $3, 'meta_ads', 'pending', $4, $5) returning id`,
    [user.id, st.workspace_id, st.company_id, META_REPORT_SCOPES, JSON.stringify(accounts)],
  );
  const grantId = grant.rows[0]!.id;
  await db.query(`update public.oauth_pending_grants set ciphertext = $2 where id = $1`, [grantId, encryptSecret(tokens, cfg.tokenEncryptionKey!, `pending:${grantId}`)]);
  return to(`/app/connections/choose?${new URLSearchParams({ grant: grantId, ...(media ? { media } : {}) })}`);
}
