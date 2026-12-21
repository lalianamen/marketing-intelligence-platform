import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { beginStoreOAuth } from "@/server/oauth/storeOAuth";
import { ETSY_AUTH_URL, ETSY_CONNECT_SCOPES, etsyRedirectUri } from "@/server/connectors/etsy";

// Starts Etsy's own sign-in and consent screen (authorization code + PKCE).
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const cfg = await loadConfigWithKeys();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections?oauth=${encodeURIComponent(msg)}`, cfg.appUrl));
  const app = cfg.commerce?.etsy;
  if (!app || !cfg.tokenEncryptionKey) return back("Etsy connections are not set up by the administrator yet (Platform setup → Etsy).");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const begun = await beginStoreOAuth(getPool(), cfg.tokenEncryptionKey, { userId: user.id, companyId: url.searchParams.get("company") ?? "", provider: "etsy" });
  if ("error" in begun) return back(begun.error);
  const auth = new URL(ETSY_AUTH_URL);
  auth.search = new URLSearchParams({
    response_type: "code",
    client_id: app.keystring,
    redirect_uri: etsyRedirectUri(cfg.appUrl),
    scope: ETSY_CONNECT_SCOPES.join(" "),
    state: begun.state,
    code_challenge: begun.challenge,
    code_challenge_method: "S256",
  }).toString();
  return NextResponse.redirect(auth.toString());
}
