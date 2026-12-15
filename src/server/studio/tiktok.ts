import { errorMessage, requestJson, StudioError, type FetchLike } from "./http";
import type { DiscoveredStudioAccount, PublishJob, StepResult } from "./types";

// TikTok for Ad Studio (posting). Login Kit for Web (OAuth 2, scopes user.info.basic + video.publish)
// and the Content Posting API, Direct Post:
//   video: creator_info → video/init (FILE_UPLOAD) → PUT the bytes (one or more parts) → status/fetch
//   photos: content/init (PULL_FROM_URL; the address must be verified in the TikTok app settings)
// Access tokens live 24 hours, refresh tokens 365 days; a refresh may return a new refresh token.
// Until TikTok audits the app, posts can only be private (SELF_ONLY): TikTok's rule, not ours.

export const TIKTOK_SCOPES = ["user.info.basic", "video.publish"];
const API = "https://open.tiktokapis.com/v2";

export interface TikTokApp {
  clientKey: string;
  clientSecret: string;
  redirectUri: string;
  audited: boolean;
}

export function tiktokDialogUrl(app: TikTokApp, state: string): string {
  const u = new URL("https://www.tiktok.com/v2/auth/authorize/");
  u.search = new URLSearchParams({ client_key: app.clientKey, response_type: "code", scope: TIKTOK_SCOPES.join(","), redirect_uri: app.redirectUri, state }).toString();
  return u.toString();
}

export function tiktokError(status: number, body: string): StudioError {
  let code = "";
  try {
    const j = JSON.parse(body) as { error?: { code?: string } | string };
    code = typeof j.error === "string" ? j.error : (j.error?.code ?? "");
  } catch {
    /* not JSON */
  }
  const msg = `tiktok: ${errorMessage(body) || code || `error ${status}`}`;
  if (status === 401 || ["access_token_invalid", "invalid_grant", "token_expired"].includes(code)) return new StudioError("auth", "tiktok: the sign-in expired; connect TikTok again");
  if (status === 429 || code === "rate_limit_exceeded" || code === "spam_risk_too_many_posts") return new StudioError("rate", msg);
  if (code === "scope_not_authorized" || code === "unaudited_client_can_only_post_to_private_accounts" || status === 403) return new StudioError("permission", msg);
  if (status >= 500) return new StudioError("unavailable", msg);
  return new StudioError("invalid", msg);
}

/** TikTok answers 200 with error.code != "ok" for some failures. */
function checkOk(json: Record<string, unknown>): Record<string, unknown> {
  const e = json.error as { code?: string } | undefined;
  if (e && e.code && e.code !== "ok") throw tiktokError(400, JSON.stringify(json));
  return (json.data as Record<string, unknown> | undefined) ?? {};
}

async function token(f: FetchLike, app: TikTokApp, form: Record<string, string>): Promise<{ access: string; refresh: string; openId: string }> {
  const j = await requestJson(f, `${API}/oauth/token/`, { form: { client_key: app.clientKey, client_secret: app.clientSecret, ...form } }, tiktokError);
  if (typeof j.error === "string" && j.error) throw tiktokError(400, JSON.stringify(j));
  const access = String(j.access_token ?? "");
  if (!access) throw new StudioError("auth", "tiktok: no access token in the answer");
  return { access, refresh: String(j.refresh_token ?? form.refresh_token ?? ""), openId: String(j.open_id ?? "") };
}

export const exchangeTikTokCode = (f: FetchLike, app: TikTokApp, code: string) => token(f, app, { code, grant_type: "authorization_code", redirect_uri: app.redirectUri });
export const refreshTikTok = (f: FetchLike, app: TikTokApp, refreshToken: string) => token(f, app, { grant_type: "refresh_token", refresh_token: refreshToken });

/** The signed-in TikTok account (the stored token is the refresh token). */
export async function discoverTikTokAccount(f: FetchLike, access: string, refresh: string, openId: string): Promise<DiscoveredStudioAccount> {
  const j = await requestJson(f, `${API}/user/info/?fields=open_id,display_name,avatar_url`, { headers: { authorization: `Bearer ${access}` } }, tiktokError);
  const user = (checkOk(j).user ?? {}) as Record<string, unknown>;
  const id = String(user.open_id ?? openId);
  if (!id) throw new StudioError("invalid", "tiktok: account id missing");
  return { platform: "tiktok", external_id: id.slice(0, 100), name: String(user.display_name ?? "TikTok account").slice(0, 150), details: {}, token: refresh };
}

const auth = (t: string) => ({ authorization: `Bearer ${t}` });

/** Who can see the post: public when TikTok allows it for this app and account, otherwise only the creator. */
export function choosePrivacy(options: unknown, audited: boolean, wanted?: string): string {
  const list = Array.isArray(options) ? options.map(String) : [];
  if (!audited) return "SELF_ONLY";
  if (wanted && list.includes(wanted)) return wanted;
  if (list.includes("PUBLIC_TO_EVERYONE")) return "PUBLIC_TO_EVERYONE";
  return "SELF_ONLY";
}

/** Upload parts for TikTok: one part up to 64 MB; above that 10 MB parts, the last one takes the rest. */
export function tiktokChunks(size: number): { chunkSize: number; count: number } {
  const MB = 1024 * 1024;
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) };
}

export async function publishTikTok(app: TikTokApp, job: PublishJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const t = job.account.token;
  const s = { ...job.state };
  const first = job.media[0];
  if (!first) throw new StudioError("invalid", "no file chosen");

  if (!s.publish_id) {
    const info = checkOk(await requestJson(f, `${API}/post/publish/creator_info/query/`, { method: "POST", headers: auth(t), json: {} }, tiktokError));
    const o = job.options ?? {};
    const privacy = choosePrivacy(info.privacy_level_options, app.audited, o.tiktokPrivacy);
    s.privacy = privacy;
    const title = (job.caption || job.title).slice(0, 2200);
    if (first.kind === "video") {
      if (job.media.length > 1) throw new StudioError("invalid", "tiktok: one video per post");
      const { chunkSize, count } = tiktokChunks(first.size_bytes);
      const d = checkOk(
        await requestJson(
          f,
          `${API}/post/publish/video/init/`,
          {
            method: "POST",
            headers: auth(t),
            json: {
              post_info: { title, privacy_level: privacy, disable_comment: o.allowComments === false, disable_duet: o.allowDuet === false, disable_stitch: o.allowStitch === false },
              source_info: { source: "FILE_UPLOAD", video_size: first.size_bytes, chunk_size: chunkSize, total_chunk_count: count },
            },
          },
          tiktokError,
        ),
      );
      s.publish_id = String(d.publish_id ?? "");
      const uploadUrl = String(d.upload_url ?? "");
      if (!s.publish_id || !uploadUrl) throw new StudioError("unavailable", "tiktok did not return an upload address");
      for (let i = 0; i < count; i++) {
        const start = i * chunkSize;
        const end = i === count - 1 ? first.size_bytes - 1 : start + chunkSize - 1;
        const bytes = await job.readFile(first, { start, end });
        let res: Response;
        try {
          res = await f(uploadUrl, {
            method: "PUT",
            headers: { "content-type": first.mime || "video/mp4", "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${first.size_bytes}` },
            body: new Uint8Array(bytes),
            signal: AbortSignal.timeout(240_000),
          });
        } catch (err) {
          throw new StudioError("unavailable", `tiktok upload failed (${(err as Error).name})`);
        }
        if (!res.ok && res.status !== 206) throw tiktokError(res.status, await res.text());
      }
    } else {
      const d = checkOk(
        await requestJson(
          f,
          `${API}/post/publish/content/init/`,
          {
            method: "POST",
            headers: auth(t),
            json: {
              post_info: { title: (job.title || job.caption).slice(0, 90), description: job.caption.slice(0, 4000), privacy_level: privacy, disable_comment: o.allowComments === false, auto_add_music: true },
              source_info: { source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: job.media.map((m) => m.url) },
              post_mode: "DIRECT_POST",
              media_type: "PHOTO",
            },
          },
          tiktokError,
        ),
      );
      s.publish_id = String(d.publish_id ?? "");
      if (!s.publish_id) throw new StudioError("unavailable", "tiktok did not accept the photos");
    }
    return { done: false, wait: 10, state: s };
  }

  const st = checkOk(await requestJson(f, `${API}/post/publish/status/fetch/`, { method: "POST", headers: auth(t), json: { publish_id: s.publish_id } }, tiktokError));
  const status = String(st.status ?? "");
  if (status === "FAILED") throw new StudioError("invalid", `tiktok could not publish: ${String(st.fail_reason ?? "unknown reason")}`);
  if (status !== "PUBLISH_COMPLETE") return { done: false, wait: 15, state: s };
  const ids = (st.publicaly_available_post_id ?? st.publicly_available_post_id) as unknown[] | undefined;
  const postId = ids && ids.length ? String(ids[0]) : String(s.publish_id);
  return { done: true, externalId: postId, url: ids && ids.length ? `https://www.tiktok.com/video/${postId}` : null, state: s };
}
