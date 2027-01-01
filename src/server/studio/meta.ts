import { createHmac } from "node:crypto";
import { ownViewPrice, type ViewPrice } from "@/lib/studio/reachForecast";
import { META_REPORT_SCOPES } from "../connectors/meta";
import { AREAS, goalOpensSite } from "../../lib/studio/platforms";
import { DEFAULT_AD_OPTIONS, LEAD_BUTTONS, LEAD_EVENTS, type AdOptions } from "../../lib/studio/adOptions";
import type { CampaignGoal } from "../../lib/studio/platforms";
import { AGE_MAX, LANGUAGES, metaPlacementFields, metaSchedule, type Targeting } from "../../lib/studio/targeting";
import { errorMessage, requestJson, StudioError, type FetchLike } from "./http";
import { createLeadForm, leadFormBody, leadTermsAccepted, META_LEADS_SCOPES, pageToken } from "./metaLeads";
import { placementTag } from "@/lib/studio/fileResults";
import type { PaymentInfo } from "@/lib/studio/payment";
import type { Days, NumbersById, PlatformNumbers } from "./fileResults";
import type { CampaignJob, CampaignSwitch, DiscoveredStudioAccount, PublishJob, StepResult, StudioMedia } from "./types";

// Meta: the one "Connect with Facebook" (reports and posting together), then posting to Facebook Pages
// and Instagram, and ad accounts (campaigns). Sign-in: Facebook Login with the permissions below
// (each one is shown to the person); it starts and returns in /api/oauth/meta.
// Posting: Pages API (/photos, /videos, /feed) and Instagram Content Publishing (container →
// wait until FINISHED → media_publish). Files are fetched by Meta from short-lived links.
// Campaigns: campaign (PAUSED) → ad set (budget, place, dates, PAUSED) → creative → ad (PAUSED).
// The person switches the campaign on in Ad Studio. Every call carries appsecret_proof.

/** Posting to Pages and Instagram, plus the reports: one sign-in covers both. */
export const STUDIO_META_SCOPES = [...META_REPORT_SCOPES, "pages_manage_posts", "instagram_content_publish"];

/** Asked separately ("allow ads too"): Facebook refuses the whole sign-in if the app lacks one asked permission. */
export const STUDIO_META_ADS_SCOPE = "ads_management";

export interface MetaApp {
  appId: string;
  appSecret: string;
  apiVersion: string;
  redirectUri: string;
}

const host = (app: MetaApp) => {
  if (!/^v\d{1,3}\.\d$/.test(app.apiVersion)) throw new StudioError("not_configured", "meta: invalid API version");
  return `https://graph.facebook.com/${app.apiVersion}`;
};

export function metaStudioDialogUrl(app: MetaApp, state: string, ads = false, leads = false): string {
  const u = new URL(`https://www.facebook.com/${app.apiVersion}/dialog/oauth`);
  // rerequest: a permission the person unticked last time is offered again.
  u.search = new URLSearchParams({
    client_id: app.appId,
    redirect_uri: app.redirectUri,
    state,
    response_type: "code",
    auth_type: "rerequest",
    scope: [...STUDIO_META_SCOPES, ...(ads || leads ? [STUDIO_META_ADS_SCOPE] : []), ...(leads ? META_LEADS_SCOPES : [])].join(","),
  }).toString();
  return u.toString();
}

export function metaStudioError(status: number, body: string): StudioError {
  let e: { code?: number; error_subcode?: number } = {};
  try {
    e = (JSON.parse(body) as { error?: typeof e }).error ?? {};
  } catch {
    /* not JSON */
  }
  const msg = `meta: ${errorMessage(body) || `error ${status}`}`;
  const code = e.code ?? 0;
  if (code === 190 || code === 102) return new StudioError("auth", "meta: the Facebook sign-in expired or was removed; connect again");
  if ([4, 17, 32, 613, 80001, 80002, 80004].includes(code) || (code >= 80000 && code <= 80014)) return new StudioError("rate", msg);
  if (code === 9007 || e.error_subcode === 2207027) return new StudioError("unavailable", "meta: the file is still being processed");
  if (code === 10 || (code >= 200 && code <= 299)) return new StudioError("permission", msg);
  if (status >= 500 || code === 1 || code === 2) return new StudioError("unavailable", msg);
  return new StudioError("invalid", msg);
}

const proof = (app: MetaApp, token: string) => createHmac("sha256", app.appSecret).update(token).digest("hex");

function url(app: MetaApp, path: string, token: string, params: Record<string, string> = {}): string {
  const u = new URL(`${host(app)}${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("access_token", token);
  u.searchParams.set("appsecret_proof", proof(app, token));
  return u.toString();
}

const get = (f: FetchLike, app: MetaApp, path: string, token: string, params: Record<string, string> = {}) =>
  requestJson(f, url(app, path, token, params), {}, metaStudioError);

const post = (f: FetchLike, app: MetaApp, path: string, token: string, json: Record<string, unknown>) =>
  requestJson(f, url(app, path, token), { method: "POST", json }, metaStudioError);

/** The same two calls for metaLeads.ts. */
export const metaGraph = { get, post };

const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** Authorization code → long-lived user token, and when it stops (null: Meta gave no end date). */
export async function exchangeMetaStudioCode(f: FetchLike, app: MetaApp, code: string): Promise<{ token: string; expiresAt: string | null }> {
  const a = await requestJson(f, `${host(app)}/oauth/access_token?${new URLSearchParams({ client_id: app.appId, client_secret: app.appSecret, redirect_uri: app.redirectUri, code })}`, {}, metaStudioError);
  const short = str(a.access_token);
  if (!short) throw new StudioError("invalid", "meta: no access token in the answer");
  const b = await requestJson(
    f,
    `${host(app)}/oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: app.appId, client_secret: app.appSecret, fb_exchange_token: short })}`,
    {},
    metaStudioError,
  );
  const got = str(b.access_token) ? b : a;
  const ttl = Number(got.expires_in);
  return { token: str(got.access_token), expiresAt: ttl > 0 ? new Date(Date.now() + ttl * 1000).toISOString() : null };
}

/** Permissions the person really allowed (Facebook lets them untick some). */
export async function grantedMetaPermissions(f: FetchLike, app: MetaApp, userToken: string): Promise<Set<string>> {
  const json = await get(f, app, "/me/permissions", userToken);
  const list = (json.data as { permission?: string; status?: string }[] | undefined) ?? [];
  return new Set(list.filter((p) => p.status === "granted" && p.permission).map((p) => p.permission!));
}

export interface MetaSplit {
  /** Kept in the Media library: can really be posted to / advertised with. */
  publish: DiscoveredStudioAccount[];
  /** Feeds Analytics: can be read. */
  data: DiscoveredStudioAccount[];
  /** Pages or Instagram were shared, but posting to them was not allowed. */
  refused: "facebook_page" | "instagram" | null;
}

/** Sorts what the sign-in found by what the person allowed doing with it. */
export function splitByPermission(found: DiscoveredStudioAccount[], granted: Set<string>): MetaSplit {
  const all = (...names: string[]) => names.every((n) => granted.has(n));
  const canPublish: Partial<Record<DiscoveredStudioAccount["platform"], boolean>> = {
    facebook_page: all("pages_manage_posts"),
    instagram: all("instagram_basic", "instagram_content_publish"),
    meta_ads: all(STUDIO_META_ADS_SCOPE),
  };
  const canRead: Partial<Record<DiscoveredStudioAccount["platform"], boolean>> = {
    facebook_page: all("read_insights", "pages_read_engagement"),
    instagram: all("instagram_basic", "instagram_manage_insights", "pages_read_engagement"),
    meta_ads: all("ads_read"),
  };
  const refused = (["facebook_page", "instagram"] as const).find((p) => !canPublish[p] && found.some((a) => a.platform === p)) ?? null;
  return { publish: found.filter((a) => canPublish[a.platform]), data: found.filter((a) => canRead[a.platform]), refused };
}

async function metaPages(f: FetchLike, app: MetaApp, userToken: string): Promise<DiscoveredStudioAccount[]> {
  const out: DiscoveredStudioAccount[] = [];
  let next: string | null = url(app, "/me/accounts", userToken, { fields: "id,name,access_token,instagram_business_account{id,username,name}", limit: "100" });
  for (let i = 0; next && i < 20; i++) {
    const json = await requestJson(f, next, {}, metaStudioError);
    for (const p of (json.data as Record<string, unknown>[] | undefined) ?? []) {
      const id = str(p.id);
      const token = str(p.access_token);
      if (!/^\d{1,30}$/.test(id) || !token) continue;
      const name = str(p.name).slice(0, 150) || `Page ${id}`;
      out.push({ platform: "facebook_page", external_id: id, name, details: {}, token });
      const ig = p.instagram_business_account as Record<string, unknown> | undefined;
      const igId = str(ig?.id);
      if (/^\d{1,30}$/.test(igId)) {
        const handle = str(ig?.username);
        out.push({ platform: "instagram", external_id: igId, name: handle ? `@${handle}` : str(ig?.name) || `Instagram ${igId}`, details: { page_id: id, page_name: name }, token });
      }
    }
    next = str((json.paging as Record<string, unknown> | undefined)?.next) || null;
  }
  return out;
}

async function metaAdAccounts(f: FetchLike, app: MetaApp, userToken: string, signInExpiresAt: string | null): Promise<DiscoveredStudioAccount[]> {
  const out: DiscoveredStudioAccount[] = [];
  let next: string | null = url(app, "/me/adaccounts", userToken, { fields: "id,name,currency,timezone_name,account_status,business{name}", limit: "100" });
  for (let i = 0; next && i < 20; i++) {
    const json = await requestJson(f, next, {}, metaStudioError);
    for (const a of (json.data as Record<string, unknown>[] | undefined) ?? []) {
      const id = str(a.id);
      if (!/^act_\d{1,30}$/.test(id) || [2, 101, 202].includes(Number(a.account_status))) continue;
      out.push({
        platform: "meta_ads",
        external_id: id,
        name: `${str(a.name).slice(0, 150) || id}${a.currency ? ` (${str(a.currency)})` : ""}`,
        group: str((a.business as Record<string, unknown> | undefined)?.name).slice(0, 40) || null,
        details: { currency: str(a.currency) || null, timezone: str(a.timezone_name) || null },
        token: userToken,
        signInExpiresAt,
      });
    }
    next = str((json.paging as Record<string, unknown> | undefined)?.next) || null;
  }
  return out;
}

/** Ads show as a Facebook Page (and its Instagram, if linked): the first of these Pages by default. */
export function withAdsPage(list: DiscoveredStudioAccount[]): DiscoveredStudioAccount[] {
  const page = list.find((a) => a.platform === "facebook_page");
  const ig = page && list.find((a) => a.platform === "instagram" && a.details.page_id === page.external_id);
  return list.map((a) => (a.platform === "meta_ads" ? { ...a, details: { ...a.details, page_id: page?.external_id ?? null, page_name: page?.name ?? null, instagram_id: ig?.external_id ?? null } } : a));
}

/**
 * Everything the person allowed: Pages (with their own Page tokens, which do not expire when made
 * from a long-lived user token), the Instagram accounts linked to them, and active ad accounts.
 * The person may allow only ads or only Pages: one refused list must not hide the other.
 */
export async function discoverMetaAccounts(f: FetchLike, app: MetaApp, userToken: string, signInExpiresAt: string | null = null): Promise<DiscoveredStudioAccount[]> {
  const [pages, ads] = await Promise.allSettled([metaPages(f, app, userToken), metaAdAccounts(f, app, userToken, signInExpiresAt)]);
  if (pages.status === "rejected" && ads.status === "rejected") throw pages.reason;
  for (const [what, r] of [["pages", pages], ["ad_accounts", ads]] as const) {
    if (r.status === "rejected") console.error(JSON.stringify({ level: "warn", msg: "meta.list_failed", what, kind: (r.reason as StudioError).kind }));
  }
  return withAdsPage([...(pages.status === "fulfilled" ? pages.value : []), ...(ads.status === "fulfilled" ? ads.value : [])]);
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

/** Facebook Page: one picture, several pictures (one post), or one video. */
export async function publishFacebookPage(app: MetaApp, job: PublishJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const page = job.account.external_id;
  const token = job.account.token;
  const [first] = job.media;
  if (!first) throw new StudioError("invalid", "no file chosen");
  if (first.kind === "video") {
    const r = await post(f, app, `/${page}/videos`, token, { file_url: first.url, description: job.caption, ...(job.title ? { title: job.title } : {}) });
    const id = str(r.id);
    return { done: true, externalId: id, url: id ? `https://www.facebook.com/${page}/videos/${id}` : null };
  }
  if (job.media.length === 1) {
    const r = await post(f, app, `/${page}/photos`, token, { url: first.url, message: job.caption });
    const id = str(r.post_id) || str(r.id);
    return { done: true, externalId: id, url: id ? `https://www.facebook.com/${id}` : null };
  }
  // Several pictures: upload each unpublished, then one post with all of them.
  const uploaded = Array.isArray(job.state.photos) ? (job.state.photos as string[]) : [];
  for (const m of job.media.slice(uploaded.length)) {
    const r = await post(f, app, `/${page}/photos`, token, { url: m.url, published: false });
    uploaded.push(str(r.id));
  }
  const r = await post(f, app, `/${page}/feed`, token, { message: job.caption, attached_media: uploaded.map((id) => ({ media_fbid: id })) });
  const id = str(r.id);
  return { done: true, externalId: id, url: id ? `https://www.facebook.com/${id}` : null, state: { photos: uploaded } };
}

const IG_WAIT = 15;

async function igStatus(f: FetchLike, app: MetaApp, token: string, container: string): Promise<"FINISHED" | "IN_PROGRESS"> {
  const s = await get(f, app, `/${container}`, token, { fields: "status_code,status" });
  const code = str(s.status_code);
  if (code === "FINISHED" || code === "PUBLISHED") return "FINISHED";
  if (code === "ERROR" || code === "EXPIRED") throw new StudioError("invalid", `instagram could not use the file: ${str(s.status) || code}`);
  return "IN_PROGRESS";
}

// Pictures go through "?for=instagram": Instagram takes only JPEG within certain shapes (see pictures.ts).
const igItem = (m: StudioMedia, carousel: boolean): Record<string, unknown> =>
  m.kind === "video"
    ? { media_type: carousel ? "VIDEO" : "REELS", video_url: m.url, ...(carousel ? { is_carousel_item: true } : {}) }
    : { image_url: `${m.url}?for=instagram`, ...(carousel ? { is_carousel_item: true } : {}) };

/**
 * Instagram: one picture, one Reel, or a carousel (2–10 files). Containers are made first; videos
 * take time on Meta's side, so this step returns "wait" until they are FINISHED.
 */
export async function publishInstagram(app: MetaApp, job: PublishJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const ig = job.account.external_id;
  const token = job.account.token;
  const state = { ...job.state };
  const carousel = job.media.length > 1;

  if (!state.container) {
    if (carousel) {
      const children = Array.isArray(state.children) ? (state.children as string[]) : [];
      for (const m of job.media.slice(children.length)) {
        const r = await post(f, app, `/${ig}/media`, token, igItem(m, true));
        children.push(str(r.id));
      }
      state.children = children;
      for (const c of children) if ((await igStatus(f, app, token, c)) !== "FINISHED") return { done: false, wait: IG_WAIT, state };
      const r = await post(f, app, `/${ig}/media`, token, { media_type: "CAROUSEL", children: children.join(","), caption: job.caption });
      state.container = str(r.id);
    } else {
      const r = await post(f, app, `/${ig}/media`, token, { ...igItem(job.media[0]!, false), caption: job.caption });
      state.container = str(r.id);
    }
  }
  if ((await igStatus(f, app, token, String(state.container))) !== "FINISHED") return { done: false, wait: IG_WAIT, state };
  const pub = await post(f, app, `/${ig}/media_publish`, token, { creation_id: state.container });
  const id = str(pub.id);
  let link: string | null = null;
  try {
    link = str((await get(f, app, `/${id}`, token, { fields: "permalink" })).permalink) || null;
  } catch {
    // The post is out; the link is only a convenience.
  }
  return { done: true, externalId: id, url: link, state };
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

const OBJECTIVE = { traffic: "OUTCOME_TRAFFIC", calls: "OUTCOME_TRAFFIC", awareness: "OUTCOME_AWARENESS", video_views: "OUTCOME_AWARENESS", engagement: "OUTCOME_ENGAGEMENT", conversions: "OUTCOME_SALES", messages: "OUTCOME_ENGAGEMENT", leads: "OUTCOME_LEADS" } as const satisfies Record<CampaignGoal, string>;
const OPTIMIZE = { traffic: "LINK_CLICKS", calls: "QUALITY_CALL", awareness: "REACH", video_views: "THRUPLAY", engagement: "POST_ENGAGEMENT", conversions: "OFFSITE_CONVERSIONS", messages: "CONVERSATIONS", leads: "LEAD_GENERATION" } as const satisfies Record<CampaignGoal, string>;

/** Where the ad leads, in Meta's words (website visits have none), and what a result is tied to. */
function destination(goal: CampaignGoal, o: AdOptions, pageId: string): Record<string, unknown> {
  if (goal === "calls") return { destination_type: "PHONE_CALL" };
  if (goal === "engagement") return { destination_type: "ON_POST" };
  if (goal === "conversions") return { destination_type: "WEBSITE", promoted_object: { pixel_id: o.pixelId, custom_event_type: o.event } };
  if (goal === "messages") return { destination_type: o.messageTo === "instagram" ? "INSTAGRAM_DIRECT" : "MESSENGER", promoted_object: { page_id: pageId } };
  if (goal === "leads") return { destination_type: "ON_AD", promoted_object: { page_id: pageId } };
  return goal === "traffic" ? {} : { promoted_object: { page_id: pageId } };
}

/**
 * Tags added to the ad's link, so website analytics (GA4, the Funnel) see which ad brought the visit.
 * Meta fills in the network itself (fb, ig, msg, an), so Facebook and Instagram are counted apart.
 * A link that already has its own utm tags keeps them. track: the ad's own tag, by which a sale
 * finds the file that brought it (see lib/studio/fileResults.ts).
 */
export function metaUrlTags(link: string | null, onlyInstagram: boolean, track?: { id: string; src: boolean }): string | undefined {
  if (!link) return undefined;
  const tag = track ? placementTag("meta_ads", track.id) : "";
  const mine = [tag && !/[?&]utm_content=/i.test(link) ? `utm_content=${tag}` : "", tag && track!.src && !/[?&]src=/i.test(link) ? `src=${tag}` : ""].filter(Boolean).join("&");
  if (/[?&]utm_/i.test(link)) return mine || undefined;
  return `utm_source=${onlyInstagram ? "instagram" : "{{site_source_name}}"}&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_id={{campaign.id}}&utm_term={{placement}}${mine ? `&${mine}` : ""}`;
}

/** Money to the account's smallest unit (cents for USD; whole units for currencies without decimals). */
export function minorUnits(amount: number, currency: string | null): number {
  const zeroDecimal = ["JPY", "KRW", "VND", "CLP", "ISK", "HUF", "TWD", "COP", "IDR", "PYG"];
  return Math.round(amount * (currency && zeroDecimal.includes(currency) ? 1 : 100));
}

/** The other way round: what Meta reports in cents, in whole units. */
const wholeUnits = (minor: number, currency: string | null) => minor / minorUnits(1, currency);

type Hit = Record<string, unknown>;
const cityRadius = (miles: number) => Math.min(50, Math.max(10, miles));

/** Picks the best search hit: exact name first, then one matching the hint after a comma ("Los Angeles, CA"). */
export function pickPlace(hits: Hit[], typed: string): Hit | undefined {
  const [name, ...rest] = typed.split(",").map((x) => x.trim().toLowerCase());
  const hint = rest.join(" ");
  const where = (h: Hit) => `${str(h.region)} ${str(h.country_name)} ${str(h.country_code)} ${str(h.key)}`.toLowerCase();
  const exact = hits.filter((h) => str(h.name).toLowerCase() === name);
  const pool = exact.length ? exact : hits;
  return (hint ? pool.find((h) => where(h).includes(hint)) : undefined) ?? pool[0];
}

/** geo_locations for the chosen preset or typed places (each looked up with Meta's own location search). */
export async function metaGeo(f: FetchLike, app: MetaApp, token: string, t: Targeting): Promise<Record<string, unknown>> {
  if (t.area !== "custom") {
    const a = AREAS[t.area].meta;
    if (a.type === "radius") return { custom_locations: [{ latitude: a.lat, longitude: a.lng, radius: Math.min(50, Math.max(1, t.radiusMiles)), distance_unit: "mile" }] };
    if (a.type === "country") return { countries: [a.code] };
    const r = await get(f, app, "/search", token, { type: "adgeolocation", q: a.q, location_types: JSON.stringify([a.type]), country_code: "US", limit: "10" });
    const hits = ((r.data as Hit[] | undefined) ?? []).filter((h) => h.type === a.type && h.country_code === "US");
    const hit = a.type === "city" ? hits.find((h) => str(h.region) === a.region) ?? hits[0] : hits[0];
    if (!hit) throw new StudioError("invalid", `meta did not find the place "${a.q}"`);
    return a.type === "city" ? { cities: [{ key: str(hit.key), radius: cityRadius(t.radiusMiles), distance_unit: "mile" }] } : { regions: [{ key: str(hit.key) }] };
  }
  return lookUpPlaces(f, app, token, t.places.map((p) => p.q), t.radiusMiles);
}

/** Typed cities, ZIP codes, states and countries as Meta's own place keys. */
async function lookUpPlaces(f: FetchLike, app: MetaApp, token: string, queries: string[], radiusMiles: number): Promise<Record<string, unknown>> {
  const geo: { countries: string[]; regions: { key: string }[]; cities: { key: string; radius: number; distance_unit: string }[]; zips: { key: string }[] } = { countries: [], regions: [], cities: [], zips: [] };
  for (const q of queries) {
    const zip = /^\d{5}$/.test(q);
    const r = await get(f, app, "/search", token, {
      type: "adgeolocation",
      q: zip ? q : q.split(",")[0]!.trim(),
      location_types: JSON.stringify(zip ? ["zip"] : ["city", "region", "country"]),
      limit: "10",
    });
    const hits = (r.data as Hit[] | undefined) ?? [];
    const hit = zip ? hits.find((h) => str(h.key) === `US:${q}`) ?? hits[0] : pickPlace(hits, q);
    if (!hit) throw new StudioError("invalid", `meta did not find the place "${q}"`);
    const key = str(hit.key);
    if (hit.type === "zip") geo.zips.push({ key });
    else if (hit.type === "country") geo.countries.push(key);
    else if (hit.type === "region") geo.regions.push({ key });
    else geo.cities.push({ key, radius: cityRadius(radiusMiles), distance_unit: "mile" });
  }
  return Object.fromEntries(Object.entries(geo).filter(([, v]) => v.length));
}

/** Meta's locale keys for the chosen languages (looked up by name; unknown names are skipped). */
async function metaLocales(f: FetchLike, app: MetaApp, token: string, t: Targeting): Promise<number[]> {
  const keys: number[] = [];
  for (const code of t.languages) {
    const name = LANGUAGES[code].meta;
    const r = await get(f, app, "/search", token, { type: "adlocale", q: name.replace(/ \(All\)$/, ""), limit: "50" });
    const hits = (r.data as Hit[] | undefined) ?? [];
    const hit = hits.find((h) => str(h.name) === name) ?? hits.find((h) => str(h.name).startsWith(name.replace(/ \(All\)$/, "")));
    const key = Number(hit?.key);
    if (Number.isFinite(key) && key > 0) keys.push(key);
  }
  return [...new Set(keys)];
}

/** The ad set's targeting: places, age, gender, languages, interests, own audiences, devices and placements. */
export async function metaTargeting(f: FetchLike, app: MetaApp, token: string, t: Targeting, o: AdOptions = DEFAULT_AD_OPTIONS): Promise<Record<string, unknown>> {
  const locales = t.languages.length ? await metaLocales(f, app, token, t) : [];
  // Excluded cities are cut out with the smallest circle Meta takes.
  const without = o.excludePlaces.length ? await lookUpPlaces(f, app, token, o.excludePlaces, 0) : null;
  // Since v23 Meta refuses a chosen age, gender, interest or audience unless it is told whether it
  // may go wider. Wider: the ages become a suggestion, and age_min may only be 18–25.
  const age = o.widen
    ? { age_min: Math.min(25, Math.max(18, t.ageMin)), age_max: AGE_MAX, age_range: [Math.max(18, t.ageMin), Math.max(18, t.ageMax)] }
    : { age_min: t.ageMin, age_max: t.ageMax };
  return {
    geo_locations: await metaGeo(f, app, token, t),
    ...(without ? { excluded_geo_locations: without } : {}),
    ...age,
    ...(t.gender === "all" ? {} : { genders: [t.gender === "male" ? 1 : 2] }),
    ...(locales.length ? { locales } : {}),
    ...(o.interests.length ? { flexible_spec: [{ interests: o.interests }] } : {}),
    ...(o.include.length ? { custom_audiences: o.include.map(({ id }) => ({ id })) } : {}),
    ...(o.exclude.length ? { excluded_custom_audiences: o.exclude.map(({ id }) => ({ id })) } : {}),
    targeting_automation: { advantage_audience: o.widen ? 1 : 0 },
    ...metaPlacementFields(t.placements, t.devices),
  };
}

/**
 * Builds the campaign in steps (each step is saved, so a retry never makes doubles):
 * file → (video ready + thumbnail) → campaign → ad set → creative → ad. Everything PAUSED.
 */
export async function buildMetaCampaign(app: MetaApp, job: CampaignJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const act = job.account.external_id;
  const token = job.account.token;
  const c = job.campaign;
  const o = c.options ?? DEFAULT_AD_OPTIONS;
  const s = { ...job.state };
  const pageId = str(job.account.details.page_id);
  if (!pageId) throw new StudioError("invalid", "meta: choose the Facebook Page the ad shows as (Accounts → Meta ads)");
  const m = job.media[0];
  if (!m) throw new StudioError("invalid", "no file chosen");
  if (c.goal === "calls" && !c.phone) throw new StudioError("invalid", "add the phone number people should call");
  if (goalOpensSite(c.goal) && !c.linkUrl) throw new StudioError("invalid", "add the website address the ad opens");
  if (c.goal === "conversions" && !o.pixelId) throw new StudioError("invalid", "choose the Meta pixel of the website");
  if (c.goal === "video_views" && m.kind !== "video") throw new StudioError("invalid", "meta: video views need a video");

  if (c.goal === "leads" && !c.privacyUrl) throw new StudioError("invalid", "meta: the request form needs a privacy page");

  // 1. The file.
  if (m.kind === "image" && !s.image_hash) {
    const bytes = await job.readFile(m);
    const r = await post(f, app, `/${act}/adimages`, token, { bytes: bytes.toString("base64"), name: m.file_name });
    const images = (r.images ?? {}) as Record<string, { hash?: string }>;
    s.image_hash = Object.values(images)[0]?.hash ?? "";
    if (!s.image_hash) throw new StudioError("unavailable", "meta did not return the picture");
  }
  if (m.kind === "video") {
    if (!s.video_id) {
      const r = await post(f, app, `/${act}/advideos`, token, { file_url: m.url, name: m.file_name });
      s.video_id = str(r.id);
    }
    if (!s.thumbnail) {
      const v = await get(f, app, `/${String(s.video_id)}`, token, { fields: "status" });
      const st = str((v.status as Record<string, unknown> | undefined)?.video_status);
      if (st === "error") throw new StudioError("invalid", "meta could not process the video");
      if (st !== "ready") return { done: false, wait: 20, state: s };
      const t = await get(f, app, `/${String(s.video_id)}/thumbnails`, token);
      const list = (t.data as { uri?: string; is_preferred?: boolean }[] | undefined) ?? [];
      s.thumbnail = (list.find((x) => x.is_preferred) ?? list[0])?.uri ?? "";
      if (!s.thumbnail) return { done: false, wait: 20, state: s };
    }
  }

  // The request form of the Page (goal "leads"). Meta does not let a form be changed, so each ad has its own.
  if (c.goal === "leads" && !s.form_id) {
    const body = leadFormBody({ name: `${c.name} · ${c.id.slice(0, 8)}`, options: o, privacyUrl: c.privacyUrl!, site: c.linkUrl });
    s.form_id = await createLeadForm(f, app, await pageToken(f, app, token, pageId), pageId, body);
    s.form_page = pageId;
    // Saved at once: a retry of the next steps must not make a second form.
    return { done: false, wait: 1, state: s };
  }

  // 2. Campaign.
  if (!s.campaign_id) {
    const r = await post(f, app, `/${act}/campaigns`, token, {
      name: c.name,
      objective: c.goal === "conversions" && LEAD_EVENTS.includes(o.event) ? "OUTCOME_LEADS" : OBJECTIVE[c.goal],
      status: "PAUSED",
      special_ad_categories: [o.category],
      ...(o.category === "NONE" ? {} : { special_ad_category_country: ["US"] }),
      // The budget is on the ad set below; Meta wants to hear that it is not shared between ad sets.
      is_adset_budget_sharing_enabled: false,
    });
    s.campaign_id = str(r.id);
  }

  // 3. Ad set: how much, where, when, what to aim for. One per campaign, so its budget is the campaign's;
  // the price limit and the show time are only taken together with the budget.
  if (!s.adset_id) {
    const money = String(minorUnits(c.dailyBudget, c.currency));
    const r = await post(f, app, `/${act}/adsets`, token, {
      name: `${c.name} · ad set`,
      campaign_id: s.campaign_id,
      ...(c.budgetType === "total" ? { lifetime_budget: money } : { daily_budget: money }),
      ...(o.resultPrice === null ? { bid_strategy: "LOWEST_COST_WITHOUT_CAP" } : { bid_strategy: "COST_CAP", bid_amount: minorUnits(o.resultPrice, c.currency) }),
      billing_event: "IMPRESSIONS",
      optimization_goal: OPTIMIZE[c.goal],
      ...destination(c.goal, o, pageId),
      targeting: await metaTargeting(f, app, token, c.targeting, o),
      ...(c.targeting.schedule && c.budgetType === "total" ? { pacing_type: ["day_parting"], adset_schedule: metaSchedule(c.targeting.schedule) } : {}),
      start_time: c.startAt.toISOString(),
      ...(c.endAt ? { end_time: c.endAt.toISOString() } : {}),
      status: "PAUSED",
    });
    s.adset_id = str(r.id);
  }

  // 4. Creative: the picture or video with the text and the button.
  if (!s.creative_id) {
    const toInstagram = c.goal === "messages" && o.messageTo === "instagram";
    const link = c.goal === "leads" ? "https://fb.me/" : c.goal === "messages" ? (toInstagram ? "https://www.instagram.com/" : `https://m.me/${pageId}`) : (c.linkUrl ?? `https://www.facebook.com/${pageId}`);
    const cta =
      c.goal === "calls" ? { type: "CALL_NOW", value: { link: `tel:${c.phone}` } }
      : c.goal === "messages" ? { type: toInstagram ? "INSTAGRAM_MESSAGE" : "MESSAGE_PAGE", value: { app_destination: toInstagram ? "INSTAGRAM_DIRECT" : "MESSENGER" } }
      : c.goal === "leads" ? { type: LEAD_BUTTONS.includes(o.button) ? o.button : "LEARN_MORE", value: { link, lead_gen_form_id: s.form_id } }
      : { type: o.button, value: { link: c.linkUrl } };
    const places = c.targeting.placements;
    const tags = c.goal === "messages" || c.goal === "leads" ? undefined : metaUrlTags(c.linkUrl, places.length > 0 && places.every((p) => p.startsWith("ig_")), { id: c.id, src: c.srcTag === true });
    const ig = str(job.account.details.instagram_id);
    const story: Record<string, unknown> = { page_id: pageId, ...(ig ? { instagram_user_id: ig } : {}) };
    if (m.kind === "image") story.link_data = { image_hash: s.image_hash, link, message: c.primaryText, name: c.headline || undefined, call_to_action: cta };
    else story.video_data = { video_id: s.video_id, image_url: s.thumbnail, message: c.primaryText, title: c.headline || undefined, call_to_action: cta };
    const r = await post(f, app, `/${act}/adcreatives`, token, { name: `${c.name} · creative`, object_story_spec: story, ...(tags ? { url_tags: tags } : {}) });
    s.creative_id = str(r.id);
  }

  // 5. The ad.
  if (!s.ad_id) {
    const r = await post(f, app, `/${act}/ads`, token, { name: `${c.name} · ad`, adset_id: s.adset_id, creative: { creative_id: s.creative_id }, status: "PAUSED" });
    s.ad_id = str(r.id);
  }
  return { done: true, externalId: String(s.campaign_id), url: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${act.replace(/^act_/, "")}&selected_campaign_ids=${String(s.campaign_id)}`, state: s };
}

/** On: campaign, ad set and ad all ACTIVE. Off: the campaign PAUSED (stops everything under it). */
export async function switchMetaCampaign(app: MetaApp, sw: CampaignSwitch): Promise<void> {
  const f = sw.fetch ?? fetch;
  const ids = sw.on ? [sw.state.ad_id, sw.state.adset_id, sw.state.campaign_id] : [sw.state.campaign_id];
  for (const id of ids) {
    if (typeof id !== "string" || !id) throw new StudioError("invalid", "meta: the campaign is not fully built");
    await post(f, app, `/${id}`, sw.account.token, { status: sw.on ? "ACTIVE" : "PAUSED" });
  }
}

// ---------------------------------------------------------------------------
// Choices for the ad form, and how a running ad is doing
// ---------------------------------------------------------------------------

export interface MetaChoices {
  /** firedAt: when the pixel last received something from the website (null: never). */
  pixels: { id: string; name: string; firedAt: string | null }[];
  audiences: { id: string; name: string }[];
  /** What 1000 views cost this ad account in the last 90 days (null: it has shown too little). */
  viewPrice: ViewPrice | null;
  /** Request forms: allowed on Facebook, and Meta's terms accepted for the Page (null: Meta does not say). */
  leads: { allowed: boolean; terms: boolean | null; allowUrl?: string };
}

/** The ad account's pixels and own audiences. One refused list must not hide the other. */
export async function metaChoices(f: FetchLike, app: MetaApp, account: { external_id: string; token: string; details: Record<string, unknown> }): Promise<MetaChoices> {
  const allowed = account.details.leads === true;
  const page = str(account.details.page_id);
  const [px, au, ins, terms] = await Promise.allSettled([
    get(f, app, `/${account.external_id}/adspixels`, account.token, { fields: "id,name,last_fired_time", limit: "50" }),
    get(f, app, `/${account.external_id}/customaudiences`, account.token, { fields: "id,name", limit: "200" }),
    get(f, app, `/${account.external_id}/insights`, account.token, { date_preset: "last_90d", fields: "spend,impressions" }),
    allowed && page ? leadTermsAccepted(f, app, account.token, page) : null,
  ]);
  if (px.status === "rejected" && au.status === "rejected") throw px.reason;
  const rows = (r: typeof px) => (r.status === "fulfilled" ? ((r.value.data as Hit[] | undefined) ?? []) : []);
  return {
    pixels: rows(px).map((p) => ({ id: str(p.id), name: str(p.name) || str(p.id), firedAt: str(p.last_fired_time) || null })),
    audiences: rows(au).map((a) => ({ id: str(a.id), name: str(a.name) || str(a.id) })),
    viewPrice: ownViewPrice(Number(rows(ins)[0]?.spend), Number(rows(ins)[0]?.impressions)),
    leads: { allowed, terms: terms.status === "fulfilled" ? terms.value : null },
  };
}

/** Interests by a typed word, in the person's language. */
export async function searchMetaInterests(f: FetchLike, app: MetaApp, token: string, q: string, locale: string): Promise<{ id: string; name: string; path: string }[]> {
  const r = await get(f, app, "/search", token, { type: "adinterest", q, limit: "12", locale });
  return ((r.data as Hit[] | undefined) ?? [])
    .map((h) => ({ id: str(h.id), name: str(h.name), path: Array.isArray(h.path) ? h.path.slice(0, -1).map(str).join(" › ") : "" }))
    .filter((h) => /^\d+$/.test(h.id) && h.name);
}

/** About how many people fit the settings; null when Meta gives no number (small own audiences). */
export async function metaAudienceSize(f: FetchLike, app: MetaApp, account: { external_id: string; token: string }, t: Targeting, o: AdOptions): Promise<{ from: number; to: number } | null> {
  const spec = await metaTargeting(f, app, account.token, t, o);
  const r = await get(f, app, `/${account.external_id}/reachestimate`, account.token, { targeting_spec: JSON.stringify(spec) });
  const d = ((Array.isArray(r.data) ? r.data[0] : r.data) ?? {}) as Hit;
  const [from, to] = [Number(d.users_lower_bound), Number(d.users_upper_bound)];
  return from >= 0 && to > 0 ? { from, to } : null;
}

export interface MetaAdStats {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  /** What the ad was asked to bring (null: nothing beyond reach is counted for this goal). */
  results: number | null;
  /** Meta's review: "in_review", "rejected" (with the reason) or null. */
  review: "in_review" | "rejected" | null;
  reason: string | null;
}

/** Meta's action names that mean "one result" for a goal, best first (they overlap, so never add them up). */
export function resultActions(goal: CampaignGoal, event: AdOptions["event"]): string[] | null {
  const pixel = (name: string) => [`offsite_conversion.fb_pixel_${name}`];
  if (goal === "calls") return ["click_to_call_native_call_placed", "click_to_call_call_confirm"];
  if (goal === "messages") return ["onsite_conversion.messaging_conversation_started_7d"];
  if (goal === "leads") return ["onsite_conversion.lead_grouped", "lead"];
  if (goal === "engagement") return ["post_engagement"];
  if (goal !== "conversions") return null;
  const names: Record<AdOptions["event"], string[]> = {
    PURCHASE: pixel("purchase"),
    COMPLETE_REGISTRATION: pixel("complete_registration"),
    LEAD: pixel("lead"),
    START_TRIAL: ["start_trial_website", "start_trial_total"],
    SUBSCRIBE: ["subscribe_website", "subscribe_total"],
    INITIATED_CHECKOUT: pixel("initiate_checkout"),
    ADD_TO_CART: pixel("add_to_cart"),
    CONTACT: ["contact_website", "contact_total"],
    SCHEDULE: ["schedule_website", "schedule_total"],
    CONTENT_VIEW: pixel("view_content"),
  };
  return names[event];
}

/** Live numbers of one campaign since it started, and whether Meta let the ad through. */
export async function metaCampaignStats(f: FetchLike, app: MetaApp, token: string, ids: { campaign: string; ad: string | null }, goal: CampaignGoal, event: AdOptions["event"]): Promise<MetaAdStats> {
  const [ins, ad] = await Promise.all([
    get(f, app, `/${ids.campaign}/insights`, token, { date_preset: "maximum", fields: "spend,impressions,reach,inline_link_clicks,actions,video_thruplay_watched_actions" }),
    ids.ad ? get(f, app, `/${ids.ad}`, token, { fields: "effective_status,ad_review_feedback" }).catch(() => ({}) as Hit) : ({} as Hit),
  ]);
  const row = ((ins.data as Hit[] | undefined) ?? [])[0] ?? {};
  const n = (v: unknown) => Number(v) || 0;
  const first = (list: unknown, types: string[]) => {
    const arr = Array.isArray(list) ? (list as { action_type?: string; value?: string }[]) : [];
    for (const type of types) {
      const hit = arr.find((x) => x.action_type === type);
      if (hit) return n(hit.value);
    }
    return 0;
  };
  const types = resultActions(goal, event);
  const status = str(ad.effective_status);
  const global = (ad.ad_review_feedback as { global?: Record<string, string> } | undefined)?.global;
  return {
    spend: n(row.spend),
    impressions: n(row.impressions),
    reach: n(row.reach),
    clicks: n(row.inline_link_clicks),
    results: goal === "video_views" ? first(row.video_thruplay_watched_actions, ["video_view"]) : types ? first(row.actions, types) : null,
    review: status === "DISAPPROVED" ? "rejected" : status === "PENDING_REVIEW" ? "in_review" : null,
    reason: status === "DISAPPROVED" && global ? Object.entries(global).map(([k, v]) => `${k}: ${v}`).join(" ").slice(0, 400) : null,
  };
}

// ---------------------------------------------------------------------------
// What each file brought: numbers of many ads and posts at once
// ---------------------------------------------------------------------------

/** Shown, link clicks and spend of each campaign since it started, apart for Facebook and Instagram. */
export async function metaCampaignNumbers(f: FetchLike, app: MetaApp, account: { external_id: string; token: string }, campaigns: string[], days?: Days): Promise<NumbersById> {
  const out: NumbersById = Object.fromEntries(campaigns.map((id) => [id, []]));
  for (let i = 0; i < campaigns.length; i += 50) {
    let next: string | null = url(app, `/${account.external_id}/insights`, account.token, {
      level: "campaign",
      ...(days ? { time_range: JSON.stringify({ since: days.from, until: days.to }) } : { date_preset: "maximum" }),
      breakdowns: "publisher_platform",
      fields: "campaign_id,spend,impressions,inline_link_clicks",
      filtering: JSON.stringify([{ field: "campaign.id", operator: "IN", value: campaigns.slice(i, i + 50) }]),
      limit: "500",
    });
    for (let page = 0; next && page < 10; page++) {
      const r: Record<string, unknown> = await requestJson(f, next, {}, metaStudioError);
      for (const row of (r.data as Hit[] | undefined) ?? []) {
        const where = str(row.publisher_platform);
        const n = (k: string) => Number(row[k]) || 0;
        out[str(row.campaign_id)]?.push({ channel: where === "facebook" || where === "instagram" ? where : "meta", views: n("impressions"), clicks: n("inline_link_clicks"), spend: n("spend") });
      }
      next = str((r.paging as Record<string, unknown> | undefined)?.next) || null;
    }
  }
  for (const list of Object.values(out)) if (list.length === 0) list.push({ channel: "meta", views: 0, clicks: 0, spend: 0 });
  return out;
}

/** Asks for each post, a few at a time. One deleted post must not hide the others; if none answers, the reason is shown. */
async function eachPost(ids: string[], ask: (id: string) => Promise<PlatformNumbers>): Promise<NumbersById> {
  const out: NumbersById = {};
  let problem: unknown = null;
  for (let i = 0; i < ids.length; i += 8) {
    const part = ids.slice(i, i + 8);
    const res = await Promise.allSettled(part.map(ask));
    res.forEach((r, j) => {
      if (r.status === "fulfilled") out[part[j]!] = [r.value];
      else problem = r.reason;
    });
  }
  if (problem && Object.keys(out).length === 0) throw problem;
  return out;
}

const insight = (r: Hit, name: string): unknown => {
  const m = ((r.data as Hit[] | undefined) ?? []).find((x) => x.name === name);
  return (m?.values as { value?: unknown }[] | undefined)?.[0]?.value ?? (m?.total_value as { value?: unknown } | undefined)?.value;
};
const count = (v: unknown): number | null => (typeof v === "number" ? v : null);

/** Views and link clicks of the Page's posts. */
export async function facebookPostNumbers(f: FetchLike, app: MetaApp, account: { external_id: string; token: string }, ids: string[]): Promise<NumbersById> {
  return eachPost(ids, async (id) => {
    // A video is published under its video id; its numbers belong to the post made for it.
    let post = id;
    if (!id.includes("_")) {
      const v = str((await get(f, app, `/${id}`, account.token, { fields: "post_id" })).post_id);
      post = v.includes("_") ? v : `${account.external_id}_${v || id}`;
    }
    const r = await get(f, app, `/${post}/insights`, account.token, { metric: "post_media_view,post_clicks_by_type", period: "lifetime" });
    const clicks = insight(r, "post_clicks_by_type");
    return { channel: "facebook", views: count(insight(r, "post_media_view")), clicks: clicks && typeof clicks === "object" ? Number((clicks as Record<string, unknown>)["link clicks"]) || 0 : null, spend: null };
  });
}

/** Views of Instagram posts and Reels (a link in the text cannot be tapped there, so there are no clicks). */
export async function instagramPostNumbers(f: FetchLike, app: MetaApp, account: { token: string }, ids: string[]): Promise<NumbersById> {
  return eachPost(ids, async (id) => ({ channel: "instagram", views: count(insight(await get(f, app, `/${id}/insights`, account.token, { metric: "views" }), "views")), clicks: null, spend: null }));
}

/**
 * Can this ad account pay? Meta creates ads without a payment method but never shows them.
 * It names the payment method only to people with full access (MANAGE), so "no card" is said only then.
 */
export async function metaPayment(f: FetchLike, app: MetaApp, account: { external_id: string; token: string }): Promise<PaymentInfo> {
  const a = await get(f, app, `/${account.external_id}`, account.token, { fields: "account_status,disable_reason,balance,currency,user_tasks" });
  const currency = str(a.currency) || null;
  const status = Number(a.account_status);
  if (status === 2 && Number(a.disable_reason) === 3) return { state: "payment_stopped" };
  if ([2, 100, 101, 202].includes(status)) return { state: "stopped" };
  if ([3, 8, 9].includes(status)) {
    const owed = Number(a.balance);
    return { state: "debt", owed: owed > 0 ? wholeUnits(owed, currency) : null, currency };
  }
  if (status === 7) return { state: "review" };
  if (!Array.isArray(a.user_tasks) || !a.user_tasks.includes("MANAGE")) return { state: "unknown" };
  const m = await get(f, app, `/${account.external_id}`, account.token, { fields: "funding_source,funding_source_details" });
  const d = (m.funding_source_details ?? {}) as Hit;
  const id = str(m.funding_source);
  if ((id && id !== "0") || str(d.id)) return { state: "ok", method: str(d.display_string).slice(0, 60) || null };
  return { state: "no_card" };
}
