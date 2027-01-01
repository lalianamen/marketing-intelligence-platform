import { createHash } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { studioProviders } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { requireCompanyAccess } from "@/server/auth/authz";
import { encryptSecret, randomToken, sha256Hex } from "@/server/crypto";
import { GOOGLE_AUTH_URL } from "@/server/connectors/google";
import { tiktokDialogUrl } from "@/server/studio/tiktok";
import { xDialogUrl } from "@/server/studio/x";
import { microsoftDialogUrl } from "@/server/studio/microsoftApi";
import { microsoftAdsCfg } from "@/server/studio/platformCalls";
import { tiktokAdsDialogUrl } from "@/server/studio/tiktokAds";
import { ADS_SCOPE, YOUTUBE_SCOPES } from "@/server/studio/google";
import { GBP_SCOPE } from "@/server/connectors/businessProfile";
import { BACK_COOKIE, BACK_TO_START, UUID } from "@/lib/studio/guides";

// Ad Studio sign-in: the platform's own screen (state bound to this person and company, 10 minutes).
// Nobody types a password or key into the platform.
// Facebook and Instagram have one sign-in for reports and posting: /api/oauth/meta/start.
// Google asks only for what the pressed button needs: the channel, the ads or the Business Profile.
const PROVIDERS = ["tiktok", "google", "google_ads", "google_business", "tiktok_ads", "x_twitter", "microsoft_ads"] as const;
type Provider = (typeof PROVIDERS)[number];

export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: raw } = await params;
  const cfg = await loadConfigWithKeys();
  const q = new URL(request.url).searchParams;
  const fromStart = q.get("back") === BACK_TO_START;
  const back = (msg: string) => NextResponse.redirect(new URL(`${fromStart ? "/app/start?error" : raw === "microsoft_ads" ? "/app/search-ads?on=bing&error" : "/app/studio/channels?channel_error"}=${encodeURIComponent(msg)}`, cfg.appUrl));
  if (!PROVIDERS.includes(raw as Provider)) return back("Unknown platform.");
  const provider = raw as Provider;
  const ready = studioProviders(cfg);
  const on = { tiktok: ready.tiktok, google: ready.google, google_ads: ready.googleAds, google_business: ready.googleBusiness, tiktok_ads: ready.tiktokAds, x_twitter: ready.x, microsoft_ads: ready.microsoftAds }[provider];
  if (!on) return back("This platform is not set up on the server yet.");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const companyId = q.get("company") ?? "";
  const db = getPool();
  let workspaceId: string;
  try {
    ({ workspaceId } = await requireCompanyAccess(db, user.id, companyId, "manage"));
  } catch {
    return back("Not found, or you do not have access.");
  }
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 10, 3600) as ok", [`studio-oauth:${user.id}`]);
  if (!rl.rows[0]?.ok) return back("Too many attempts. Please try again later.");

  const state = randomToken(32);
  const verifier = provider.startsWith("google") || provider === "x_twitter" || provider === "microsoft_ads" ? randomToken(48) : null;
  await db.query(
    `insert into public.studio_oauth_states (state_hash, user_id, workspace_id, company_id, provider, verifier_ciphertext, expires_at)
     values ($1, $2, $3, $4, $5, $6, now() + interval '10 minutes')`,
    [sha256Hex(state), user.id, workspaceId, companyId, provider, verifier ? encryptSecret(verifier, cfg.tokenEncryptionKey!, "studio-verifier") : null],
  );

  const challenge = verifier ? createHash("sha256").update(verifier).digest("base64url") : "";
  let target: string;
  if (provider === "tiktok") {
    const t = cfg.studio.tiktok;
    target = tiktokDialogUrl({ clientKey: t.clientKey!, clientSecret: t.clientSecret!, redirectUri: t.redirectUri, audited: t.audited }, state);
  } else if (provider === "tiktok_ads") {
    const t = cfg.studio.tiktokAds;
    target = tiktokAdsDialogUrl({ appId: t.appId!, secret: t.secret!, redirectUri: t.redirectUri }, state);
  } else if (provider === "x_twitter") {
    const x = cfg.studio.x;
    target = xDialogUrl({ clientId: x.clientId!, clientSecret: x.clientSecret!, redirectUri: x.redirectUri }, state, challenge);
  } else if (provider === "microsoft_ads") {
    target = microsoftDialogUrl(microsoftAdsCfg(cfg), state, challenge);
  } else {
    const u = new URL(GOOGLE_AUTH_URL);
    u.search = new URLSearchParams({
      client_id: cfg.google.clientId!,
      redirect_uri: cfg.studio.googleRedirectUri,
      response_type: "code",
      scope: (provider === "google_business" ? [GBP_SCOPE] : provider === "google_ads" ? [ADS_SCOPE] : [...YOUTUBE_SCOPES, ...(ready.googleAds ? [ADS_SCOPE] : [])]).join(" "),
      access_type: "offline",
      prompt: "select_account consent",
      include_granted_scopes: "false",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    target = u.toString();
  }
  const res = NextResponse.redirect(target);
  // Came from placing a file: after the sign-in the person returns to that file.
  const media = fromStart ? BACK_TO_START : (q.get("media") ?? "");
  if (fromStart || UUID.test(media)) res.cookies.set(BACK_COOKIE, media, { httpOnly: true, secure: cfg.appUrl.startsWith("https:"), sameSite: "lax", maxAge: 600, path: "/api/studio/oauth" });
  else res.cookies.delete({ name: BACK_COOKIE, path: "/api/studio/oauth" });
  return res;
}
