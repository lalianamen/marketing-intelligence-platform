import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool, withTransaction } from "@/server/db";
import { createLiveConnection, defaultAccountName } from "@/server/oauth/connect";
import type { ConnectorError } from "@/server/connectors/types";
import { googleOAuthConfigured, loadConfig } from "@/server/config";
import { getCompanyAccess } from "@/server/auth/authz";
import { decryptSecret, encryptSecret, redact, sha256Hex } from "@/server/crypto";
import { ADS_ERRORS, type DiscoveredAccount, exchangeCode, GA4_SCOPE, GOOGLE_ADS_SCOPE, listAdsCustomers, listGa4Properties, refreshAccessToken } from "@/server/connectors/google";
import { GA4_EDIT_SCOPE, GA4_MANAGE_USERS_SCOPE } from "@/server/connectors/ga4Admin";
import { linkGa4Export } from "@/server/ga4export/link";
import { GSC_SCOPE, listSearchConsoleSites } from "@/server/connectors/searchConsole";
import { GBP_SCOPE, listBusinessLocations } from "@/server/connectors/businessProfile";
import { platformAccessToken, platformServiceAccountEmail } from "@/server/warehouse";
import { createScopes } from "@/server/connectors/googleCreate";
import { insertJob, latestTosJob, runJob } from "@/server/oauth/googleCreateJob";
import { listMerchantAccounts, MERCHANT_SCOPE, registerMerchantProject } from "@/server/connectors/merchantCenter";
import { isPlatformAdmin, savePlatformKey } from "@/server/platformKeys";

// OAuth callback: validates single-use state bound to the same signed-in user,
// re-checks company authorization, exchanges the code (PKCE), stores ONLY the
// encrypted refresh token, lists the user's GA4 properties / Ads accounts and
// connects the only one, or lets the user choose when there are several.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections?oauth=${encodeURIComponent(msg)}`, loadConfig().appUrl));
  const cfg = loadConfig();
  if (!googleOAuthConfigured(cfg)) return back("Google connections are not configured.");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", loadConfig().appUrl));
  if (url.searchParams.get("error")) return back("Google sign-in was cancelled or denied.");
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const db = getPool();
  if (!state && !code) {
    // Google Analytics sends the person here after they accept its terms for a new account
    // (the ticket's return address must be one of the app's registered addresses): continue that job.
    const job = await latestTosJob(db, user.id);
    if (job) return NextResponse.redirect(new URL(`/api/google/create/run?job=${job}`, cfg.appUrl));
  }
  if (!state || !code) return back("Invalid response from Google.");

  const st = (
    await db.query(
      `update public.oauth_states set used_at = now()
        where state_hash = $1 and used_at is null and expires_at > now() and user_id = $2
        returning *`,
      [sha256Hex(state), user.id],
    )
  ).rows[0] as
    | {
        company_id: string;
        workspace_id: string;
        provider_id: "ga4" | "google_ads" | "google_search_console" | "google_business_profile" | "google_merchant_center";
        code_verifier_ciphertext: string;
        external_account_id: string;
        purpose: string;
        connection_id: string | null;
        create_options: { site: string; share_email: string | null } | null;
      }
    | undefined;
  if (!st) return back("This connection attempt expired. Please try again.");
  if ((await getCompanyAccess(db, user.id, st.company_id)) !== "manage") return back("Not found, or you do not have access.");

  let tokens: Awaited<ReturnType<typeof exchangeCode>>;
  try {
    tokens = await exchangeCode(
      { clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret!, redirectUri: cfg.google.redirectUri },
      code,
      decryptSecret(st.code_verifier_ciphertext, cfg.tokenEncryptionKey!, "oauth-verifier"),
    );
  } catch {
    return back("Google did not accept the authorization. Please try again.");
  }
  if (st.purpose === "ga4_export" && st.connection_id) {
    const page = (q: string) => NextResponse.redirect(new URL(`/app/connections/${st.connection_id}?${q}#full-data`, cfg.appUrl));
    const missing = [GA4_SCOPE, GA4_EDIT_SCOPE, GA4_MANAGE_USERS_SCOPE].filter((s) => !tokens.scopes.includes(s));
    if (missing.length) return page("export_error=" + encodeURIComponent("Please allow all the permissions on Google's screen (tick every box) to turn on full data."));
    if (!tokens.refreshToken) return page("export_error=" + encodeURIComponent("Google did not return a long-lived authorization. Remove the app's access in your Google account and try again."));
    const sa = platformServiceAccountEmail();
    if (!sa || !cfg.bigquery.projectId || cfg.warehouseMode !== "bigquery") {
      return page("export_error=" + encodeURIComponent("Full data needs the platform's BigQuery, which is not set up in this environment."));
    }
    const result = await linkGa4Export(db, {
      google: { clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret! },
      encryptionKey: cfg.tokenEncryptionKey!,
      project: cfg.bigquery.projectId,
      location: cfg.bigquery.location,
      serviceAccountEmail: sa,
      platformToken: platformAccessToken,
    }, { connectionId: st.connection_id, userId: user.id, refreshToken: tokens.refreshToken });
    return page(result.status === "failed" ? "export_error=" + encodeURIComponent(result.message) : "export=started");
  }

  if (st.purpose === "register_gcp" && st.provider_id === "google_merchant_center") {
    const setup = (q: string) => NextResponse.redirect(new URL(`/app/platform?${q}#merchant`, cfg.appUrl));
    if (!(await isPlatformAdmin(db, user.id))) return back("Not found, or you do not have access.");
    if (!tokens.scopes.includes(MERCHANT_SCOPE) || !tokens.accessToken) return setup("error=" + encodeURIComponent("Please allow access to Merchant Center on Google's screen."));
    const result = await registerMerchantProject(tokens.accessToken, st.external_account_id);
    if (!result.ok) return setup("error=" + encodeURIComponent(result.message));
    await savePlatformKey(db, cfg.tokenEncryptionKey!, "google_merchant", st.external_account_id, "-", user.id, result);
    return setup("ok=" + encodeURIComponent(result.message));
  }

  if (st.purpose === "create" && st.create_options && (st.provider_id === "ga4" || st.provider_id === "google_search_console")) {
    const createPage = (msg: string) =>
      NextResponse.redirect(new URL(`/app/connections/create?provider=${st.provider_id}&error=${encodeURIComponent(msg)}`, cfg.appUrl));
    const needed = createScopes(st.provider_id, Boolean(st.create_options.share_email));
    if (needed.some((s) => !tokens.scopes.includes(s))) return createPage("Please allow all the permissions on Google's screen (tick every box) so the platform can create it.");
    if (!tokens.refreshToken) return createPage("Google did not return a long-lived authorization. Remove the app's access in your Google account and try again.");
    const job = await insertJob(db, cfg.tokenEncryptionKey!, {
      userId: user.id,
      workspaceId: st.workspace_id,
      companyId: st.company_id,
      provider: st.provider_id,
      site: st.create_options.site,
      shareEmail: st.create_options.share_email,
      refreshToken: tokens.refreshToken,
      scopes: tokens.scopes,
    });
    const next = await runJob(db, { clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret!, encryptionKey: cfg.tokenEncryptionKey!, redirectUri: cfg.google.redirectUri }, job);
    return NextResponse.redirect("external" in next ? next.external : new URL(`/app/connections/create/${next.job}`, cfg.appUrl).toString());
  }

  const required = st.provider_id === "ga4" ? GA4_SCOPE : st.provider_id === "google_search_console" ? GSC_SCOPE : st.provider_id === "google_business_profile" ? GBP_SCOPE : st.provider_id === "google_merchant_center" ? MERCHANT_SCOPE : GOOGLE_ADS_SCOPE;
  if (!tokens.scopes.includes(required)) return back("The required permission was not granted. Please tick the box to allow access.");
  if (!tokens.refreshToken) return back("Google did not return a long-lived authorization. Remove the app's access in your Google account and try again.");
  const refreshToken = tokens.refreshToken;
  const label = st.provider_id === "ga4" ? "Google Analytics" : st.provider_id === "google_search_console" ? "Search Console" : st.provider_id === "google_business_profile" ? "Business Profile" : st.provider_id === "google_merchant_center" ? "Merchant Center" : "Google Ads";

  // Which accounts can this Google user read? (Skipped when an ID was typed in.)
  let accounts: DiscoveredAccount[];
  if (st.external_account_id) {
    accounts = [{ id: st.external_account_id, name: defaultAccountName(st.provider_id, st.external_account_id), group: null }];
  } else {
    try {
      const accessToken = tokens.accessToken ?? (await refreshAccessToken({ clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret! }, refreshToken));
      accounts =
        st.provider_id === "ga4"
          ? await listGa4Properties(accessToken)
          : st.provider_id === "google_search_console"
          ? await listSearchConsoleSites(accessToken)
          : st.provider_id === "google_business_profile"
          ? await listBusinessLocations(accessToken)
          : st.provider_id === "google_merchant_center"
          ? await listMerchantAccounts(accessToken)
          : await listAdsCustomers(accessToken, { apiVersion: cfg.google.adsApiVersion, developerToken: cfg.google.adsDeveloperToken });
    } catch (err) {
      const e = err as ConnectorError;
      console.error(JSON.stringify({ level: "warn", msg: "oauth.discovery_failed", provider: st.provider_id, code: e.code, error: redact(e.message ?? "") }));
      // Google Ads: say exactly which step is missing (API off, test access only, …).
      if (st.provider_id === "google_ads" && (Object.values(ADS_ERRORS) as string[]).includes(e.message)) return back(e.message);
      if (st.provider_id === "google_business_profile" && e.code === "not_configured") {
        return back("Google has not opened its Business Profile data to this platform yet: the platform administrator requests access from Google once; it usually takes up to two weeks. Try again after that.");
      }
      if (st.provider_id === "google_merchant_center" && e.code === "not_configured" && /not registered/.test(e.message)) {
        return back("Merchant Center is not switched on for this platform yet: the platform administrator registers it once on the Platform setup page. Try again after that.");
      }
      if (e.code === "not_configured") {
        const project = /project number (\d+)/.exec(e.message)?.[1];
        return back(`${label} account listing is not enabled for this app yet (administrator: enable the API in Google Cloud${project ? `, project number ${project}` : ""}; it can take a few minutes to apply).`);
      }
      if (st.provider_id === "google_ads" && e.code === "permission_denied")
        return back("Google Ads did not allow this app to read your accounts yet: the app's Google Ads API access is still limited to test accounts.");
      return back(`Could not read your ${label} accounts from Google. Please try again.`);
    }
  }
  if (accounts.length === 0 && (st.provider_id === "ga4" || st.provider_id === "google_search_console")) {
    // Nothing to connect yet: offer to create it right here (owner, 2026-12-20).
    return NextResponse.redirect(new URL(`/app/connections/create?provider=${st.provider_id}&none=1`, cfg.appUrl));
  }
  if (accounts.length === 0) {
    return back(st.provider_id === "ga4"
      ? "This Google account has no Google Analytics 4 properties. Sign in with the Google account that has access to your GA4."
      : st.provider_id === "google_business_profile"
      ? "This Google account manages no Business Profile. Sign in with the Google account that manages your business on Google Maps."
      : st.provider_id === "google_merchant_center"
      ? "This Google account has no Merchant Center accounts. Sign in with the Google account that manages your products in Merchant Center."
      : st.provider_id === "google_search_console"
      ? "This Google account has no verified sites in Search Console. Sign in with the Google account that has access to your site in Search Console."
      : "This Google account has no Google Ads accounts. Sign in with the Google account that has access to your Google Ads.");
  }

  // Carried with the account, so the choose page keeps it too.
  accounts = accounts.map((a) => ({ ...a, signInExpiresAt: tokens.signInExpiresAt }));

  if (accounts.length === 1) {
    const connectionId = await withTransaction((c) =>
      createLiveConnection(c, {
        workspaceId: st.workspace_id,
        companyId: st.company_id,
        userId: user.id,
        provider: st.provider_id,
        account: accounts[0]!,
        refreshToken,
        scopes: tokens.scopes,
        encryptionKey: cfg.tokenEncryptionKey!,
      }),
    );
    // Nothing loads yet: the user first chooses data, period and schedule on the setup page.
    return NextResponse.redirect(new URL(`/app/connections/${connectionId}?setup=1`, cfg.appUrl));
  }

  // Several accounts: keep the encrypted grant for 30 minutes and let the user choose.
  const grant = await db.query<{ id: string }>(
    `insert into public.oauth_pending_grants (user_id, workspace_id, company_id, provider_id, ciphertext, scopes, accounts)
     values ($1, $2, $3, $4, 'pending', $5, $6) returning id`,
    [user.id, st.workspace_id, st.company_id, st.provider_id, tokens.scopes, JSON.stringify(accounts.slice(0, 500))],
  );
  const grantId = grant.rows[0]!.id;
  await db.query(`update public.oauth_pending_grants set ciphertext = $2 where id = $1`, [
    grantId,
    encryptSecret(refreshToken, cfg.tokenEncryptionKey!, `pending:${grantId}`),
  ]);
  return NextResponse.redirect(new URL(`/app/connections/choose?grant=${grantId}`, cfg.appUrl));
}
