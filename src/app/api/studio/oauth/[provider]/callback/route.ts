import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { studioProviders } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { getCompanyAccess } from "@/server/auth/authz";
import { decryptSecret, redact, sha256Hex } from "@/server/crypto";
import { exchangeCode, listAdsCustomers } from "@/server/connectors/google";
import { saveDiscoveredAccounts } from "@/server/studio/accounts";
import { startYouTubeWait } from "@/server/studio/youtubeWait";
import { linkStudioDataSources } from "@/server/studio/dataLink";
import { discoverTikTokAccount, exchangeTikTokCode } from "@/server/studio/tiktok";
import { discoverTikTokAdAccounts, exchangeTikTokAdsCode } from "@/server/studio/tiktokAds";
import { discoverMicrosoftAccounts, exchangeMicrosoftCode } from "@/server/studio/microsoftApi";
import { microsoftAdsCfg } from "@/server/studio/platformCalls";
import { discoverXAccount, exchangeXCode } from "@/server/studio/x";
import { ADS_SCOPE, discoverYouTubeChannels } from "@/server/studio/google";
import { discoverBusinessLocations, GBP_NOT_OPEN } from "@/server/studio/googleBusiness";
import { GBP_SCOPE } from "@/server/connectors/businessProfile";
import { BACK_COOKIE, BACK_TO_START, UUID } from "@/lib/studio/guides";
import type { DiscoveredStudioAccount } from "@/server/studio/types";

// Ad Studio sign-in callback: single-use state for the same person, company access checked again,
// code exchanged for a token, and every account the person allowed is added (they can remove any).
export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: path } = await params;
  const url = new URL(request.url);
  const cfg = await loadConfigWithKeys();
  // Started from a file's Place page: back to that file, also when something went wrong.
  const media = request.cookies.get(BACK_COOKIE)?.value ?? "";
  const back = (q: Record<string, string>) => {
    if (media === BACK_TO_START || UUID.test(media)) {
      const result: Record<string, string> = q.error ? { error: q.error } : { connected: "1" };
      const to = media === BACK_TO_START ? `/app/start?${new URLSearchParams(result)}` : `/app/studio/place?${new URLSearchParams({ media, ...result })}`;
      const res = NextResponse.redirect(new URL(to, cfg.appUrl));
      res.cookies.delete({ name: BACK_COOKIE, path: "/api/studio/oauth" });
      return res;
    }
    // Bing ads are connected from their own page.
    if (path === "microsoft_ads") return NextResponse.redirect(new URL(`/app/search-ads?${new URLSearchParams({ on: "bing", ...q })}`, cfg.appUrl));
    // Old names → Connectors' channel notices.
    const map: Record<string, string> = { error: "channel_error", connected: "channels" };
    const out = new URLSearchParams(Object.entries(q).map(([k, v]) => [map[k] ?? k, v]));
    return NextResponse.redirect(new URL(`/app/studio/channels?${out}`, cfg.appUrl));
  };
  const ready = studioProviders(cfg);
  if (!["tiktok", "google", "tiktok_ads", "x_twitter", "microsoft_ads"].includes(path)) return back({ error: "Unknown platform." });
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  if (url.searchParams.get("error")) return back({ error: "The sign-in was cancelled or not allowed." });
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get(path === "tiktok_ads" ? "auth_code" : "code") ?? url.searchParams.get("code") ?? "";
  if (!state || !code) return back({ error: "The platform sent an incomplete answer. Please try again." });

  const db = getPool();
  const st = (
    await db.query<{ company_id: string; workspace_id: string; provider: string; verifier_ciphertext: string | null }>(
      `update public.studio_oauth_states set used_at = now()
        where state_hash = $1 and used_at is null and expires_at > now() and user_id = $2 and provider = any($3::text[])
        returning company_id, workspace_id, provider, verifier_ciphertext`,
      // Google has one registered return address for its three buttons; the state knows which was pressed.
      [sha256Hex(state), user.id, path === "google" ? ["google", "google_ads", "google_business"] : [path]],
    )
  ).rows[0];
  if (!st) return back({ error: "This sign-in attempt expired. Please try again." });
  const provider = st.provider;
  if ((await getCompanyAccess(db, user.id, st.company_id)) !== "manage") return back({ error: "Not found, or you do not have access." });

  let found: DiscoveredStudioAccount[] = [];
  try {
    if (provider === "tiktok" && ready.tiktok) {
      const t = cfg.studio.tiktok;
      const app = { clientKey: t.clientKey!, clientSecret: t.clientSecret!, redirectUri: t.redirectUri, audited: t.audited };
      const tok = await exchangeTikTokCode(fetch, app, code);
      found = [await discoverTikTokAccount(fetch, tok.access, tok.refresh, tok.openId)];
    } else if (provider === "tiktok_ads" && ready.tiktokAds) {
      const t = cfg.studio.tiktokAds;
      const app = { appId: t.appId!, secret: t.secret!, redirectUri: t.redirectUri };
      found = await discoverTikTokAdAccounts(fetch, app, await exchangeTikTokAdsCode(fetch, app, code));
    } else if (provider === "x_twitter" && ready.x && st.verifier_ciphertext) {
      const x = cfg.studio.x;
      const signIn = await exchangeXCode(fetch, { clientId: x.clientId!, clientSecret: x.clientSecret!, redirectUri: x.redirectUri }, code, decryptSecret(st.verifier_ciphertext, cfg.tokenEncryptionKey!, "studio-verifier"));
      found = [await discoverXAccount(fetch, signIn)];
    } else if (provider === "microsoft_ads" && ready.microsoftAds && st.verifier_ciphertext) {
      const app = microsoftAdsCfg(cfg);
      found = await discoverMicrosoftAccounts(fetch, app, await exchangeMicrosoftCode(fetch, app, code, decryptSecret(st.verifier_ciphertext, cfg.tokenEncryptionKey!, "studio-verifier")));
    } else if (path === "google" && ready.google && st.verifier_ciphertext) {
      const verifier = decryptSecret(st.verifier_ciphertext, cfg.tokenEncryptionKey!, "studio-verifier");
      const tok = await exchangeCode({ clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret!, redirectUri: cfg.studio.googleRedirectUri }, code, verifier);
      if (!tok.refreshToken || !tok.accessToken) return back({ error: "Google did not keep the sign-in. Please connect again and allow all requested access." });
      if (provider === "google_business") {
        if (!tok.scopes.includes(GBP_SCOPE)) return back({ error: "Google did not give access to the Business Profile. Connect again and leave the box ticked." });
        found = await discoverBusinessLocations(fetch, tok.accessToken, tok.refreshToken);
      } else if (provider === "google_ads") {
        if (!ready.googleAds || !tok.scopes.includes(ADS_SCOPE)) return back({ error: "Google did not give access to Google Ads. Connect again and leave the box ticked." });
      } else found = await discoverYouTubeChannels(fetch, tok.accessToken, tok.refreshToken);
      if (provider === "google" && found.length === 0 && !(ready.googleAds && tok.scopes.includes(ADS_SCOPE))) {
        // No channel yet: keep the sign-in for an hour, let them create one, connect it by itself.
        const wait = await startYouTubeWait(db, cfg.tokenEncryptionKey!, { workspaceId: st.workspace_id, companyId: st.company_id, userId: user.id }, tok.refreshToken);
        return NextResponse.redirect(new URL(`/app/studio/channels/youtube?wait=${wait}`, cfg.appUrl));
      }
      if (ready.googleAds && tok.scopes.includes(ADS_SCOPE)) {
        // A Google Ads problem (API off, test access only, no Ads account) must not block the YouTube channels.
        const ads = await listAdsCustomers(tok.accessToken, { apiVersion: cfg.google.adsApiVersion, developerToken: cfg.google.adsDeveloperToken, loginCustomerId: cfg.google.adsLoginCustomerId }).catch((err) => {
          if (found.length === 0) throw err;
          console.error(JSON.stringify({ level: "warn", msg: "studio.google_ads_discovery_failed", error: redact(String((err as Error).message ?? "")) }));
          return [];
        });
        found.push(...ads.map((a) => ({ platform: "google_ads" as const, external_id: a.id, name: a.name, details: a.currency ? { currency: a.currency } : {}, token: tok.refreshToken! })));
      }
    } else {
      return back({ error: "This platform is not set up on the server yet." });
    }
  } catch (err) {
    if ((err as Error).message === GBP_NOT_OPEN) return back({ error: GBP_NOT_OPEN });
    const e = err as { kind?: string; code?: string; message?: string };
    console.error(JSON.stringify({ level: "warn", msg: "studio.oauth_failed", provider, kind: e.kind ?? e.code, error: redact(String(e.message ?? "")) }));
    return back({ error: `The platform did not accept the sign-in${e.message ? `: ${redact(String(e.message)).slice(0, 200)}` : ""}. Please try again.` });
  }
  if (found.length === 0) {
    const hint = {
      google: "This Google account has no YouTube channel. Create one on youtube.com, or sign in with the account that owns the channel.",
      google_ads: "This Google account has no Google Ads account. Create one on ads.google.com, or sign in with the account that owns it.",
      google_business: "This Google account has no Business Profile. Sign in with the account that manages it, or create one on business.google.com.",
      microsoft_ads: "This Microsoft account has no Microsoft Ads account. Create one on ads.microsoft.com, or sign in with the account that owns it.",
      tiktok: "TikTok did not return the account.",
      tiktok_ads: "No TikTok ad account was shared. Connect again and choose your ad account.",
    }[provider as "google"];
    return back({ error: hint });
  }
  const n = await saveDiscoveredAccounts(db, cfg.tokenEncryptionKey!, { workspaceId: st.workspace_id, companyId: st.company_id, userId: user.id }, found);
  // Several business locations: which one belongs in the reports is the person's choice (Connectors).
  const forReports = found.filter((a) => a.platform !== "google_business").concat(found.filter((a) => a.platform === "google_business").length === 1 ? found.filter((a) => a.platform === "google_business") : []);
  // The same sign-in also feeds the ad numbers into Analytics (no second connect).
  await linkStudioDataSources({ db, supabase, encryptionKey: cfg.tokenEncryptionKey!, userId: user.id, workspaceId: st.workspace_id, companyId: st.company_id, found: forReports });
  return back({ connected: String(n) });
}
