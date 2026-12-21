import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { beginStoreOAuth } from "@/server/oauth/storeOAuth";
import { EBAY_AUTH_URL, EBAY_CONNECT_SCOPES } from "@/server/connectors/ebay";

// Starts eBay's own sign-in and consent screen. The seller never types a password or key here.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const cfg = await loadConfigWithKeys();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections?oauth=${encodeURIComponent(msg)}`, cfg.appUrl));
  const app = cfg.commerce?.ebay;
  if (!app || !cfg.tokenEncryptionKey) return back("eBay connections are not set up by the administrator yet (Platform setup → eBay).");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const begun = await beginStoreOAuth(getPool(), cfg.tokenEncryptionKey, { userId: user.id, companyId: url.searchParams.get("company") ?? "", provider: "ebay" });
  if ("error" in begun) return back(begun.error);
  const auth = new URL(EBAY_AUTH_URL);
  auth.search = new URLSearchParams({ client_id: app.appId, redirect_uri: app.ruName, response_type: "code", scope: EBAY_CONNECT_SCOPES.join(" "), state: begun.state }).toString();
  return NextResponse.redirect(auth.toString());
}
