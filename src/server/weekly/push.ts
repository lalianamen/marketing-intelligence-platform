import "server-only";
import { generateRequestDetails, generateVAPIDKeys } from "web-push";
import { decryptSecret, encryptSecret } from "../crypto";
import type { Queryable } from "../db";
import type { FetchLike } from "../connectors/google";

// Browser notifications (Web Push): free, no app store, no third-party service. The phone's browser
// gives an address at Apple, Google, Mozilla or Microsoft; the text is encrypted for that phone.

const AAD = "push-keys";

/** Only the browsers' own push services: the address comes from the browser, so it is never trusted. */
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;

export interface PushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function parseDevice(v: unknown): PushDevice | null {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const { endpoint, keys } = s ?? {};
  if (typeof endpoint !== "string" || endpoint.length > 1000 || typeof keys?.p256dh !== "string" || typeof keys.auth !== "string") return null;
  if (!/^[A-Za-z0-9_-]{80,100}=*$/.test(keys.p256dh) || !/^[A-Za-z0-9_-]{20,30}=*$/.test(keys.auth)) return null;
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || u.port || u.username || u.password || !PUSH_HOSTS.test(u.hostname)) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/** The platform's key pair, created the first time someone needs it: nothing to set up by hand. */
export async function pushKeys(db: Queryable, encKey: string): Promise<{ publicKey: string; privateKey: string }> {
  const read = async () => (await db.query<{ public_key: string; private_ciphertext: string }>(`select public_key, private_ciphertext from public.push_keys where id = 1`)).rows[0];
  let row = await read();
  if (!row) {
    const k = generateVAPIDKeys();
    // Two first visits at once: one pair stays, both read it back.
    await db.query(`insert into public.push_keys (id, public_key, private_ciphertext) values (1, $1, $2) on conflict (id) do nothing`, [k.publicKey, encryptSecret(k.privateKey, encKey, AAD)]);
    row = (await read())!;
  }
  return { publicKey: row.public_key, privateKey: decryptSecret(row.private_ciphertext, encKey, AAD) };
}

export interface PushPayload {
  title: string;
  body: string;
  /** Path on this site that a tap opens. */
  url: string;
  /** A newer notification with the same tag replaces the older one. */
  tag: string;
}

/** gone: the person removed the app or took the permission back; the address never works again. */
export async function sendPush(keys: { publicKey: string; privateKey: string }, appUrl: string, d: PushDevice, payload: PushPayload, fetchImpl: FetchLike = fetch): Promise<"sent" | "gone" | "failed"> {
  try {
    const r = generateRequestDetails({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(payload), {
      vapidDetails: { subject: appUrl.startsWith("https://") ? appUrl : "https://localhost.invalid", ...keys },
      TTL: 2 * 86_400,
      urgency: "normal",
    });
    const { "Content-Length": _length, ...headers } = r.headers as Record<string, string>; // fetch counts it itself
    const res = await fetchImpl(r.endpoint, { method: "POST", headers, body: new Uint8Array(r.body!), redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (res.ok) return "sent";
    if (res.status === 404 || res.status === 410) return "gone";
    console.error(JSON.stringify({ level: "warn", msg: "push.refused", host: new URL(d.endpoint).hostname, status: res.status }));
    return "failed";
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "push.failed", error: (err as Error).name }));
    return "failed";
  }
}
