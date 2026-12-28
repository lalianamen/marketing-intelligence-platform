import { tk } from "../i18n";
import type { StudioPlatform } from "./platforms";

/**
 * One channel's own settings for one post (the gear next to the channel in Place). Empty fields
 * mean "use the shared text/title". A channel's saved defaults use the same shape.
 */
export interface PostOptions {
  /** Own text for this channel (else the shared text). */
  caption?: string;
  /** YouTube title / TikTok photo title (else the shared title). */
  title?: string;
  /** YouTube. Stays private until YouTube reviews the platform. */
  privacy?: "public" | "unlisted" | "private";
  /** YouTube playlist id to add the video to. */
  playlist?: string;
  /** YouTube tags, comma separated. */
  tags?: string;
  /** YouTube category id. */
  category?: string;
  madeForKids?: boolean;
  /** TikTok: who can watch (TikTok decides which ones the account allows). */
  tiktokPrivacy?: "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR" | "SELF_ONLY";
  allowComments?: boolean;
  allowDuet?: boolean;
  allowStitch?: boolean;
  /** X: who can reply. */
  xReplies?: XReplies;
  /** Google Business Profile: a photo goes to the gallery, into a post, or both (a video: gallery only). */
  googleWhere?: "both" | "post" | "gallery";
  googleCategory?: GoogleCategory;
  googleButton?: GoogleButton;
  /** Where the post's button leads (not needed for "Call"). */
  googleLink?: string;
}

export const X_REPLIES = {
  everyone: tk("Everyone"),
  following: tk("People you follow"),
  mentionedUsers: tk("Only people you mention"),
} as const;
export type XReplies = keyof typeof X_REPLIES;

export const GOOGLE_CATEGORIES = {
  ADDITIONAL: tk("Other"),
  AT_WORK: tk("At work"),
  TEAMS: tk("Team"),
  PRODUCT: tk("Products"),
  EXTERIOR: tk("Outside"),
  INTERIOR: tk("Inside"),
} as const;
export type GoogleCategory = keyof typeof GOOGLE_CATEGORIES;

export const GOOGLE_BUTTONS = {
  NONE: tk("No button"),
  CALL: tk("Call"),
  LEARN_MORE: tk("Learn more"),
  BOOK: tk("Book now"),
  ORDER: tk("Order online"),
  SHOP: tk("Shop now"),
  SIGN_UP: tk("Sign up"),
} as const;
export type GoogleButton = keyof typeof GOOGLE_BUTTONS;

export const YOUTUBE_CATEGORIES: [string, string][] = [
  ["22", tk("People & Blogs")],
  ["27", tk("Education")],
  ["26", tk("Howto & Style")],
  ["28", tk("Science & Technology")],
  ["2", tk("Autos & Vehicles")],
  ["24", tk("Entertainment")],
  ["25", tk("News & Politics")],
  ["17", tk("Sports")],
  ["19", tk("Travel & Events")],
  ["10", tk("Music")],
];

export const TIKTOK_PRIVACY: [NonNullable<PostOptions["tiktokPrivacy"]>, string][] = [
  ["PUBLIC_TO_EVERYONE", tk("Everyone")],
  ["MUTUAL_FOLLOW_FRIENDS", tk("Friends")],
  ["FOLLOWER_OF_CREATOR", tk("Followers")],
  ["SELF_ONLY", tk("Only me")],
];

/** Which fields the gear shows for a platform. */
export function optionFields(p: StudioPlatform): (keyof PostOptions)[] {
  if (p === "youtube") return ["title", "caption", "privacy", "playlist", "tags", "category", "madeForKids"];
  if (p === "tiktok") return ["caption", "tiktokPrivacy", "allowComments", "allowDuet", "allowStitch"];
  if (p === "google_business") return ["caption", "googleWhere", "googleCategory", "googleButton", "googleLink"];
  if (p === "x_twitter") return ["caption", "xReplies"];
  return ["caption"];
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const bool = (v: unknown) => v === true || v === "on" || v === "1" || v === "true";

/** Reads the gear's fields (form values or stored JSON); keeps only what this platform uses. */
export function cleanOptions(p: StudioPlatform, raw: Record<string, unknown>): PostOptions {
  const fields = new Set(optionFields(p));
  const o: PostOptions = {};
  const caption = str(raw.caption, 5000);
  if (fields.has("caption") && caption) o.caption = caption;
  const title = str(raw.title, 100);
  if (fields.has("title") && title) o.title = title;
  if (fields.has("privacy") && ["public", "unlisted", "private"].includes(String(raw.privacy))) o.privacy = raw.privacy as PostOptions["privacy"];
  const playlist = str(raw.playlist, 64);
  if (fields.has("playlist") && /^[A-Za-z0-9_-]{2,64}$/.test(playlist)) o.playlist = playlist;
  const tags = str(raw.tags, 450);
  if (fields.has("tags") && tags) o.tags = tags;
  if (fields.has("category") && YOUTUBE_CATEGORIES.some(([id]) => id === raw.category)) o.category = String(raw.category);
  if (fields.has("madeForKids") && raw.madeForKids !== undefined) o.madeForKids = bool(raw.madeForKids);
  if (fields.has("tiktokPrivacy") && TIKTOK_PRIVACY.some(([v]) => v === raw.tiktokPrivacy)) o.tiktokPrivacy = raw.tiktokPrivacy as PostOptions["tiktokPrivacy"];
  if (fields.has("xReplies") && Object.hasOwn(X_REPLIES, String(raw.xReplies))) o.xReplies = raw.xReplies as XReplies;
  if (fields.has("googleWhere") && ["both", "post", "gallery"].includes(String(raw.googleWhere))) o.googleWhere = raw.googleWhere as PostOptions["googleWhere"];
  if (fields.has("googleCategory") && Object.hasOwn(GOOGLE_CATEGORIES, String(raw.googleCategory))) o.googleCategory = raw.googleCategory as GoogleCategory;
  if (fields.has("googleButton") && Object.hasOwn(GOOGLE_BUTTONS, String(raw.googleButton))) o.googleButton = raw.googleButton as GoogleButton;
  const link = str(raw.googleLink, 1000);
  if (fields.has("googleLink") && link) o.googleLink = /^https?:\/\//i.test(link) ? link : `https://${link}`;
  // Checkboxes: present in the form = on. A hidden "_seen" marks that the gear's form was sent.
  for (const k of ["allowComments", "allowDuet", "allowStitch"] as const) {
    if (fields.has(k) && (raw[k] !== undefined || raw._seen)) o[k] = bool(raw[k]);
  }
  return o;
}

/** YouTube tags as a list (YouTube allows about 500 characters in all). */
export function tagList(tags: string | undefined): string[] {
  return (tags ?? "")
    .split(",")
    .map((t) => t.trim().replace(/[<>]/g, ""))
    .filter(Boolean)
    .slice(0, 30);
}
