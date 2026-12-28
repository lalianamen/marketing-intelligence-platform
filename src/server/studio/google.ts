import { AREAS } from "../../lib/studio/platforms";
import { googleChannels, googleSchedule, LANGUAGES, type Targeting } from "../../lib/studio/targeting";
import { tagList } from "../../lib/studio/postOptions";
import { addToPlaylist } from "./youtubeManage";
import { parseAdsAccountId } from "../connectors/google";
import { errorMessage, errorFromStatus, requestJson, StudioError, type FetchLike } from "./http";
import type { NumbersById } from "./fileResults";
import type { CampaignJob, CampaignSwitch, DiscoveredStudioAccount, PublishJob, StepResult } from "./types";

// Google for Ad Studio: YouTube (posting videos) and Google Ads (Demand Gen campaigns, which run
// on YouTube, Gmail and Discover). One "Connect Google" sign-in; the stored token is the refresh token.
// YouTube: resumable upload (videos.insert), in parts that survive a restart between runs.
// Google Ads: one atomic mutate (budget, campaign PAUSED, ad group, place, assets, ad). Video
// campaigns of the "Video" type cannot be created through the API (Google's rule); Demand Gen can.

// upload: publish videos; force-ssl: manage the channel (look, videos, playlists, comments);
// yt-analytics.readonly: channel statistics.
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];
export const ADS_SCOPE = "https://www.googleapis.com/auth/adwords";

export function googleStudioError(status: number, body: string): StudioError {
  const msg = `google: ${errorMessage(body) || `error ${status}`}`;
  if (/quotaExceeded|uploadLimitExceeded|RESOURCE_EXHAUSTED|rateLimitExceeded/.test(body)) return new StudioError("rate", msg);
  if (/youtubeSignupRequired/.test(body)) return new StudioError("invalid", "google: this Google account has no YouTube channel yet; create one on youtube.com");
  if (/CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION|DEVELOPER_TOKEN_NOT_APPROVED|NOT_ADS_USER/.test(body)) return new StudioError("permission", msg);
  return errorFromStatus(status, msg);
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

export async function discoverYouTubeChannels(f: FetchLike, accessToken: string, refreshToken: string): Promise<DiscoveredStudioAccount[]> {
  const j = await requestJson(f, "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&maxResults=50", { headers: bearer(accessToken) }, googleStudioError);
  return ((j.items as Record<string, unknown>[] | undefined) ?? [])
    .map((c) => ({ id: String(c.id ?? ""), title: String((c.snippet as Record<string, unknown> | undefined)?.title ?? "") }))
    .filter((c) => /^[A-Za-z0-9_-]{10,40}$/.test(c.id))
    .map((c) => ({ platform: "youtube" as const, external_id: c.id, name: c.title.slice(0, 150) || "YouTube channel", details: {}, token: refreshToken }));
}

const PART = 32 * 1024 * 1024; // multiple of 256 KiB, as YouTube requires
const PER_RUN = 192 * 1024 * 1024; // keep each run well inside the function time limit

/** YouTube: one video, public, in parts. Returns "wait 0" between batches of parts. */
export async function publishYouTube(job: PublishJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const t = job.account.token;
  const v = job.media[0];
  if (!v || v.kind !== "video" || job.media.length > 1) throw new StudioError("invalid", "youtube: choose one video");
  const o = job.options ?? {};
  const title = (job.title || job.caption.split("\n")[0] || v.file_name).slice(0, 100);
  if (!title.trim()) throw new StudioError("invalid", "youtube: add a title");
  const s = { ...job.state };

  if (!s.upload_url) {
    let res: Response;
    try {
      res = await f("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
        method: "POST",
        headers: { ...bearer(t), "content-type": "application/json; charset=UTF-8", "x-upload-content-length": String(v.size_bytes), "x-upload-content-type": v.mime || "video/mp4" },
        body: JSON.stringify({
          snippet: {
            title: title.replace(/[<>]/g, ""),
            description: job.caption.slice(0, 5000).replace(/[<>]/g, ""),
            categoryId: o.category ?? "22",
            ...(tagList(o.tags).length ? { tags: tagList(o.tags) } : {}),
          },
          status: { privacyStatus: o.privacy ?? "public", selfDeclaredMadeForKids: o.madeForKids ?? false },
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new StudioError("unavailable", `youtube unreachable (${(err as Error).name})`);
    }
    if (!res.ok) throw googleStudioError(res.status, await res.text());
    const loc = res.headers.get("location");
    if (!loc?.startsWith("https://")) throw new StudioError("unavailable", "youtube did not return an upload address");
    s.upload_url = loc;
    s.offset = 0;
  }

  let offset = Number(s.offset ?? 0);
  const stopAt = Math.min(v.size_bytes, offset + PER_RUN);
  while (offset < stopAt) {
    const end = Math.min(v.size_bytes, offset + PART) - 1;
    const bytes = await job.readFile(v, { start: offset, end });
    let res: Response;
    try {
      res = await f(String(s.upload_url), {
        method: "PUT",
        headers: { ...bearer(t), "content-length": String(end - offset + 1), "content-range": `bytes ${offset}-${end}/${v.size_bytes}` },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(240_000),
      });
    } catch (err) {
      s.offset = offset;
      throw new StudioError("unavailable", `youtube upload interrupted (${(err as Error).name})`);
    }
    if (res.status === 308) {
      const range = res.headers.get("range"); // "bytes=0-12345"
      offset = range ? Number(range.split("-")[1]) + 1 : end + 1;
      s.offset = offset;
      continue;
    }
    if (res.ok) {
      const video = (await res.json()) as { id?: string };
      const id = String(video.id ?? "");
      if (id && o.playlist) {
        try {
          await addToPlaylist(f, t, o.playlist, id);
        } catch {
          // The video is up; a playlist that was removed must not fail the post.
        }
      }
      return { done: true, externalId: id, url: id ? `https://www.youtube.com/watch?v=${id}` : null, state: { ...s, offset: v.size_bytes } };
    }
    throw googleStudioError(res.status, await res.text());
  }
  return { done: false, wait: 0, state: s };
}

// ---------------------------------------------------------------------------
// Google Ads (Demand Gen)
// ---------------------------------------------------------------------------

export interface GoogleAdsCfg {
  apiVersion: string;
  developerToken?: string;
  loginCustomerId?: string;
}

function adsHeaders(cfg: GoogleAdsCfg, token: string, customer: string, login?: string | null): Record<string, string> {
  if (!/^v\d{1,3}$/.test(cfg.apiVersion)) throw new StudioError("not_configured", "google ads: invalid API version");
  return { ...bearer(token), ...(cfg.developerToken ? { "developer-token": cfg.developerToken } : {}), "login-customer-id": login || cfg.loginCustomerId || customer };
}

/** The account id saved for a Google Ads account: "client" or "client~manager" (reached through a manager). */
export function adsIds(externalId: string): { cid: string; login: string | null } {
  const p = parseAdsAccountId(externalId);
  if (!p) throw new StudioError("invalid", "google ads: account id must be 10 digits");
  return { cid: p.customerId, login: p.loginCustomerId };
}

const ratio = (w: number | null, h: number | null) => (w && h ? w / h : 0);

/** Which Demand Gen picture slot a picture fits, by its shape. */
export function imageSlot(width: number | null, height: number | null): "marketingImages" | "squareMarketingImages" | "portraitMarketingImages" | null {
  const r = ratio(width, height);
  if (!r) return null;
  if (Math.abs(r - 1.91) < 0.05) return "marketingImages";
  if (Math.abs(r - 1) < 0.02) return "squareMarketingImages";
  if (Math.abs(r - 0.8) < 0.02) return "portraitMarketingImages";
  return null;
}

/** All operations for one paused Demand Gen campaign, in the order Google needs them. */
export interface GoogleTargetIds {
  /** geoTargetConstants/… resource names. */
  places: string[];
  /** languageConstants/… resource names. */
  languages: string[];
}

export function demandGenOperations(job: CampaignJob, files: { logo: string; image?: string }, ids?: GoogleTargetIds): unknown[] {
  const cid = job.account.external_id.split("~")[0]!; // "client~manager": resource names use the client
  const c = job.campaign;
  const m = job.media[0]!;
  const rn = (type: string, n: number) => `customers/${cid}/${type}/-${n}`;
  const text = (s: string, max: number) => ({ text: s.trim().slice(0, max) });
  const headline = c.headline || c.name;
  const channels = googleChannels(c.targeting.placements);
  const places = ids?.places.length ? ids.places : c.targeting.area !== "custom" ? [`geoTargetConstants/${AREAS[c.targeting.area].google}`] : [];
  const ops: unknown[] = [
    { campaignBudgetOperation: { create: { resourceName: rn("campaignBudgets", 1), name: `${c.name} · budget · ${c.id.slice(0, 8)}`, amountMicros: String(Math.round(c.dailyBudget * 1_000_000)), deliveryMethod: "STANDARD", explicitlyShared: false } } },
    {
      campaignOperation: {
        create: {
          resourceName: rn("campaigns", 2),
          name: `${c.name} · ${c.id.slice(0, 8)}`,
          status: "PAUSED",
          advertisingChannelType: "DEMAND_GEN",
          campaignBudget: rn("campaignBudgets", 1),
          targetSpend: {},
          containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
        },
      },
    },
    ...(c.targeting.schedule ? googleSchedule(c.targeting.schedule) : []).map((adSchedule) => ({ campaignCriterionOperation: { create: { campaign: rn("campaigns", 2), adSchedule } } })),
    {
      adGroupOperation: {
        create: {
          resourceName: rn("adGroups", 3),
          name: `${c.name} · ad group`,
          campaign: rn("campaigns", 2),
          status: "ENABLED",
          ...(channels ? { demandGenAdGroupSettings: { channelControls: { selectedChannels: channels } } } : {}),
        },
      },
    },
    ...places.map((g) => ({ adGroupCriterionOperation: { create: { adGroup: rn("adGroups", 3), location: { geoTargetConstant: g } } } })),
    ...(ids?.languages ?? []).map((l) => ({ adGroupCriterionOperation: { create: { adGroup: rn("adGroups", 3), language: { languageConstant: l } } } })),
    { assetOperation: { create: { resourceName: rn("assets", 4), name: `Logo · ${c.id.slice(0, 8)}`, imageAsset: { data: files.logo } } } },
  ];
  const common = {
    headlines: [text(headline, 40)],
    descriptions: [text(c.primaryText || headline, 90)],
    logoImages: [{ asset: rn("assets", 4) }],
    businessName: text(c.businessName, 25),
  };
  if (m.kind === "video") {
    const yt = job.youtubeIds[m.id];
    ops.push({ assetOperation: { create: { resourceName: rn("assets", 5), name: `Video · ${c.id.slice(0, 8)}`, youtubeVideoAsset: { youtubeVideoId: yt } } } });
    ops.push({
      adGroupAdOperation: {
        create: {
          adGroup: rn("adGroups", 3),
          status: "ENABLED",
          ad: { name: `${c.name} · ad`, finalUrls: [c.linkUrl], demandGenVideoResponsiveAd: { ...common, longHeadlines: [text(c.primaryText || headline, 90)], videos: [{ asset: rn("assets", 5) }] } },
        },
      },
    });
  } else {
    const slot = imageSlot(m.width, m.height)!;
    ops.push({ assetOperation: { create: { resourceName: rn("assets", 5), name: `Picture · ${c.id.slice(0, 8)}`, imageAsset: { data: files.image } } } });
    ops.push({
      adGroupAdOperation: {
        create: { adGroup: rn("adGroups", 3), status: "ENABLED", ad: { name: `${c.name} · ad`, finalUrls: [c.linkUrl], demandGenMultiAssetAd: { ...common, [slot]: [{ asset: rn("assets", 5) }] } } },
      },
    });
  }
  return ops;
}

export async function buildGoogleCampaign(cfg: GoogleAdsCfg, job: CampaignJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const c = job.campaign;
  const { cid, login } = adsIds(job.account.external_id);
  const m = job.media[0];
  if (!m) throw new StudioError("invalid", "no file chosen");
  if (c.goal !== "traffic" && c.goal !== "awareness") throw new StudioError("invalid", "google ads: this goal is not available here; choose website visits or reach");
  if (c.budgetType === "total") throw new StudioError("invalid", "google ads: choose a daily budget");
  if (!c.linkUrl) throw new StudioError("invalid", "add the website address the ad opens");
  if (!job.logo) throw new StudioError("invalid", "google ads: choose a square logo picture (at least 128×128)");
  if (Math.abs(ratio(job.logo.width, job.logo.height) - 1) > 0.02) throw new StudioError("invalid", "google ads: the logo must be square");
  if (m.kind === "video" && !job.youtubeIds[m.id]) throw new StudioError("invalid", "google ads: publish this video to your YouTube channel from Ad Studio first, then create the ad");
  if (m.kind === "image" && !imageSlot(m.width, m.height)) throw new StudioError("invalid", "google ads: the picture must be landscape 1.91:1 (e.g. 1200×628), square (1:1) or portrait 4:5");
  if (job.state.campaign) return { done: true, externalId: String(job.state.campaign), url: null, state: job.state };

  const ids = await googleTargetIds(f, cfg, job.account.token, cid, c.targeting, login);
  const files = {
    logo: (await job.readFile(job.logo)).toString("base64"),
    ...(m.kind === "image" ? { image: (await job.readFile(m)).toString("base64") } : {}),
  };
  const r = await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:mutate`,
    { method: "POST", headers: adsHeaders(cfg, job.account.token, cid, login), json: { mutateOperations: demandGenOperations(job, files, ids) } },
    googleStudioError,
  );
  const results = (r.mutateOperationResponses as Record<string, { resourceName?: string }>[] | undefined) ?? [];
  const campaign = results.map((x) => x.campaignResult?.resourceName).find(Boolean);
  if (!campaign) throw new StudioError("unavailable", "google ads did not return the campaign");
  const id = campaign.split("/").pop();
  return { done: true, externalId: campaign, url: `https://ads.google.com/aw/campaigns?campaignId=${id}&ocid=${cid}`, state: { campaign } };
}

/** Looks up typed places (Google's own place suggestions) and language constants. */
export async function googleTargetIds(f: FetchLike, cfg: GoogleAdsCfg, token: string, cid: string, t: Targeting, login?: string | null): Promise<GoogleTargetIds> {
  const places: string[] = [];
  if (t.area === "custom") {
    for (const p of t.places) {
      const r = await requestJson(
        f,
        `https://googleads.googleapis.com/${cfg.apiVersion}/geoTargetConstants:suggest`,
        { method: "POST", headers: adsHeaders(cfg, token, cid, login), json: { locale: "en", ...(/^\d{5}$/.test(p.q) ? { countryCode: "US" } : {}), locationNames: { names: [p.q] } } },
        googleStudioError,
      );
      const list = ((r.geoTargetConstantSuggestions as { geoTargetConstant?: { resourceName?: string; status?: string } }[] | undefined) ?? [])
        .map((x) => x.geoTargetConstant)
        .filter((g) => g?.resourceName && (g.status ?? "ENABLED") === "ENABLED");
      const hit = list[0]?.resourceName;
      if (!hit) throw new StudioError("invalid", `google ads did not find the place "${p.q}"`);
      places.push(hit);
    }
  }
  const languages: string[] = [];
  const codes = t.languages.map((c) => LANGUAGES[c].google as string);
  if (codes.length) {
    const r = await requestJson(
      f,
      `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:search`,
      {
        method: "POST",
        headers: adsHeaders(cfg, token, cid, login),
        json: { query: `SELECT language_constant.resource_name, language_constant.code FROM language_constant WHERE language_constant.code IN (${codes.map((c) => `'${c.replace(/[^a-zA-Z_]/g, "")}'`).join(", ")})` },
      },
      googleStudioError,
    );
    for (const row of (r.results as { languageConstant?: { resourceName?: string } }[] | undefined) ?? []) if (row.languageConstant?.resourceName) languages.push(row.languageConstant.resourceName);
  }
  return { places: [...new Set(places)], languages };
}

export async function switchGoogleCampaign(cfg: GoogleAdsCfg, sw: CampaignSwitch): Promise<void> {
  const f = sw.fetch ?? fetch;
  const { cid, login } = adsIds(sw.account.external_id);
  if (typeof sw.state.campaign !== "string") throw new StudioError("invalid", "google ads: the campaign is not built");
  await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:mutate`,
    { method: "POST", headers: adsHeaders(cfg, sw.account.token, cid, login), json: { mutateOperations: [{ campaignOperation: { update: { resourceName: sw.state.campaign, status: sw.on ? "ENABLED" : "PAUSED" }, updateMask: "status" } }] } },
    googleStudioError,
  );
}

/** Shown, clicked and spent since each campaign started. refs: "customers/…/campaigns/…". */
export async function googleCampaignNumbers(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }, refs: string[]): Promise<NumbersById> {
  const { cid, login } = adsIds(account.external_id);
  const byId = new Map(refs.map((r) => [r.split("/").pop()!, r]).filter(([id]) => /^\d+$/.test(id!)) as [string, string][]);
  const out: NumbersById = {};
  if (byId.size === 0) return out;
  const r = await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:search`,
    { method: "POST", headers: adsHeaders(cfg, account.token, cid, login), json: { query: `SELECT campaign.id, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign WHERE campaign.id IN (${[...byId.keys()].join(", ")})` } },
    googleStudioError,
  );
  for (const ref of byId.values()) out[ref] = [{ channel: "google", views: 0, clicks: 0, spend: 0 }];
  for (const row of (r.results as { campaign?: { id?: string }; metrics?: Record<string, unknown> }[] | undefined) ?? []) {
    const ref = byId.get(String(row.campaign?.id));
    const n = (k: string) => Number(row.metrics?.[k]) || 0;
    if (ref) out[ref] = [{ channel: "google", views: n("impressions"), clicks: n("clicks"), spend: n("costMicros") / 1_000_000 }];
  }
  return out;
}

/** Views of published videos (YouTube does not tell how many people pressed the link). */
export async function youtubeViews(f: FetchLike, token: string, ids: string[]): Promise<NumbersById> {
  const out: NumbersById = {};
  for (let i = 0; i < ids.length; i += 50) {
    const r = await requestJson(f, `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(i, i + 50).map(encodeURIComponent).join(",")}`, { headers: bearer(token) }, googleStudioError);
    for (const v of (r.items as { id?: string; statistics?: { viewCount?: string } }[] | undefined) ?? []) {
      const views = v.statistics?.viewCount;
      out[String(v.id)] = [{ channel: "youtube", views: views === undefined ? null : Number(views) || 0, clicks: null, spend: null }];
    }
  }
  return out;
}
