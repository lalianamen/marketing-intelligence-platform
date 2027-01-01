import { AREAS } from "../../lib/studio/platforms";
import { googleAges, googleChannels, googleSchedule, LANGUAGES, type Targeting } from "../../lib/studio/targeting";
import { GOOGLE_BUTTON, META_BUTTONS, type AdOptions } from "../../lib/studio/adOptions";
import { tk } from "../../lib/i18n";
import { tagList } from "../../lib/studio/postOptions";
import { addToPlaylist } from "./youtubeManage";
import type { PaymentInfo } from "@/lib/studio/payment";
import { ADS_ERRORS, parseAdsAccountId } from "../connectors/google";
import { errorMessage, errorFromStatus, requestJson, StudioError, type FetchLike } from "./http";
import type { Days, NumbersById } from "./fileResults";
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

/**
 * Google Ads answers "Request contains an invalid argument" and keeps the real reason (which text or
 * setting, which rule) in the details: up to three reasons in Google's own words, or "".
 */
export function adsErrorReasons(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { details?: { errors?: { message?: string; trigger?: { stringValue?: string }; details?: { policyFindingDetails?: { policyTopicEntries?: { topic?: string }[] } } }[] }[] } };
    const all = (j.error?.details ?? []).flatMap((d) => d.errors ?? []).map((e) => {
      const topics = (e.details?.policyFindingDetails?.policyTopicEntries ?? []).map((p) => p.topic).filter(Boolean).join(", ");
      return `${e.message ?? ""}${e.trigger?.stringValue ? ` ("${e.trigger.stringValue.slice(0, 60)}")` : ""}${topics ? ` [${topics}]` : ""}`.trim();
    });
    return [...new Set(all.filter(Boolean))].slice(0, 3).join(" ");
  } catch {
    return "";
  }
}

export function googleStudioError(status: number, body: string): StudioError {
  const msg = `google: ${adsErrorReasons(body) || errorMessage(body) || `error ${status}`}`;
  if (/quotaExceeded|uploadLimitExceeded|RESOURCE_EXHAUSTED|rateLimitExceeded/.test(body)) return new StudioError("rate", msg);
  if (/youtubeSignupRequired/.test(body)) return new StudioError("invalid", "google: this Google account has no YouTube channel yet; create one on youtube.com");
  if (/CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION|DEVELOPER_TOKEN_NOT_APPROVED|NOT_ADS_USER/.test(body)) return new StudioError("permission", msg);
  if (/CUSTOMER_NOT_ENABLED/.test(body)) return new StudioError("permission", ADS_ERRORS.notEnabled);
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

export function adsHeaders(cfg: GoogleAdsCfg, token: string, customer: string, login?: string | null): Record<string, string> {
  if (!/^v\d{1,3}$/.test(cfg.apiVersion)) throw new StudioError("not_configured", "google ads: invalid API version");
  return { ...bearer(token), ...(cfg.developerToken ? { "developer-token": cfg.developerToken } : {}), "login-customer-id": login || cfg.loginCustomerId || customer };
}

/** The account id saved for a Google Ads account: "client" or "client~manager" (reached through a manager). */
export function adsIds(externalId: string): { cid: string; login: string | null } {
  const p = parseAdsAccountId(externalId);
  if (!p) throw new StudioError("invalid", "google ads: account id must be 10 digits");
  return { cid: p.customerId, login: p.loginCustomerId };
}

export interface GoogleCircle {
  lat: number;
  lng: number;
  miles: number;
}

const ratio = (w: number | null, h: number | null) => (w && h ? w / h : 0);

/** Which Demand Gen picture slot a picture fits, by its shape. */
export function imageSlot(width: number | null, height: number | null): "marketingImages" | "squareMarketingImages" | "portraitMarketingImages" | "tallPortraitMarketingImages" | null {
  const r = ratio(width, height);
  if (!r) return null;
  if (Math.abs(r - 1.91) < 0.05) return "marketingImages";
  if (Math.abs(r - 1) < 0.02) return "squareMarketingImages";
  if (Math.abs(r - 0.8) < 0.02) return "portraitMarketingImages";
  if (Math.abs(r - 9 / 16) < 0.005) return "tallPortraitMarketingImages";
  return null;
}

/** What Google calls the chosen place, language and dates (looked up before the campaign is built). */
export interface GoogleTargetIds {
  /** geoTargetConstants/… resource names. */
  places: string[];
  /** Circles on the map: "20 miles around Glendale". */
  circles?: GoogleCircle[];
  /** languageConstants/… resource names. */
  languages: string[];
}

/** Days in the ad account's own time zone, "YYYY-MM-DD". */
export interface GoogleDates {
  /** null = at once: Google refuses a start hour that has already passed. */
  start: string | null;
  end: string | null;
}

export const micros = (money: number) => String(Math.round(money * 1_000_000));

/** The bid strategy behind each goal. A price limit becomes the target Google keeps the average near. */
function bidding(goal: CampaignJob["campaign"]["goal"], price: number | null): Record<string, unknown> {
  if (goal === "conversions") return { maximizeConversions: price ? { targetCpaMicros: micros(price) } : {} };
  return price ? { targetCpc: { targetCpcMicros: micros(price) } } : { targetSpend: {} };
}

/** Screens the ad must not appear on (a bid of 0 switches a kind of device off). */
const DEVICES_OFF = { all: [], mobile: ["DESKTOP", "CONNECTED_TV"], desktop: ["MOBILE", "TABLET", "CONNECTED_TV"] } as const;

/** Age, gender and interests as one Google audience; null = everyone in the place. */
export function googleAudience(cid: string, t: Targeting, o?: Pick<AdOptions, "interests">): Record<string, unknown>[] | null {
  const dimensions: Record<string, unknown>[] = [];
  const age = googleAges(t.ageMin, t.ageMax);
  if (age) dimensions.push({ age: { ageRanges: [age], includeUndetermined: false } });
  if (t.gender !== "all") dimensions.push({ gender: { genders: [t.gender.toUpperCase()], includeUndetermined: false } });
  if (o?.interests.length) dimensions.push({ audienceSegments: { segments: o.interests.map((i) => ({ userInterest: { userInterestCategory: `customers/${cid}/userInterests/${i.id}` } })) } });
  return dimensions.length ? dimensions : null;
}

/** All operations for one paused Demand Gen campaign, in the order Google needs them. */
export function demandGenOperations(job: CampaignJob, files: { logo: string; image?: string }, ids?: GoogleTargetIds, dates?: GoogleDates): unknown[] {
  const cid = job.account.external_id.split("~")[0]!; // "client~manager": resource names use the client
  const c = job.campaign;
  const m = job.media[0]!;
  const rn = (type: string, n: number) => `customers/${cid}/${type}/-${n}`;
  const text = (s: string, max: number) => ({ text: s.trim().slice(0, max) });
  const short = c.id.slice(0, 8);
  const headline = c.headline || c.name;
  const channels = googleChannels(c.targeting.placements);
  const circles = ids?.circles ?? [];
  const places = ids?.places.length ? ids.places : circles.length === 0 && c.targeting.area !== "custom" ? [`geoTargetConstants/${AREAS[c.targeting.area].google}`] : [];
  const audience = googleAudience(cid, c.targeting, c.options);
  const button = c.options?.button ?? "LEARN_MORE";
  // Place, language, devices and hours stand on the campaign: Google takes a radius only there.
  const onCampaign = (criterion: Record<string, unknown>) => ({ campaignCriterionOperation: { create: { campaign: rn("campaigns", 2), ...criterion } } });
  const ops: unknown[] = [
    {
      campaignBudgetOperation: {
        create: {
          resourceName: rn("campaignBudgets", 1),
          name: `${c.name} · budget · ${short}`,
          ...(c.budgetType === "total" ? { period: "CUSTOM_PERIOD", totalAmountMicros: micros(c.dailyBudget) } : { amountMicros: micros(c.dailyBudget) }),
          deliveryMethod: "STANDARD",
          explicitlyShared: false,
        },
      },
    },
    {
      campaignOperation: {
        create: {
          resourceName: rn("campaigns", 2),
          name: `${c.name} · ${short}`,
          status: "PAUSED",
          advertisingChannelType: "DEMAND_GEN",
          campaignBudget: rn("campaignBudgets", 1),
          ...bidding(c.goal, c.options?.resultPrice ?? null),
          demandGenCampaignSettings: { upgradedTargeting: false },
          // Only people who are in the place, not those who merely read about it.
          geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" },
          ...(dates ? { ...(dates.start ? { startDateTime: `${dates.start} 00:00:00` } : {}), ...(dates.end ? { endDateTime: `${dates.end} 23:59:59` } : {}) } : {}),
          containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
        },
      },
    },
    ...places.map((g) => onCampaign({ location: { geoTargetConstant: g } })),
    ...circles.map((p) =>
      onCampaign({ proximity: { geoPoint: { latitudeInMicroDegrees: Math.round(p.lat * 1_000_000), longitudeInMicroDegrees: Math.round(p.lng * 1_000_000) }, radius: p.miles, radiusUnits: "MILES" } }),
    ),
    ...(ids?.languages ?? []).map((l) => onCampaign({ language: { languageConstant: l } })),
    ...DEVICES_OFF[c.targeting.devices].map((type) => onCampaign({ device: { type }, bidModifier: 0 })),
    ...(c.targeting.schedule ? googleSchedule(c.targeting.schedule) : []).map((adSchedule) => onCampaign({ adSchedule })),
    ...(audience ? [{ audienceOperation: { create: { resourceName: rn("audiences", 7), name: `${c.name.slice(0, 200)} · ${short}`, dimensions: audience } } }] : []),
    {
      adGroupOperation: {
        create: {
          resourceName: rn("adGroups", 3),
          name: `${c.name} · ad group`,
          campaign: rn("campaigns", 2),
          status: "ENABLED",
          ...(channels ? { demandGenAdGroupSettings: { channelControls: { selectedChannels: channels } } } : {}),
          ...(audience ? { audienceSetting: { useAudienceGrouped: true }, optimizedTargetingEnabled: c.options?.widen ?? false } : {}),
        },
      },
    },
    ...(audience ? [{ adGroupCriterionOperation: { create: { adGroup: rn("adGroups", 3), audience: { audience: rn("audiences", 7) } } } }] : []),
    { assetOperation: { create: { resourceName: rn("assets", 4), name: `Logo · ${short}`, imageAsset: { data: files.logo } } } },
  ];
  const common = {
    headlines: [text(headline, 40)],
    descriptions: [text(c.primaryText || headline, 90)],
    logoImages: [{ asset: rn("assets", 4) }],
  };
  if (m.kind === "video") {
    const yt = job.youtubeIds[m.id];
    ops.push({ assetOperation: { create: { resourceName: rn("assets", 5), name: `Video · ${short}`, youtubeVideoAsset: { youtubeVideoId: yt } } } });
    ops.push({ assetOperation: { create: { resourceName: rn("assets", 6), name: `Button · ${short}`, callToActionAsset: { callToAction: GOOGLE_BUTTON[button] ?? "LEARN_MORE" } } } });
    ops.push({
      adGroupAdOperation: {
        create: {
          adGroup: rn("adGroups", 3),
          status: "ENABLED",
          ad: {
            name: `${c.name} · ad`,
            finalUrls: [c.linkUrl],
            demandGenVideoResponsiveAd: {
              ...common,
              businessName: text(c.businessName, 25),
              longHeadlines: [text(c.primaryText || headline, 90)],
              videos: [{ asset: rn("assets", 5) }],
              callToActions: [{ asset: rn("assets", 6) }],
            },
          },
        },
      },
    });
  } else {
    const slot = imageSlot(m.width, m.height)!;
    ops.push({ assetOperation: { create: { resourceName: rn("assets", 5), name: `Picture · ${short}`, imageAsset: { data: files.image } } } });
    ops.push({
      adGroupAdOperation: {
        create: {
          adGroup: rn("adGroups", 3),
          status: "ENABLED",
          ad: {
            name: `${c.name} · ad`,
            finalUrls: [c.linkUrl],
            demandGenMultiAssetAd: { ...common, businessName: c.businessName.trim().slice(0, 25), callToActionText: META_BUTTONS[button] ?? "Learn more", [slot]: [{ asset: rn("assets", 5) }] },
          },
        },
      },
    });
  }
  return ops;
}

type Row = Record<string, Record<string, unknown> | undefined>;

export async function adsSearch(f: FetchLike, cfg: GoogleAdsCfg, token: string, cid: string, login: string | null | undefined, query: string): Promise<Row[]> {
  const r = await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:search`,
    { method: "POST", headers: adsHeaders(cfg, token, cid, login), json: { query } },
    googleStudioError,
  );
  return (r.results as Row[] | undefined) ?? [];
}

const dayIn = (d: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** The chosen days in the ad account's time zone; a start today or earlier means at once. */
export function googleDates(startAt: Date, endAt: Date | null, tz: string, now = new Date()): GoogleDates {
  const today = dayIn(now, tz);
  const start = dayIn(startAt, tz);
  return { start: start <= today ? null : start, end: endAt ? dayIn(endAt, tz) : null };
}

/** Says before building what Google would refuse: a budget under its minimum (Demand Gen only), or no counted actions. */
export async function checkAdsAccount(f: FetchLike, cfg: GoogleAdsCfg, job: CampaignJob, cid: string, login: string | null): Promise<GoogleDates> {
  const c = job.campaign;
  const ask = (q: string) => adsSearch(f, cfg, job.account.token, cid, login, q);
  const customer = (await ask("SELECT customer.currency_code, customer.time_zone FROM customer LIMIT 1"))[0]?.customer;
  const tz = String(customer?.timeZone ?? "America/Los_Angeles");
  const currency = String(customer?.currencyCode ?? "");
  const dates = googleDates(c.startAt, c.endAt, tz);
  if (!c.search && /^[A-Z]{3}$/.test(currency)) {
    const min = await ask(`SELECT currency_constant.code, currency_constant.demand_gen_info.minimum_budget_per_day_micros FROM currency_constant WHERE currency_constant.code = '${currency}'`)
      .then((r) => Number((r[0]?.currencyConstant?.demandGenInfo as { minimumBudgetPerDayMicros?: string } | undefined)?.minimumBudgetPerDayMicros ?? 0) / 1_000_000)
      .catch(() => 0); // not told: Google itself checks the budget when the campaign is built
    const days = dates.end ? Math.round((Date.parse(dates.end) - Date.parse(dates.start ?? dayIn(new Date(), tz))) / 86400_000) + 1 : 1;
    const perDay = c.budgetType === "total" ? c.dailyBudget / Math.max(1, days) : c.dailyBudget;
    if (min > 0 && perDay < min) throw new StudioError("invalid", `google ads: the budget is too small. Google asks for at least ${min} ${currency} a day`);
  }
  if (c.goal === "conversions") {
    const counted = await ask("SELECT conversion_action.id FROM conversion_action WHERE conversion_action.status = 'ENABLED' LIMIT 1");
    if (counted.length === 0) throw new StudioError("invalid", "google ads: this account does not count any actions on your website yet. Set up conversions in Google Ads (Goals → Conversions), or choose the goal \"Visits to my website\"");
  }
  return dates;
}

export async function buildGoogleCampaign(cfg: GoogleAdsCfg, job: CampaignJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const c = job.campaign;
  const { cid, login } = adsIds(job.account.external_id);
  const m = job.media[0];
  if (!m) throw new StudioError("invalid", "no file chosen");
  if (c.goal !== "traffic" && c.goal !== "conversions") throw new StudioError("invalid", "google ads: this goal is not available here; choose website visits or sign-ups and purchases");
  if (c.budgetType === "total" && !c.endAt) throw new StudioError("invalid", "google ads: a budget for the whole period needs an end date");
  if (!c.linkUrl) throw new StudioError("invalid", "add the website address the ad opens");
  if (!job.logo) throw new StudioError("invalid", "google ads: choose a square logo picture (at least 128×128)");
  if (Math.abs(ratio(job.logo.width, job.logo.height) - 1) > 0.02) throw new StudioError("invalid", "google ads: the logo must be square");
  if (m.kind === "video" && !job.youtubeIds[m.id]) throw new StudioError("invalid", "google ads: the video is not on your YouTube channel yet. Publish it on YouTube from the media library, then press Try again");
  if (m.kind === "image" && !imageSlot(m.width, m.height)) throw new StudioError("invalid", "google ads: the picture must be landscape 1.91:1 (e.g. 1200×628), square (1:1), portrait 4:5 or tall 9:16");
  if (job.state.campaign) return { done: true, externalId: String(job.state.campaign), url: null, state: job.state };

  const dates = await checkAdsAccount(f, cfg, job, cid, login);
  const ids = await googleTargetIds(f, cfg, job.account.token, cid, c.targeting, login);
  const files = {
    logo: (await job.readFile(job.logo)).toString("base64"),
    ...(m.kind === "image" ? { image: (await job.readFile(m)).toString("base64") } : {}),
  };
  const r = await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:mutate`,
    { method: "POST", headers: adsHeaders(cfg, job.account.token, cid, login), json: { mutateOperations: demandGenOperations(job, files, ids, dates) } },
    googleStudioError,
  );
  const results = (r.mutateOperationResponses as Record<string, { resourceName?: string }>[] | undefined) ?? [];
  const campaign = results.map((x) => x.campaignResult?.resourceName).find(Boolean);
  if (!campaign) throw new StudioError("unavailable", "google ads did not return the campaign");
  const id = campaign.split("/").pop();
  return { done: true, externalId: campaign, url: `https://ads.google.com/aw/campaigns?campaignId=${id}&ocid=${cid}`, state: { campaign } };
}

/** Interests of the Google Ads form: Google's own lists "ready to buy" (in-market) and "keen on" (affinity). */
export async function searchGoogleInterests(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }, q: string): Promise<{ id: string; name: string; path: string }[]> {
  const { cid, login } = adsIds(account.external_id);
  const word = q.replace(/[^\p{L}\p{N} &-]/gu, "").trim().slice(0, 60);
  if (word.length < 2) return [];
  const rows = await adsSearch(
    f, cfg, account.token, cid, login,
    `SELECT user_interest.user_interest_id, user_interest.name, user_interest.taxonomy_type FROM user_interest WHERE user_interest.name LIKE '%${word}%' AND user_interest.taxonomy_type IN ('IN_MARKET', 'AFFINITY') LIMIT 40`,
  );
  return rows
    .map((r) => r.userInterest)
    .filter((u): u is Record<string, unknown> => /^\d{1,30}$/.test(String(u?.userInterestId ?? "")))
    // People about to buy bring more orders than people who are just keen on the topic.
    .sort((a, b) => Number(b.taxonomyType === "IN_MARKET") - Number(a.taxonomyType === "IN_MARKET"))
    .map((u) => ({ id: String(u.userInterestId), name: String(u.name ?? ""), path: u.taxonomyType === "IN_MARKET" ? tk("looking to buy now") : tk("keen on the topic") }));
}

export interface GooglePlace {
  /** Google's own geoTargetConstants/… name. */
  id: string;
  /** How Google names it: "Nevada, United States". */
  name: string;
}

/** Typed places ("Nevada", "90028", "Fresno, CA") as Google knows them. A place Google does not know is not in the answer. */
export async function googlePlaces(f: FetchLike, cfg: GoogleAdsCfg, token: string, cid: string, typed: string[], login?: string | null): Promise<Map<string, GooglePlace>> {
  const out = new Map<string, GooglePlace>();
  const isZip = (q: string) => /^\d{5}$/.test(q);
  const all = [...new Set(typed)];
  for (const [list, country] of [[all.filter(isZip), "US"], [all.filter((q) => !isZip(q)), null]] as const) {
    // Google takes at most 25 names in one request.
    for (let i = 0; i < list.length; i += 25) {
      const names = list.slice(i, i + 25);
      const r = await requestJson(
        f,
        `https://googleads.googleapis.com/${cfg.apiVersion}/geoTargetConstants:suggest`,
        { method: "POST", headers: adsHeaders(cfg, token, cid, login), json: { locale: "en", ...(country ? { countryCode: country } : {}), locationNames: { names } } },
        googleStudioError,
      );
      const hits = (r.geoTargetConstantSuggestions as { searchTerm?: string; geoTargetConstant?: { resourceName?: string; status?: string; canonicalName?: string } }[] | undefined) ?? [];
      for (const q of names) {
        const hit = hits.find(
          (h) => (names.length === 1 || h.searchTerm?.trim().toLowerCase() === q.toLowerCase()) && h.geoTargetConstant?.resourceName && (h.geoTargetConstant.status ?? "ENABLED") === "ENABLED",
        )?.geoTargetConstant;
        if (hit) out.set(q, { id: hit.resourceName!, name: (hit.canonicalName ?? q).split(",").join(", ") });
      }
    }
  }
  return out;
}

/** The same, for building an ad: every place must be known. */
export async function googlePlaceIds(f: FetchLike, cfg: GoogleAdsCfg, token: string, cid: string, typed: string[], login?: string | null): Promise<string[]> {
  if (typed.length === 0) return [];
  const known = await googlePlaces(f, cfg, token, cid, typed, login);
  const missing = typed.find((q) => !known.has(q));
  if (missing) throw new StudioError("invalid", `google ads did not find the place "${missing}"`);
  return [...new Set(typed.map((q) => known.get(q)!.id))];
}

/** Looks up typed places (Google's own place suggestions) and language constants. */
export async function googleTargetIds(f: FetchLike, cfg: GoogleAdsCfg, token: string, cid: string, t: Targeting, login?: string | null): Promise<GoogleTargetIds> {
  const names: string[] = [];
  const circles: GoogleCircle[] = [];
  if (t.area === "la_radius") circles.push({ lat: AREAS.la_radius.meta.lat, lng: AREAS.la_radius.meta.lng, miles: t.radiusMiles });
  if (t.area === "custom") {
    for (const p of t.places) {
      // Loaded only here: the list of cities is large.
      const city = (await import("../geo/places")).usCityPoint(p.q);
      if (city) {
        circles.push({ ...city, miles: t.radiusMiles });
        continue;
      }
      names.push(p.q);
    }
  }
  const places = await googlePlaceIds(f, cfg, token, cid, names, login);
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
  return { places, circles, languages };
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

export const adsDays = (d?: Days) => (d && /^\d{4}-\d\d-\d\d$/.test(d.from) && /^\d{4}-\d\d-\d\d$/.test(d.to) ? ` AND segments.date BETWEEN '${d.from}' AND '${d.to}'` : "");

/** Shown, clicked and spent, in these days or since each campaign started. refs: "customers/…/campaigns/…". */
export async function googleCampaignNumbers(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }, refs: string[], days?: Days): Promise<NumbersById> {
  const { cid, login } = adsIds(account.external_id);
  const byId = new Map(refs.map((r) => [r.split("/").pop()!, r]).filter(([id]) => /^\d+$/.test(id!)) as [string, string][]);
  const out: NumbersById = {};
  if (byId.size === 0) return out;
  const r = await requestJson(
    f,
    `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${cid}/googleAds:search`,
    { method: "POST", headers: adsHeaders(cfg, account.token, cid, login), json: { query: `SELECT campaign.id, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign WHERE campaign.id IN (${[...byId.keys()].join(", ")})${adsDays(days)}` } },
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

/**
 * Can this ad account pay? Google never says whether a card is there or works. It tells that the account
 * is stopped, and whether any payment setup is linked to it; everything else stays "unknown".
 */
export async function googlePayment(f: FetchLike, cfg: GoogleAdsCfg, account: { external_id: string; token: string }): Promise<PaymentInfo> {
  const { cid, login } = adsIds(account.external_id);
  const ask = (q: string) => adsSearch(f, cfg, account.token, cid, login, q);
  try {
    const status = String((await ask("SELECT customer.status FROM customer LIMIT 1"))[0]?.customer?.status ?? "");
    if (["SUSPENDED", "CANCELED", "CLOSED"].includes(status)) return { state: "stopped" };
  } catch (err) {
    if (err instanceof StudioError && err.message === ADS_ERRORS.notEnabled) return { state: "stopped" };
    throw err;
  }
  const setups = await ask("SELECT billing_setup.status FROM billing_setup");
  return { state: setups.some((r) => ["APPROVED", "APPROVED_HELD"].includes(String(r.billingSetup?.status))) ? "unknown" : "not_set" };
}
