import sharp from "sharp";
import { errorFromStatus, errorMessage, requestJson, StudioError, type FetchLike } from "./http";
import type { DiscoveredStudioAccount, PublishJob, StepResult, StudioMedia } from "./types";
import type { NumbersById } from "./fileResults";

// X (Twitter): sign-in, posting and the numbers of a post. X API v2, OAuth 2 with PKCE.
//   sign-in:  x.com/i/oauth2/authorize → /2/oauth2/token
//   a post:   media/upload/initialize → append (parts) → finalize → (video: wait) → POST /2/tweets
// Access tokens live 2 hours. Every refresh returns a NEW refresh token and the old one stops working,
// so a sign-in is kept in one place only (studio_accounts) and refreshed under a row lock (xSignIn.ts).
// X charges the platform's developer account for each request (see src/lib/studio/xText.ts).
// Status: tested against mocked HTTP; NOT verified live.

export const X_SCOPES = ["tweet.read", "tweet.write", "users.read", "media.write", "offline.access"];
const API = "https://api.x.com/2";
/** X takes parts of up to 8 MB and advises 5 or less. */
const PART = 4 * 1024 * 1024;
const MAX_IMAGE = 5 * 1000 * 1000;
const MAX_GIF = 15 * 1000 * 1000;
/** Uploading a big video stops after this long and goes on in the next step. */
const UPLOAD_MS = 60_000;

export interface XApp {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** What is stored (encrypted) for one account. */
export interface XSignIn {
  access: string;
  refresh: string;
  /** When the access token stops, ms. */
  until: number;
}

export function xDialogUrl(app: XApp, state: string, challenge: string): string {
  const u = new URL("https://x.com/i/oauth2/authorize");
  // X wants spaces in scope as %20, not "+".
  u.search = new URLSearchParams({
    response_type: "code", client_id: app.clientId, redirect_uri: app.redirectUri, scope: X_SCOPES.join(" "), state, code_challenge: challenge, code_challenge_method: "S256",
  }).toString().replace(/\+/g, "%20");
  return u.toString();
}

export function xError(status: number, body: string): StudioError {
  let detail = "";
  let code = "";
  try {
    const j = JSON.parse(body) as { detail?: string; title?: string; error?: string; errors?: { message?: string; detail?: string }[] };
    detail = j.detail ?? j.errors?.[0]?.message ?? j.errors?.[0]?.detail ?? "";
    code = typeof j.error === "string" ? j.error : "";
  } catch {
    /* not JSON */
  }
  const msg = `x: ${detail || errorMessage(body) || `error ${status}`}`;
  if (status === 401 || code === "invalid_grant") return new StudioError("auth", "x: the sign-in expired; connect X again");
  if (status === 402) return new StudioError("permission", "x: the platform's X balance is empty; the platform owner tops it up at console.x.com");
  return errorFromStatus(status, msg);
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

async function token(f: FetchLike, app: XApp, form: Record<string, string>): Promise<XSignIn> {
  const basic = Buffer.from(`${encodeURIComponent(app.clientId)}:${encodeURIComponent(app.clientSecret)}`).toString("base64");
  const j = await requestJson(f, `${API}/oauth2/token`, { form, headers: { authorization: `Basic ${basic}` }, timeoutMs: 20_000 }, (status, body) => {
    // A used or withdrawn refresh token comes back as 400, wrong app keys as 401.
    if (/invalid_client|unauthorized_client/.test(body)) return new StudioError("not_configured", "x: X does not accept the platform's app keys; check them in Platform setup");
    return form.grant_type === "refresh_token" && status === 400 ? new StudioError("auth", "x: the sign-in expired; connect X again") : xError(status, body);
  });
  const access = String(j.access_token ?? "");
  const refresh = String(j.refresh_token ?? "");
  if (!access || !refresh) throw new StudioError("auth", "x: X did not keep the sign-in; connect X again");
  return { access, refresh, until: Date.now() + (Number(j.expires_in) || 7200) * 1000 };
}

export const exchangeXCode = (f: FetchLike, app: XApp, code: string, verifier: string) =>
  token(f, app, { grant_type: "authorization_code", code, redirect_uri: app.redirectUri, code_verifier: verifier });
export const refreshX = (f: FetchLike, app: XApp, refresh: string) => token(f, app, { grant_type: "refresh_token", refresh_token: refresh });

export async function discoverXAccount(f: FetchLike, s: XSignIn): Promise<DiscoveredStudioAccount> {
  const j = await requestJson(f, `${API}/users/me`, { headers: bearer(s.access) }, xError);
  const user = (j.data ?? {}) as { id?: string; username?: string };
  if (!user.id || !user.username) throw new StudioError("invalid", "x: X did not return the account");
  return { platform: "x_twitter", external_id: user.id, name: `@${user.username}`, details: { username: user.username }, token: JSON.stringify(s) };
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

/** X takes pictures up to 5 MB. Bigger or unusual ones are made into a JPEG; an animated GIF stays as it is. */
export async function forX(input: Buffer, mime: string): Promise<{ bytes: Buffer; mime: string; category: string }> {
  if (mime === "image/gif" && ((await sharp(input, { animated: true }).metadata()).pages ?? 1) > 1) {
    if (input.length > MAX_GIF) throw new StudioError("invalid", "x: an animated GIF can be up to 15 MB");
    return { bytes: input, mime, category: "tweet_gif" };
  }
  if (["image/jpeg", "image/png", "image/webp"].includes(mime) && input.length <= MAX_IMAGE) return { bytes: input, mime, category: "tweet_image" };
  for (const [side, quality] of [[4096, 88], [2048, 85], [1600, 75]] as const) {
    const bytes = await sharp(input).rotate().resize(side, side, { fit: "inside", withoutEnlargement: true }).flatten({ background: { r: 255, g: 255, b: 255 } }).toColorspace("srgb").jpeg({ quality }).toBuffer();
    if (bytes.length <= MAX_IMAGE) return { bytes, mime: "image/jpeg", category: "tweet_image" };
  }
  throw new StudioError("invalid", "x: the picture is too heavy");
}

interface Upload {
  id: string;
  /** Next part to send. */
  part: number;
  sent: boolean;
}

async function start(f: FetchLike, t: string, mime: string, size: number, category: string): Promise<Upload> {
  const j = await requestJson(f, `${API}/media/upload/initialize`, { method: "POST", headers: bearer(t), json: { media_type: mime, total_bytes: size, media_category: category } }, xError);
  const id = String((j.data as { id?: string } | undefined)?.id ?? "");
  if (!/^\d+$/.test(id)) throw new StudioError("unavailable", "x: X did not start the upload");
  return { id, part: 0, sent: false };
}

async function append(f: FetchLike, t: string, id: string, part: number, bytes: Buffer): Promise<void> {
  const body = new FormData();
  body.set("segment_index", String(part));
  body.set("media", new Blob([new Uint8Array(bytes)]), "part");
  await requestJson(f, `${API}/media/upload/${id}/append`, { method: "POST", headers: bearer(t), body, timeoutMs: 120_000 }, xError);
}

/** Seconds to wait while X prepares the file; 0 when it is ready. */
function processing(j: Record<string, unknown>): number {
  const p = (j.data as { processing_info?: { state?: string; check_after_secs?: number; error?: { message?: string } } } | undefined)?.processing_info;
  if (!p || p.state === "succeeded") return 0;
  if (p.state === "failed") throw new StudioError("invalid", `x: X could not process the file${p.error?.message ? `: ${p.error.message}` : ""}`);
  return Math.min(60, Math.max(3, Number(p.check_after_secs) || 5));
}

const finalize = async (f: FetchLike, t: string, id: string) => processing(await requestJson(f, `${API}/media/upload/${id}/finalize`, { method: "POST", headers: bearer(t) }, xError));
const status = async (f: FetchLike, t: string, id: string) => processing(await requestJson(f, `${API}/media/upload?command=STATUS&media_id=${id}`, { headers: bearer(t) }, xError));

async function sendVideo(f: FetchLike, job: PublishJob, m: StudioMedia, up: Upload): Promise<boolean> {
  const until = Date.now() + UPLOAD_MS;
  const parts = Math.ceil(m.size_bytes / PART);
  while (up.part < parts) {
    const from = up.part * PART;
    const bytes = await job.readFile(m, { start: from, end: Math.min(from + PART, m.size_bytes) - 1 });
    await append(f, job.account.token, up.id, up.part, bytes);
    up.part++;
    if (up.part < parts && Date.now() > until) return false;
  }
  return true;
}

export async function publishX(job: PublishJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const t = job.account.token;
  // X forgets an uploaded file after a day: a later "Try again" uploads it anew.
  const at = Number(job.state.at) || Date.now();
  const kept: Record<string, unknown> = Date.now() - at < 20 * 3600_000 ? job.state : {};
  const uploads = ((kept.uploads as Upload[] | undefined) ?? []).map((u) => ({ ...u }));
  const state = () => ({ uploads, at: kept === job.state ? at : Date.now() });
  if (job.media.length === 0) throw new StudioError("invalid", "no file chosen");

  if (!kept.ready) {
    for (const [i, m] of job.media.entries()) {
      let up = uploads[i];
      if (up?.sent) continue;
      let wait: number;
      if (m.kind === "video") {
        if (!up) uploads.push((up = await start(f, t, m.mime || "video/mp4", m.size_bytes, "tweet_video")));
        if (!(await sendVideo(f, job, m, up))) return { done: false, wait: 1, state: state() };
        wait = await finalize(f, t, up.id);
      } else {
        const pic = await forX(await job.readFile(m), m.mime);
        uploads.push((up = await start(f, t, pic.mime, pic.bytes.length, pic.category)));
        for (let part = 0; part * PART < pic.bytes.length; part++) await append(f, t, up.id, part, pic.bytes.subarray(part * PART, (part + 1) * PART));
        wait = await finalize(f, t, up.id);
      }
      up.sent = true;
      if (wait) return { done: false, wait, state: state() };
    }
    // Only videos and GIFs are prepared in the background; a picture is ready at once.
    if (kept.uploads) {
      for (const u of uploads) {
        const wait = await status(f, t, u.id);
        if (wait) return { done: false, wait, state: state() };
      }
    }
    // Remembered before posting: another try does not upload everything again.
    return { done: false, wait: 1, state: { ...state(), ready: true } };
  }

  const reply = job.options?.xReplies;
  let j: Record<string, unknown>;
  try {
    j = await requestJson(
      f,
      `${API}/tweets`,
      { method: "POST", headers: bearer(t), json: { text: job.caption, media: { media_ids: uploads.map((u) => u.id) }, ...(reply && reply !== "everyone" ? { reply_settings: reply } : {}) } },
      xError,
    );
  } catch (err) {
    // No clear answer: the post may be there already. Another try could publish and be charged twice.
    if (err instanceof StudioError && err.kind === "unavailable") throw new StudioError("invalid", "x: X did not answer after the post was sent. Look at your X page: if the post is not there, press Try again");
    throw err;
  }
  const id = String((j.data as { id?: string } | undefined)?.id ?? "");
  if (!id) throw new StudioError("invalid", "x: X did not return the post. Look at your X page before trying again");
  return { done: true, externalId: id, url: `https://x.com/i/status/${id}`, state: { ready: true } };
}

// ---------------------------------------------------------------------------
// Numbers of single posts (what a library file has brought)
// ---------------------------------------------------------------------------

/** Each post X returns is charged (once a day), so only the newest ones are asked. */
const MAX_POSTS = 20;

export async function xPostNumbers(f: FetchLike, account: { token: string }, ids: string[]): Promise<NumbersById> {
  const out: NumbersById = {};
  const ask = async (list: string[], fields: string) => {
    if (!list.length) return;
    const j = await requestJson(f, `${API}/tweets?${new URLSearchParams({ ids: list.join(","), "tweet.fields": fields })}`, { headers: bearer(account.token) }, xError);
    for (const p of (j.data as { id: string; public_metrics?: Record<string, number>; non_public_metrics?: Record<string, number> }[] | undefined) ?? []) {
      out[p.id] = [{ channel: "x", views: p.public_metrics?.impression_count ?? null, clicks: p.non_public_metrics?.url_link_clicks ?? null, spend: null }];
    }
  };
  const list = ids.filter((id) => /^\d{1,19}$/.test(id)).slice(0, MAX_POSTS);
  // X gives link clicks only for 30 days: older posts are left out of that answer, or X refuses it whole.
  await ask(list, "public_metrics,non_public_metrics").catch((err) => {
    if (!(err instanceof StudioError) || err.kind !== "invalid") throw err;
  });
  await ask(list.filter((id) => !out[id]), "public_metrics");
  return out;
}
