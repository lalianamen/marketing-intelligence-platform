import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { companyForFeed } from "@/server/feed";
import { fileLinkToken } from "@/server/studio/fileLink";

// A catalog photo link that never expires: it sends the catalog on to a fresh short-lived file link.
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, { params }: { params: Promise<{ token: string; id: string; name: string }> }) {
  const { token, id, name } = await params;
  const cfg = loadConfig();
  if (!UUID.test(id) || !cfg.tokenEncryptionKey) return new Response("Not found", { status: 404 });
  const db = getPool();
  const companyId = await companyForFeed(db, token);
  if (!companyId) return new Response("Not found", { status: 404 });
  const ok = (await db.query(`select 1 from public.studio_media where id = $1 and company_id = $2 and kind = 'image' and status = 'ready'`, [id, companyId])).rowCount;
  if (!ok) return new Response("Not found", { status: 404 });
  const url = `${cfg.appUrl.replace(/\/$/, "")}/api/studio/file/${fileLinkToken(cfg.tokenEncryptionKey, id, 6 * 3600)}/${encodeURIComponent(name.slice(0, 120))}`;
  return new Response(null, { status: 302, headers: { location: url, "cache-control": "public, max-age=3600" } });
}
