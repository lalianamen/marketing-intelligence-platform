import { type NextRequest, NextResponse } from "next/server";
import { loadConfig } from "@/server/config";
import { ebayChallengeResponse, ebayDeletionEndpoint, ebayVerificationToken } from "@/server/connectors/ebay";

// eBay's "Marketplace account deletion" notifications (eBay requires an endpoint for a
// production keyset). The platform keeps no eBay buyer or seller personal data (orders are
// stored without names, addresses, emails or phones), so a notification only needs an answer.
// GET: eBay's check that the endpoint is ours.
export async function GET(request: NextRequest) {
  const cfg = loadConfig();
  const code = new URL(request.url).searchParams.get("challenge_code") ?? "";
  if (!cfg.tokenEncryptionKey || !code || code.length > 200) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const challengeResponse = ebayChallengeResponse(code, ebayVerificationToken(cfg.tokenEncryptionKey), ebayDeletionEndpoint(cfg.appUrl));
  return NextResponse.json({ challengeResponse }, { status: 200 });
}

// POST: a deletion notification. Acknowledged; nothing personal is stored to delete.
export async function POST() {
  return new NextResponse(null, { status: 204 });
}
