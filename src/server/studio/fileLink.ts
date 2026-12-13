import { createHmac, timingSafeEqual } from "node:crypto";

// Short-lived public links to one library file, on the app's own address:
//   <APP_URL>/api/studio/file/<media id>.<expiry>.<signature>/<file name>
// Platforms that fetch files by URL (Instagram, Facebook, TikTok) use them. TikTok accepts photos
// only from an address the app owner verified, which is why links are on the app's own domain.

const sign = (key: string, payload: string) =>
  createHmac("sha256", createHmac("sha256", Buffer.from(key, "base64")).update("studio-file-link").digest()).update(payload).digest("base64url");

export function fileLinkToken(key: string, mediaId: string, ttlSeconds = 6 * 3600, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  const payload = `${mediaId}.${exp}`;
  return `${payload}.${sign(key, payload)}`;
}

/** The media id if the token is genuine and not expired; otherwise null. */
export function verifyFileLinkToken(key: string, token: string, now = Date.now()): string | null {
  const m = /^([0-9a-f-]{36})\.(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const [, id, exp, sig] = m;
  if (Number(exp) < Math.floor(now / 1000)) return null;
  const want = Buffer.from(sign(key, `${id}.${exp}`));
  const got = Buffer.from(sig!);
  return want.length === got.length && timingSafeEqual(want, got) ? id! : null;
}

export function fileLink(appUrl: string, key: string, media: { id: string; file_name: string }, ttlSeconds?: number): string {
  const safe = media.file_name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80) || "file";
  return `${appUrl.replace(/\/$/, "")}/api/studio/file/${fileLinkToken(key, media.id, ttlSeconds)}/${encodeURIComponent(safe)}`;
}
