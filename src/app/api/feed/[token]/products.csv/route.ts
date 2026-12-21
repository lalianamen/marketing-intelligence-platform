import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { companyForFeed, feedItems } from "@/server/feed";
import { feedCsv } from "@/lib/feed";

// The product feed file that Meta, Google Merchant Center, TikTok and Pinterest fetch on a schedule.
// Public by its secret link; only public product data is in it.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getPool();
  const companyId = await companyForFeed(db, token, true);
  if (!companyId) return new Response("Not found", { status: 404 });
  const items = await feedItems(db, loadConfig().appUrl, companyId, token);
  return new Response(feedCsv(items), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "cache-control": "public, max-age=900",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
}
