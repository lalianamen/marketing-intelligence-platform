import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { redact } from "@/server/crypto";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { finishStoreOAuth } from "@/server/oauth/storeOAuth";
import { saveStoreConnection } from "@/server/connections/storeConnect";
import { EBAY_CONNECT_SCOPES, ebayExchangeCode, ebayUser } from "@/server/connectors/ebay";

// eBay sends the seller back here (the RuName's "accepted" and "declined" address) with a code.
// The code becomes a refresh token, stored encrypted with the seller's home marketplace.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const cfg = await loadConfigWithKeys();
  const back = (msg: string) => NextResponse.redirect(new URL(`/app/connections?oauth=${encodeURIComponent(msg)}`, cfg.appUrl));
  const app = cfg.commerce?.ebay;
  if (!app || !cfg.tokenEncryptionKey) return back("eBay connections are not set up by the administrator yet (Platform setup → eBay).");
  const { user } = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", cfg.appUrl));
  const code = url.searchParams.get("code") ?? "";
  if (!code) return back("eBay sign-in was cancelled or denied.");
  const st = await finishStoreOAuth(getPool(), cfg.tokenEncryptionKey, { userId: user.id, state: url.searchParams.get("state") ?? "", provider: "ebay" });
  if (!st) return back("This connection attempt expired. Please try again.");
  let id: string;
  try {
    const tokens = await ebayExchangeCode(fetch, app, code);
    const seller = await ebayUser(fetch, tokens.accessToken);
    id = await saveStoreConnection({
      userId: user.id,
      companyId: st.companyId,
      provider: "ebay",
      account: { id: seller.id, name: `eBay · ${seller.name}` },
      secret: { refreshToken: tokens.refreshToken, marketplace: seller.marketplace },
      scopes: EBAY_CONNECT_SCOPES,
      encryptionKey: cfg.tokenEncryptionKey,
    });
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "oauth.ebay_failed", error: redact((err as Error).message ?? "") }));
    return back("eBay did not accept the sign-in. Please try again.");
  }
  return NextResponse.redirect(new URL(`/app/connections/${id}?setup=1`, cfg.appUrl));
}
