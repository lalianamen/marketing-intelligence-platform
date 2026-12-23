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
import { BACK_COOKIE, metaMissing, UUID } from "@/lib/studio/guides";
import { linkStudioDataSources } from "@/server/studio/dataLink";
import { discoverMetaAccounts, exchangeMetaStudioCode, grantedMetaPermissions, splitByPermission } from "@/server/studio/meta";
import { discoverTikTokAccount, exchangeTikTokCode } from "@/server/studio/tiktok";
import { discoverTikTokAdAccounts, exchangeTikTokAdsCode } from "@/server/studio/tiktokAds";
import { ADS_SCOPE, discoverYouTubeChannels } from "@/server/studio/google";
import type { DiscoveredStudioAccount } from "@/server/studio/types";

// Ad Studio sign-in callback: single-use state for the same person, company access checked again,
// code exchanged for a token, and every account the person allowed is added (they can remove any).
export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const url = new URL(request.url);
  const cfg = await loadConfigWithKeys();
  const back = (q: Record<string, string>) => {
    // Old names → Connectors' channel notices.
    const map: Record<string, string> = { error: "channel_error", connected: "channels", missing: "missing" };
    const out = new URLSearchParams(Object.entries(q).map(([k, v]) => [map[k] ?? k, v]));
    return NextResponse.redirect(new URL(`/app/studio/channels?${out}`, cfg.appUrl));
  };
  const ready = studioProviders(cfg);
  if (!["meta", "tiktok", "google", "tiktok_ads"].includes(provider)) return back({ error: "Unknown platform." });
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  if (url.searchParams.get("error")) return back({ error: "The sign-in was cancelled or not allowed." });
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get(provider === "tiktok_ads" ? "auth_code" : "code") ?? url.searchParams.get("code") ?? "";
  if (!state || !code) return back({ error: "The platform sent an incomplete answer. Please try again." });

  const db = getPool();
  const st = (
    await db.query<{ company_id: string; workspace_id: string; verifier_ciphertext: string | null }>(
      `update public.studio_oauth_states set used_at = now()
        where state_hash = $1 and used_at is null and expires_at > now() and user_id = $2 and provider = $3
        returning company_id, workspace_id, verifier_ciphertext`,
      [sha256Hex(state), user.id, provider],
    )
  ).rows[0];
  if (!st) return back({ error: "This sign-in attempt expired. Please try again." });
  if ((await getCompanyAccess(db, user.id, st.company_id)) !== "manage") return back({ error: "Not found, or you do not have access." });

  let found: DiscoveredStudioAccount[] = [];
  // Facebook: what can be read may be more than what can be posted to (the person can untick permissions).
  let data: DiscoveredStudioAccount[] | null = null;
  let refused: "facebook_page" | "instagram" | null = null;
  let shared: DiscoveredStudioAccount[] = [];
  try {
    if (provider === "meta" && ready.meta) {
      const app = { appId: cfg.meta.appId!, appSecret: cfg.meta.appSecret!, apiVersion: cfg.meta.apiVersion, redirectUri: cfg.meta.redirectUri };
      const signIn = await exchangeMetaStudioCode(fetch, app, code);
      const [all, granted] = await Promise.all([discoverMetaAccounts(fetch, app, signIn.token, signIn.expiresAt), grantedMetaPermissions(fetch, app, signIn.token)]);
      shared = all;
      ({ publish: found, data, refused } = splitByPermission(all, granted));
    } else if (provider === "tiktok" && ready.tiktok) {
      const t = cfg.studio.tiktok;
      const app = { clientKey: t.clientKey!, clientSecret: t.clientSecret!, redirectUri: t.redirectUri, audited: t.audited };
      const tok = await exchangeTikTokCode(fetch, app, code);
      found = [await discoverTikTokAccount(fetch, tok.access, tok.refresh, tok.openId)];
    } else if (provider === "tiktok_ads" && ready.tiktokAds) {
      const t = cfg.studio.tiktokAds;
      const app = { appId: t.appId!, secret: t.secret!, redirectUri: t.redirectUri };
      found = await discoverTikTokAdAccounts(fetch, app, await exchangeTikTokAdsCode(fetch, app, code));
    } else if (provider === "google" && ready.google && st.verifier_ciphertext) {
      const verifier = decryptSecret(st.verifier_ciphertext, cfg.tokenEncryptionKey!, "studio-verifier");
      const tok = await exchangeCode({ clientId: cfg.google.clientId!, clientSecret: cfg.google.clientSecret!, redirectUri: cfg.studio.googleRedirectUri }, code, verifier);
      if (!tok.refreshToken || !tok.accessToken) return back({ error: "Google did not keep the sign-in. Please connect again and allow all requested access." });
      found = await discoverYouTubeChannels(fetch, tok.accessToken, tok.refreshToken);
      if (found.length === 0 && !(ready.googleAds && tok.scopes.includes(ADS_SCOPE))) {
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
        found.push(...ads.map((a) => ({ platform: "google_ads" as const, external_id: a.id, name: a.name, details: {}, token: tok.refreshToken! })));
      }
    } else {
      return back({ error: "This platform is not set up on the server yet." });
    }
  } catch (err) {
    const e = err as { kind?: string; code?: string; message?: string };
    console.error(JSON.stringify({ level: "warn", msg: "studio.oauth_failed", provider, kind: e.kind ?? e.code, error: redact(String(e.message ?? "")) }));
    return back({ error: `The platform did not accept the sign-in${e.message ? `: ${redact(String(e.message)).slice(0, 200)}` : ""}. Please try again.` });
  }
  // Facebook: no Page shared → open the step-by-step guide at the Page step.
  if (provider === "meta" && shared.length === 0) return NextResponse.redirect(new URL("/app/studio/channels/meta?missing=page", cfg.appUrl));
  if (provider !== "meta" && found.length === 0) {
    const hint = {
      google: "This Google account has no YouTube channel. Create one on youtube.com, or sign in with the account that owns the channel.",
      tiktok: "TikTok did not return the account.",
      tiktok_ads: "No TikTok ad account was shared. Connect again and choose your ad account.",
    }[provider as "google"];
    return back({ error: hint });
  }
  const n = await saveDiscoveredAccounts(db, cfg.tokenEncryptionKey!, { workspaceId: st.workspace_id, companyId: st.company_id, userId: user.id }, found);
  // The same sign-in also feeds the ad numbers into Analytics (no second connect).
  await linkStudioDataSources({ db, supabase, encryptionKey: cfg.tokenEncryptionKey!, userId: user.id, workspaceId: st.workspace_id, companyId: st.company_id, found: data ?? found });
  if (provider === "meta") {
    // Ad accounts alone, or Pages without Instagram: save them, then point at the missing step.
    const missing = metaMissing(shared);
    if (refused) {
      return back({
        ...(found.length ? { connected: String(n) } : {}),
        error: refused === "facebook_page"
          ? "Facebook did not give permission to post to your Page. Press Connect again and leave every switch on."
          : "Facebook did not give permission to post to Instagram. Press Connect again and leave every switch on.",
      });
    }
    if (missing === "page") return NextResponse.redirect(new URL("/app/studio/channels/meta?missing=page", cfg.appUrl));
    if (missing === "instagram") return back({ connected: String(n), missing: "instagram" });
  }
  const media = request.cookies.get(BACK_COOKIE)?.value ?? "";
  if (UUID.test(media)) {
    const res = NextResponse.redirect(new URL(`/app/studio/place?media=${media}&connected=${n}`, cfg.appUrl));
    res.cookies.delete({ name: BACK_COOKIE, path: "/api/studio/oauth" });
    return res;
  }
  return back({ connected: String(n) });
}
