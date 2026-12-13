import { AREAS } from "../../lib/studio/platforms";
import { requestJson, StudioError, type FetchLike } from "./http";
import type { CampaignJob, CampaignSwitch, DiscoveredStudioAccount, StepResult } from "./types";

// TikTok ads for Ad Studio: TikTok API for Business (Marketing API v1.3).
// Sign-in: the advertiser authorizes the app (business-api.tiktok.com/portal/auth); the
// long-term access token works for the authorized ad accounts until revoked.
// Campaign: video by URL → cover picture → campaign (DISABLE) → ad group (place, daily budget,
// dates, DISABLE) → ad shown as the TikTok account linked to the ad account (an "identity").

const API = "https://business-api.tiktok.com/open_api/v1.3";

export interface TikTokAdsApp {
  appId: string;
  secret: string;
  redirectUri: string;
}

export function tiktokAdsDialogUrl(app: TikTokAdsApp, state: string): string {
  const u = new URL("https://business-api.tiktok.com/portal/auth");
  u.search = new URLSearchParams({ app_id: app.appId, state, redirect_uri: app.redirectUri }).toString();
  return u.toString();
}

export function tiktokAdsError(status: number, body: string): StudioError {
  let code = 0;
  let message = "";
  try {
    const j = JSON.parse(body) as { code?: number; message?: string };
    code = Number(j.code ?? 0);
    message = String(j.message ?? "");
  } catch {
    message = body.slice(0, 200);
  }
  const msg = `tiktok ads: ${message || `error ${status || code}`}`;
  if ([40102, 40104, 40105].includes(code) || status === 401) return new StudioError("auth", "tiktok ads: the sign-in expired; connect TikTok ads again");
  if (code === 40001 || code === 40007 || status === 403) return new StudioError("permission", msg);
  if ([40100, 40016, 51021].includes(code) || status === 429) return new StudioError("rate", msg);
  if (code >= 50000 || status >= 500) return new StudioError("unavailable", msg);
  return new StudioError("invalid", msg);
}

/** TikTok answers HTTP 200 with code != 0 on errors. */
async function call(f: FetchLike, path: string, token: string | null, opts: { query?: Record<string, unknown>; json?: unknown }): Promise<Record<string, unknown>> {
  const u = new URL(`${API}${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) u.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
  const j = await requestJson(f, u.toString(), { method: opts.json === undefined ? "GET" : "POST", headers: token ? { "access-token": token } : {}, json: opts.json }, tiktokAdsError);
  if (Number(j.code ?? 0) !== 0) throw tiktokAdsError(200, JSON.stringify(j));
  return (j.data as Record<string, unknown> | undefined) ?? {};
}

export async function exchangeTikTokAdsCode(f: FetchLike, app: TikTokAdsApp, authCode: string): Promise<string> {
  const d = await call(f, "/oauth2/access_token/", null, { json: { app_id: app.appId, secret: app.secret, auth_code: authCode } });
  const t = String(d.access_token ?? "");
  if (!t) throw new StudioError("auth", "tiktok ads: no access token in the answer");
  return t;
}

export async function discoverTikTokAdAccounts(f: FetchLike, app: TikTokAdsApp, token: string): Promise<DiscoveredStudioAccount[]> {
  const d = await call(f, "/oauth2/advertiser/get/", token, { query: { app_id: app.appId, secret: app.secret } });
  const list = (d.list as Record<string, unknown>[] | undefined) ?? [];
  const ids = list.map((a) => String(a.advertiser_id ?? "")).filter((id) => /^\d{1,30}$/.test(id)).slice(0, 50);
  const info = new Map<string, Record<string, unknown>>();
  if (ids.length) {
    try {
      const i = await call(f, "/advertiser/info/", token, { query: { advertiser_ids: ids, fields: ["name", "currency", "timezone"] } });
      for (const a of (i.list as Record<string, unknown>[] | undefined) ?? []) info.set(String(a.advertiser_id), a);
    } catch {
      // Names and currency are a convenience; the account works without them.
    }
  }
  return list
    .filter((a) => ids.includes(String(a.advertiser_id)))
    .map((a) => {
      const id = String(a.advertiser_id);
      const more = info.get(id) ?? {};
      const currency = more.currency ? String(more.currency) : null;
      return {
        platform: "tiktok_ads" as const,
        external_id: id,
        name: `${String(a.advertiser_name ?? more.name ?? `TikTok ads ${id}`).slice(0, 150)}${currency ? ` (${currency})` : ""}`,
        details: { currency, timezone: more.timezone ? String(more.timezone) : null },
        token,
      };
    });
}

/** "YYYY-MM-DD HH:MM:SS" in UTC, the format TikTok takes for schedules. */
export const tiktokTime = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

export async function buildTikTokCampaign(job: CampaignJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const adv = job.account.external_id;
  const t = job.account.token;
  const c = job.campaign;
  const s = { ...job.state };
  const m = job.media[0];
  if (!m || m.kind !== "video") throw new StudioError("invalid", "tiktok ads: choose a video");
  if (c.goal === "calls") throw new StudioError("invalid", "tiktok ads: phone-call ads are not available here; choose website visits or reach");
  if (c.goal === "traffic" && !c.linkUrl) throw new StudioError("invalid", "add the website address the ad opens");

  if (!s.identity_id) {
    const d = await call(f, "/identity/get/", t, { query: { advertiser_id: adv } });
    const list = ((d.identity_list ?? d.list) as Record<string, unknown>[] | undefined) ?? [];
    const id = list.find((x) => x.identity_type === "TT_USER") ?? list.find((x) => x.identity_type === "BC_AUTH_TT");
    if (!id) throw new StudioError("invalid", "tiktok ads: link your TikTok account to this ad account first (TikTok Ads Manager → Assets → Identities)");
    s.identity_id = String(id.identity_id);
    s.identity_type = String(id.identity_type);
    if (id.identity_authorized_bc_id) s.identity_bc = String(id.identity_authorized_bc_id);
  }
  if (!s.video_id) {
    const d = await call(f, "/file/video/ad/upload/", t, { json: { advertiser_id: adv, upload_type: "UPLOAD_BY_URL", video_url: m.url, file_name: `${c.id.slice(0, 8)}-${m.file_name}`.slice(0, 100) } });
    const first = (Array.isArray(d) ? d[0] : Array.isArray(d.list) ? d.list[0] : d) as Record<string, unknown> | undefined;
    s.video_id = String(first?.video_id ?? "");
    if (!s.video_id) throw new StudioError("unavailable", "tiktok ads did not return the video");
  }
  if (!s.cover_id) {
    const d = await call(f, "/file/video/ad/info/", t, { query: { advertiser_id: adv, video_ids: [s.video_id] } });
    const v = ((d.list as Record<string, unknown>[] | undefined) ?? [])[0];
    const poster = String(v?.poster_url ?? v?.video_cover_url ?? "");
    if (!poster) return { done: false, wait: 15, state: s };
    const img = await call(f, "/file/image/ad/upload/", t, { json: { advertiser_id: adv, upload_type: "UPLOAD_BY_URL", image_url: poster } });
    s.cover_id = String(img.image_id ?? "");
    if (!s.cover_id) throw new StudioError("unavailable", "tiktok ads did not accept the cover picture");
  }
  if (!s.campaign_id) {
    const d = await call(f, "/campaign/create/", t, {
      json: { advertiser_id: adv, campaign_name: c.name.slice(0, 512), objective_type: c.goal === "awareness" ? "REACH" : "TRAFFIC", budget_mode: "BUDGET_MODE_INFINITE", operation_status: "DISABLE" },
    });
    s.campaign_id = String(d.campaign_id ?? "");
  }
  if (!s.adgroup_id) {
    const d = await call(f, "/adgroup/create/", t, {
      json: {
        advertiser_id: adv,
        campaign_id: s.campaign_id,
        adgroup_name: `${c.name} · ad group`.slice(0, 512),
        ...(c.goal === "traffic" ? { promotion_type: "WEBSITE" } : {}),
        placement_type: "PLACEMENT_TYPE_NORMAL",
        placements: ["PLACEMENT_TIKTOK"],
        location_ids: [AREAS[c.area.id].tiktok],
        budget_mode: "BUDGET_MODE_DAY",
        budget: c.dailyBudget,
        schedule_type: c.endAt ? "SCHEDULE_START_END" : "SCHEDULE_FROM_NOW",
        schedule_start_time: tiktokTime(c.startAt),
        ...(c.endAt ? { schedule_end_time: tiktokTime(c.endAt) } : {}),
        optimization_goal: c.goal === "awareness" ? "REACH" : "CLICK",
        billing_event: c.goal === "awareness" ? "CPM" : "CPC",
        bid_type: "BID_TYPE_NO_BID",
        pacing: "PACING_MODE_SMOOTH",
        operation_status: "DISABLE",
      },
    });
    s.adgroup_id = String(d.adgroup_id ?? "");
  }
  if (!s.ad_id) {
    const d = await call(f, "/ad/create/", t, {
      json: {
        advertiser_id: adv,
        adgroup_id: s.adgroup_id,
        creatives: [
          {
            ad_name: `${c.name} · ad`.slice(0, 512),
            identity_type: s.identity_type,
            identity_id: s.identity_id,
            ...(s.identity_bc ? { identity_authorized_bc_id: s.identity_bc } : {}),
            ad_format: "SINGLE_VIDEO",
            video_id: s.video_id,
            image_ids: [s.cover_id],
            ad_text: (c.primaryText || c.headline).slice(0, 100),
            call_to_action: "LEARN_MORE",
            ...(c.linkUrl ? { landing_page_url: c.linkUrl } : {}),
          },
        ],
      },
    });
    const ids = (d.ad_ids as unknown[] | undefined) ?? [];
    s.ad_id = String(ids[0] ?? "");
  }
  return { done: true, externalId: String(s.campaign_id), url: `https://ads.tiktok.com/i18n/perf/campaign?aadvid=${adv}`, state: s };
}

export async function switchTikTokCampaign(sw: CampaignSwitch): Promise<void> {
  const f = sw.fetch ?? fetch;
  const adv = sw.account.external_id;
  const status = sw.on ? "ENABLE" : "DISABLE";
  if (typeof sw.state.campaign_id !== "string" || typeof sw.state.adgroup_id !== "string") throw new StudioError("invalid", "tiktok ads: the campaign is not fully built");
  await call(f, "/campaign/status/update/", sw.account.token, { json: { advertiser_id: adv, campaign_ids: [sw.state.campaign_id], operation_status: status } });
  if (sw.on) await call(f, "/adgroup/status/update/", sw.account.token, { json: { advertiser_id: adv, adgroup_ids: [sw.state.adgroup_id], operation_status: status } });
}
