import { createHash } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { studioProviders } from "@/server/config";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { requireCompanyAccess } from "@/server/auth/authz";
import { encryptSecret, randomToken, sha256Hex } from "@/server/crypto";
import { GOOGLE_AUTH_URL } from "@/server/connectors/google";
import { metaStudioDialogUrl } from "@/server/studio/meta";
import { tiktokDialogUrl } from "@/server/studio/tiktok";
import { tiktokAdsDialogUrl } from "@/server/studio/tiktokAds";
import { ADS_SCOPE, YOUTUBE_SCOPES } from "@/server/studio/google";

// Ad Studio sign-in: the platform's own screen (state bound to this person and company, 10 minutes).
// Nobody types a password or key into the platform.
const PROVIDERS = ["meta", "tiktok", "google", "tiktok_ads"] as const;
type Provider = (typeof PROVIDERS)[number];

export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: raw } = await params;
  const cfg = await loadConfigWithKeys();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections?channel_error=${encodeURIComponent(msg)}#channels`, cfg.appUrl));
  if (!PROVIDERS.includes(raw as Provider)) return back("Unknown platform.");
  const provider = raw as Provider;
  const ready = studioProviders(cfg);
  const on = { meta: ready.meta, tiktok: ready.tiktok, google: ready.google, tiktok_ads: ready.tiktokAds }[provider];
  if (!on) return back("This platform is not set up on the server yet.");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const companyId = new URL(request.url).searchParams.get("company") ?? "";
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
  const verifier = provider === "google" ? randomToken(48) : null;
  await db.query(
    `insert into public.studio_oauth_states (state_hash, user_id, workspace_id, company_id, provider, verifier_ciphertext, expires_at)
     values ($1, $2, $3, $4, $5, $6, now() + interval '10 minutes')`,
    [sha256Hex(state), user.id, workspaceId, companyId, provider, verifier ? encryptSecret(verifier, cfg.tokenEncryptionKey!, "studio-verifier") : null],
  );

  let target: string;
  if (provider === "meta") {
    target = metaStudioDialogUrl({ appId: cfg.meta.appId!, appSecret: cfg.meta.appSecret!, apiVersion: cfg.meta.apiVersion, redirectUri: cfg.studio.metaRedirectUri }, state);
  } else if (provider === "tiktok") {
    const t = cfg.studio.tiktok;
    target = tiktokDialogUrl({ clientKey: t.clientKey!, clientSecret: t.clientSecret!, redirectUri: t.redirectUri, audited: t.audited }, state);
  } else if (provider === "tiktok_ads") {
    const t = cfg.studio.tiktokAds;
    target = tiktokAdsDialogUrl({ appId: t.appId!, secret: t.secret!, redirectUri: t.redirectUri }, state);
  } else {
    const u = new URL(GOOGLE_AUTH_URL);
    u.search = new URLSearchParams({
      client_id: cfg.google.clientId!,
      redirect_uri: cfg.studio.googleRedirectUri,
      response_type: "code",
      scope: [...YOUTUBE_SCOPES, ...(ready.googleAds ? [ADS_SCOPE] : [])].join(" "),
      access_type: "offline",
      prompt: "select_account consent",
      include_granted_scopes: "false",
      state,
      code_challenge: createHash("sha256").update(verifier!).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    target = u.toString();
  }
  return NextResponse.redirect(target);
}
