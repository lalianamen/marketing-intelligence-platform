import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { redact } from "@/server/crypto";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { finishStoreOAuth } from "@/server/oauth/storeOAuth";
import { saveStoreConnection } from "@/server/connections/storeConnect";
import { ETSY_CONNECT_SCOPES, etsyExchangeCode, etsyRedirectUri, etsyShop } from "@/server/connectors/etsy";

// Etsy sends the shop owner back here with a code: it becomes a refresh token (stored encrypted)
// and the shop is connected.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const cfg = await loadConfigWithKeys();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections?oauth=${encodeURIComponent(msg)}`, cfg.appUrl));
  const app = cfg.commerce?.etsy;
  if (!app || !cfg.tokenEncryptionKey) return back("Etsy connections are not set up by the administrator yet (Platform setup → Etsy).");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const code = url.searchParams.get("code") ?? "";
  if (url.searchParams.get("error") || !code) return back("Etsy sign-in was cancelled or denied.");
  const st = await finishStoreOAuth(getPool(), cfg.tokenEncryptionKey, { userId: user.id, state: url.searchParams.get("state") ?? "", provider: "etsy" });
  if (!st) return back("This connection attempt expired. Please try again.");
  let id: string;
  try {
    const tokens = await etsyExchangeCode(fetch, app, { code, verifier: st.verifier, redirectUri: etsyRedirectUri(cfg.appUrl) });
    const shop = await etsyShop(fetch, app, tokens.accessToken);
    if (!shop) return back("This Etsy account has no shop. Sign in with the Etsy account that owns your shop.");
    id = await saveStoreConnection({
      userId: user.id,
      companyId: st.companyId,
      provider: "etsy",
      account: { id: shop.id, name: `Etsy · ${shop.name}` },
      secret: tokens.refreshToken,
      scopes: ETSY_CONNECT_SCOPES,
      encryptionKey: cfg.tokenEncryptionKey,
    });
  } catch (err) {
    const msg = (err as Error).message ?? "";
    console.error(JSON.stringify({ level: "warn", msg: "oauth.etsy_failed", error: redact(msg) }));
    if (/permission denied/.test(msg)) return back("Etsy did not let the platform read this shop yet: the platform's Etsy app has personal access only (its own shops). The administrator asks Etsy for commercial access.");
    return back("Etsy did not accept the sign-in. Please try again.");
  }
  return NextResponse.redirect(new URL(`/app/connections/${id}?setup=1`, cfg.appUrl));
}
