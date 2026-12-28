import { type NextRequest } from "next/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { verifyFileLinkToken } from "@/server/studio/fileLink";
import { forGoogleBusiness, forInstagram } from "@/server/studio/pictures";
import { download, downloadBytes } from "@/server/studio/storage";

// A library file behind a short-lived signed link (see fileLink.ts). Platforms fetch files from
// here; nobody can list files or guess links. Byte ranges are passed through for video players.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string; name: string }> }) {
  const { token } = await params;
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) return new Response("Not found", { status: 404 });
  const id = verifyFileLinkToken(cfg.tokenEncryptionKey, token);
  if (!id) return new Response("Link expired", { status: 404 });
  const m = (await getPool().query<{ storage_path: string; mime: string; size_bytes: number }>(
    `select storage_path, mime, size_bytes from public.studio_media where id = $1 and status = 'ready'`,
    [id],
  )).rows[0];
  if (!m) return new Response("Not found", { status: 404 });
  const prepare = { instagram: forInstagram, google: forGoogleBusiness }[req.nextUrl.searchParams.get("for") ?? ""];
  if (m.mime.startsWith("image/") && prepare) {
    try {
      const jpeg = await prepare(await downloadBytes(m.storage_path));
      return new Response(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg", "content-length": String(jpeg.length), "cache-control": "private, max-age=600", "x-content-type-options": "nosniff" } });
    } catch {
      return new Response("Not available", { status: 502 });
    }
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "");
  try {
    const start = range ? Number(range[1]) : 0;
    const end = range && range[2] ? Math.min(Number(range[2]), m.size_bytes - 1) : m.size_bytes - 1;
    if (range && start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${m.size_bytes}` } });
    const res = await download(m.storage_path, range ? { start, end } : undefined);
    const headers: Record<string, string> = {
      "content-type": m.mime,
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=600",
      "x-content-type-options": "nosniff",
      "content-length": String(end - start + 1),
    };
    if (range) headers["content-range"] = `bytes ${start}-${end}/${m.size_bytes}`;
    return new Response(res.body, { status: range ? 206 : 200, headers });
  } catch {
    return new Response("Not available", { status: 502 });
  }
}
