import { listBusinessLocations, parseGbpLocation } from "../connectors/businessProfile";
import type { FetchLike as ConnectorFetch } from "../connectors/google";
import { ConnectorError } from "../connectors/types";
import { type BusinessProfile, type Period } from "../../lib/studio/profileCheck";
import { errorFromStatus, errorMessage, requestJson, StudioError, type FetchLike } from "./http";
import type { NumbersById } from "./fileResults";
import type { DiscoveredStudioAccount, PublishJob, StepResult } from "./types";

// Google Business Profile in the Media library: photos and videos for the profile's gallery, posts
// with a photo and a button, and the profile itself (details, reviews and answers to them).
// Google opens these APIs only to platforms it has approved; until then every call is refused.
// The API takes videos for the gallery only; posts take photos.
// Status: unit-tested against mocked HTTP; NOT verified live.

export const GBP_NOT_OPEN = "Google has not opened Business Profile to this platform yet. The platform owner asks Google for access once in Platform setup → Google Business Profile.";
const V4 = "https://mybusiness.googleapis.com/v4";
const INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";

export function gbpStudioError(status: number, body: string): StudioError {
  if (/SERVICE_DISABLED|has not been used in project|is disabled|quota_limit_value"?\s*:\s*"?0\b|limit '0'/i.test(body)) return new StudioError("not_configured", GBP_NOT_OPEN);
  return errorFromStatus(status, `google business: ${errorMessage(body) || `error ${status}`}`);
}

const call = (f: FetchLike, token: string, url: string, method = "GET", json?: unknown) =>
  requestJson(f, url, { method, headers: { authorization: `Bearer ${token}` }, ...(json === undefined ? {} : { json }) }, gbpStudioError);

function locationOf(externalId: string): string {
  if (!parseGbpLocation(externalId)) throw new StudioError("invalid", "google business: unexpected location id");
  return externalId;
}

export async function discoverBusinessLocations(f: FetchLike, accessToken: string, refreshToken: string): Promise<DiscoveredStudioAccount[]> {
  try {
    const list = await listBusinessLocations(accessToken, f as ConnectorFetch);
    return list.map((l) => ({ platform: "google_business" as const, external_id: l.id, name: l.name, details: {}, token: refreshToken }));
  } catch (err) {
    if (err instanceof ConnectorError && err.code === "not_configured") throw new StudioError("not_configured", GBP_NOT_OPEN);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Publishing one library file
// ---------------------------------------------------------------------------

/** The language Google is told the post is in, by its letters. */
export function postLanguage(text: string): string {
  if (/\p{Script=Armenian}/u.test(text)) return "hy";
  if (/\p{Script=Cyrillic}/u.test(text)) return "ru";
  return /[¿¡ñ]/i.test(text) ? "es" : "en";
}

export async function publishGoogleBusiness(job: PublishJob): Promise<StepResult> {
  const f = job.fetch ?? fetch;
  const loc = locationOf(job.account.external_id);
  const m = job.media[0];
  if (!m || job.media.length > 1) throw new StudioError("invalid", "google business: choose one photo or video");
  const o = job.options ?? {};
  const where = m.kind === "video" ? "gallery" : (o.googleWhere ?? "both");
  const text = job.caption.trim();
  const wantsPost = where !== "gallery" && Boolean(text);
  if (where === "post" && !text) throw new StudioError("invalid", "google business: write the text of the post");
  // Google takes JPG and PNG up to 5 MB, so any library picture is prepared on the fly.
  const sourceUrl = m.kind === "image" ? `${m.url}?for=google` : m.url;
  const s = { ...job.state };

  if (where !== "post" && !s.media) {
    const r = await call(f, job.account.token, `${V4}/${loc}/media`, "POST", {
      mediaFormat: m.kind === "video" ? "VIDEO" : "PHOTO",
      locationAssociation: { category: o.googleCategory ?? "ADDITIONAL" },
      sourceUrl,
    });
    s.media = String(r.name ?? "");
    if (!s.media) throw new StudioError("unavailable", "google business did not return the file");
    s.media_url = typeof r.googleUrl === "string" ? r.googleUrl : null;
    // Saved before the next call, so a repeat after a failure does not add the photo twice.
    if (wantsPost) return { done: false, wait: 0, state: s };
  }
  if (wantsPost) {
    const button = o.googleButton && o.googleButton !== "NONE" ? o.googleButton : null;
    const r = await call(f, job.account.token, `${V4}/${loc}/localPosts`, "POST", {
      languageCode: postLanguage(text),
      summary: text.slice(0, 1500),
      topicType: "STANDARD",
      ...(button === "CALL" ? { callToAction: { actionType: "CALL" } } : button && o.googleLink ? { callToAction: { actionType: button, url: o.googleLink } } : {}),
      media: [{ mediaFormat: "PHOTO", sourceUrl }],
    });
    s.post = String(r.name ?? "");
    s.post_url = typeof r.searchUrl === "string" ? r.searchUrl : null;
    if (r.state === "REJECTED") throw new StudioError("invalid", "google business: Google rejected the post. Remove phone numbers and capital letters from the text and try again");
  }
  return { done: true, externalId: String(s.media || s.post), url: (s.post_url as string | null | undefined) ?? (s.media_url as string | null | undefined) ?? null, state: s };
}

/** Views of the photos and videos added from the library (Google does not count views of posts). */
export async function businessMediaViews(f: FetchLike, token: string, names: string[]): Promise<NumbersById> {
  const out: NumbersById = {};
  await Promise.all(
    names.filter((n) => /^accounts\/\d+\/locations\/\d+\/media\/[\w-]+$/.test(n)).map(async (n) => {
      try {
        const r = await call(f, token, `${V4}/${n}`);
        const views = (r.insights as { viewCount?: string } | undefined)?.viewCount;
        out[n] = [{ channel: "google_business", views: views === undefined ? null : Number(views) || 0, clicks: null, spend: null }];
      } catch (err) {
        // One deleted photo must not hide the numbers of the others.
        if (!(err instanceof StudioError) || err.kind !== "invalid") throw err;
      }
    }),
  );
  return out;
}

// ---------------------------------------------------------------------------
// The profile itself
// ---------------------------------------------------------------------------

const READ = "title,profile,phoneNumbers,websiteUri,regularHours,specialHours,categories,storefrontAddress,serviceArea,openInfo,serviceItems,metadata";
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

interface LocationInfo {
  title?: string;
  profile?: { description?: string };
  phoneNumbers?: { primaryPhone?: string };
  websiteUri?: string;
  regularHours?: { periods?: Period[] };
  specialHours?: { specialHourPeriods?: unknown[] };
  categories?: { primaryCategory?: { displayName?: string }; additionalCategories?: unknown[] };
  storefrontAddress?: unknown;
  serviceArea?: unknown;
  openInfo?: { status?: string };
  serviceItems?: unknown[];
  metadata?: { mapsUri?: string; newReviewUri?: string };
}
interface ReviewInfo {
  name?: string;
  reviewer?: { displayName?: string };
  starRating?: string;
  comment?: string;
  createTime?: string;
  reviewReply?: { comment?: string };
}

/** Everything the profile page shows. Reviews are read for the screen only and never stored. */
export async function loadBusinessProfile(f: FetchLike, account: { external_id: string; token: string }): Promise<BusinessProfile> {
  const loc = locationOf(account.external_id);
  const id = parseGbpLocation(loc)!.location;
  // A part that does not answer is shown as "could not check", the rest of the page works.
  const part = (path: string) => call(f, account.token, `${V4}/${loc}/${path}`).catch(() => null);
  const [info, media, posts, reviews] = await Promise.all([
    call(f, account.token, `${INFO}/locations/${id}?readMask=${READ}`) as Promise<LocationInfo>,
    part("media?pageSize=200") as Promise<{ mediaItems?: { mediaFormat?: string }[] } | null>,
    part("localPosts?pageSize=20") as Promise<{ localPosts?: { createTime?: string }[] } | null>,
    part(`reviews?pageSize=50&orderBy=${encodeURIComponent("updateTime desc")}`) as Promise<{ reviews?: ReviewInfo[]; averageRating?: number; totalReviewCount?: number } | null>,
  ]);
  const count = (kind: string) => (media ? (media.mediaItems ?? []).filter((m) => m.mediaFormat === kind).length : null);
  return {
    title: info.title ?? "",
    description: info.profile?.description ?? "",
    website: info.websiteUri ?? "",
    phone: info.phoneNumbers?.primaryPhone ?? "",
    periods: info.regularHours?.periods ?? [],
    specialDays: info.specialHours?.specialHourPeriods?.length ?? 0,
    mainCategory: info.categories?.primaryCategory?.displayName ?? "",
    moreCategories: info.categories?.additionalCategories?.length ?? 0,
    services: info.serviceItems?.length ?? 0,
    hasPlace: Boolean(info.storefrontAddress || info.serviceArea),
    open: (info.openInfo?.status ?? "OPEN") === "OPEN",
    mapsUrl: info.metadata?.mapsUri ?? null,
    reviewUrl: info.metadata?.newReviewUri ?? null,
    photos: count("PHOTO"),
    videos: count("VIDEO"),
    lastPostAt: (posts?.localPosts ?? []).map((p) => p.createTime ?? "").sort().at(-1) || null,
    postsKnown: posts !== null,
    reviews: reviews
      ? (reviews.reviews ?? []).filter((r) => r.name).map((r) => ({
          name: r.name!, author: r.reviewer?.displayName ?? "", stars: STARS[r.starRating ?? ""] ?? 0, text: r.comment ?? "", at: r.createTime ?? "", reply: r.reviewReply?.comment ?? null,
        }))
      : null,
    rating: reviews?.averageRating ?? null,
    reviewCount: reviews?.totalReviewCount ?? null,
  };
}

export interface ProfileChange {
  description?: string;
  website?: string;
  phone?: string;
  periods?: Period[];
}

/** Sends only what was changed; everything else in the profile stays as it is. */
export async function updateBusinessProfile(f: FetchLike, account: { external_id: string; token: string }, c: ProfileChange): Promise<boolean> {
  const id = parseGbpLocation(locationOf(account.external_id))!.location;
  const body: Record<string, unknown> = {};
  const mask: string[] = [];
  if (c.description !== undefined) {
    body.profile = { description: c.description };
    mask.push("profile.description");
  }
  if (c.website !== undefined) {
    body.websiteUri = c.website;
    mask.push("websiteUri");
  }
  if (c.phone !== undefined) {
    body.phoneNumbers = { primaryPhone: c.phone };
    mask.push("phoneNumbers.primaryPhone");
  }
  if (c.periods !== undefined) {
    body.regularHours = { periods: c.periods };
    mask.push("regularHours");
  }
  if (mask.length === 0) return false;
  await call(f, account.token, `${INFO}/locations/${id}?updateMask=${encodeURIComponent(mask.join(","))}`, "PATCH", body);
  return true;
}

export async function replyToReview(f: FetchLike, account: { external_id: string; token: string }, review: string, text: string): Promise<void> {
  const loc = locationOf(account.external_id);
  // The review must belong to this company's own profile.
  if (!review.startsWith(`${loc}/reviews/`) || !/^[\w-]{1,200}$/.test(review.slice(loc.length + 9))) throw new StudioError("invalid", "choose a review");
  const comment = text.trim();
  if (!comment) throw new StudioError("invalid", "write an answer first");
  if (comment.length > 4000) throw new StudioError("invalid", "the answer is longer than 4000 characters");
  await call(f, account.token, `${V4}/${review}/reply`, "PUT", { comment });
}
