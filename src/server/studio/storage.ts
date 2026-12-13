import "server-only";
import { loadConfig } from "../config";
import { StudioError, type FetchLike } from "./http";

// Ad Studio files in Supabase Storage (private bucket "studio"). Only the server holds the
// service key. The browser uploads straight to Storage with a one-time signed upload link, so
// big videos never pass through the app's own functions (they have a small body limit).

export const BUCKET = "studio";

function base(): { url: string; key: string } {
  const cfg = loadConfig();
  if (!cfg.supabaseServiceRoleKey) throw new StudioError("not_configured", "file storage is not set up on this server");
  return { url: `${cfg.supabaseUrl.replace(/\/$/, "")}/storage/v1`, key: cfg.supabaseServiceRoleKey };
}

const enc = (path: string) => path.split("/").map(encodeURIComponent).join("/");

async function call(path: string, init: RequestInit, f: FetchLike = fetch): Promise<Response> {
  const { url, key } = base();
  let res: Response;
  try {
    res = await f(`${url}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, apikey: key, ...(init.headers ?? {}) } });
  } catch (err) {
    throw new StudioError("unavailable", `file storage unreachable (${(err as Error).name})`);
  }
  if (!res.ok && res.status !== 206) {
    const body = await res.text().catch(() => "");
    if (res.status === 404 || /not.?found|"statusCode":"404"|does not exist/i.test(body)) throw new StudioError("invalid", "the file is not in storage");
    if (res.status === 413 || /maximum allowed size|too large/i.test(body)) throw new StudioError("invalid", "the file is larger than storage allows");
    throw new StudioError(res.status >= 500 ? "unavailable" : "invalid", `file storage error (${res.status})`);
  }
  return res;
}

/** Creates the private bucket if it is not there yet (first upload on a new environment). */
async function ensureBucket(): Promise<void> {
  const { url, key } = base();
  const res = await fetch(`${url}/bucket`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, apikey: key, "content-type": "application/json" },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
  }).catch(() => null);
  if (res && !res.ok && res.status !== 409 && !/already exists|Duplicate/i.test(await res.text())) throw new StudioError("unavailable", "could not prepare file storage");
}

/** A one-time link the browser uses to PUT the file (valid 2 hours, Supabase default). */
export async function signedUploadUrl(path: string): Promise<string> {
  try {
    return await signedUploadUrlOnce(path);
  } catch (err) {
    if (!(err instanceof StudioError) || err.message !== "the file is not in storage") throw err;
    await ensureBucket(); // "Bucket not found"
    return signedUploadUrlOnce(path);
  }
}

async function signedUploadUrlOnce(path: string): Promise<string> {
  const res = await call(`/object/upload/sign/${BUCKET}/${enc(path)}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const json = (await res.json()) as { url?: string };
  if (!json.url) throw new StudioError("unavailable", "file storage did not return an upload link");
  return `${base().url}${json.url}`;
}

/** Size and type of an uploaded file, or null if it is not there. */
export async function objectInfo(path: string): Promise<{ size: number; mime: string } | null> {
  const slash = path.lastIndexOf("/");
  const res = await call(`/object/list/${BUCKET}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prefix: path.slice(0, slash), search: path.slice(slash + 1), limit: 5 }),
  });
  const list = (await res.json()) as { name?: string; metadata?: { size?: number; mimetype?: string } }[];
  const hit = list.find((o) => o.name === path.slice(slash + 1));
  if (!hit?.metadata?.size) return null;
  return { size: Number(hit.metadata.size), mime: String(hit.metadata.mimetype ?? "") };
}

/** A short-lived link to look at or fetch the file (for the page and for platforms that pull by URL). */
export async function signedDownloadUrl(path: string, seconds = 3600): Promise<string> {
  const res = await call(`/object/sign/${BUCKET}/${enc(path)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expiresIn: seconds }) });
  const json = (await res.json()) as { signedURL?: string; signedUrl?: string };
  const p = json.signedURL ?? json.signedUrl;
  if (!p) throw new StudioError("unavailable", "file storage did not return a link");
  return `${base().url}${p}`;
}

/** Signed links for many files at once (the library grid). */
export async function signedDownloadUrls(paths: string[], seconds = 3600): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  const res = await call(`/object/sign/${BUCKET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expiresIn: seconds, paths }) });
  const list = (await res.json()) as { path?: string; signedURL?: string; error?: string | null }[];
  for (const r of list) if (r.path && r.signedURL && !r.error) out.set(r.path, `${base().url}${r.signedURL}`);
  return out;
}

/** The file's bytes, whole or a byte range (for uploads in parts). */
export async function download(path: string, range?: { start: number; end: number }): Promise<Response> {
  return call(`/object/${BUCKET}/${enc(path)}`, { method: "GET", headers: range ? { range: `bytes=${range.start}-${range.end}` } : {} });
}

export async function downloadBytes(path: string): Promise<Buffer> {
  const res = await download(path);
  return Buffer.from(await res.arrayBuffer());
}

export async function removeObjects(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await call(`/object/${BUCKET}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefixes: paths }) });
}
