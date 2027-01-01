import type { CampaignGoal, MediaKind, StudioPlatform } from "../../lib/studio/platforms";
import type { BudgetType, Targeting } from "../../lib/studio/targeting";
import type { AdOptions } from "../../lib/studio/adOptions";
import type { SearchPlan } from "../../lib/studio/searchAds";
import type { PostOptions } from "../../lib/studio/postOptions";
import type { FetchLike } from "./http";

// What Ad Studio's platform modules receive and return. Long work (video processing) is done in
// steps: a step either finishes, or asks to be called again after `wait` seconds with `state`.

export interface StudioMedia {
  id: string;
  kind: MediaKind;
  mime: string;
  size_bytes: number;
  file_name: string;
  storage_path: string;
  width: number | null;
  height: number | null;
  /** Public short-lived link on the app's own address (platforms fetch the file from it). */
  url: string;
}

export interface StudioAccountRef {
  id: string;
  platform: StudioPlatform;
  external_id: string;
  name: string;
  details: Record<string, unknown>;
  /** A usable access token (refreshed by the caller when the platform needs that). */
  token: string;
}

export type StepState = Record<string, unknown>;

export type StepResult =
  | { done: true; externalId: string; url?: string | null; state?: StepState }
  | { done: false; wait: number; state: StepState };

export interface PublishJob {
  account: StudioAccountRef;
  media: StudioMedia[];
  caption: string;
  title: string;
  /** This channel's own settings for the post (privacy, playlist…). caption/title are already applied above. */
  options?: PostOptions;
  state: StepState;
  fetch?: FetchLike;
  /** Reads the file's bytes (or a byte range) from storage, for platforms that take uploads. */
  readFile: (m: StudioMedia, range?: { start: number; end: number }) => Promise<Buffer>;
}

export interface CampaignJob {
  account: StudioAccountRef;
  campaign: {
    id: string;
    name: string;
    goal: CampaignGoal;
    /** The company's name (Google shows it on the ad). */
    businessName: string;
    headline: string;
    primaryText: string;
    linkUrl: string | null;
    /** The company's own app stores ?src=, so Meta links carry the ad's tag there too. */
    srcTag?: boolean;
    phone: string | null;
    /** Goal "leads": the privacy page the request form links to. */
    privacyUrl?: string | null;
    dailyBudget: number;
    currency: string | null;
    startAt: Date;
    endAt: Date | null;
    /** Where and to whom (see src/lib/studio/targeting.ts). */
    targeting: Targeting;
    /** daily: dailyBudget per day; total: dailyBudget is the amount for the whole period (needs endAt). */
    budgetType: BudgetType;
    /** Settings only Meta has. */
    options?: AdOptions;
    /** Google Search ads: words and texts instead of a file. */
    search?: SearchPlan | null;
  };
  media: StudioMedia[];
  logo: StudioMedia | null;
  /** The company's YouTube videos already published from Ad Studio: media id → YouTube video id. */
  youtubeIds: Record<string, string>;
  state: StepState;
  fetch?: FetchLike;
  readFile: (m: StudioMedia, range?: { start: number; end: number }) => Promise<Buffer>;
}

export interface DiscoveredStudioAccount {
  platform: StudioPlatform;
  external_id: string;
  name: string;
  /** Whose it is on the platform, e.g. the business portfolio of an ad account. */
  group?: string | null;
  details: Record<string, unknown>;
  /** The token stored for this account (page token, user token or refresh token). */
  token: string;
  /** When the sign-in stops by itself (null or absent: Meta/Google gave no end date). */
  signInExpiresAt?: string | null;
}

/** Turning a built campaign on or off on the platform. */
export interface CampaignSwitch {
  account: StudioAccountRef;
  state: StepState;
  on: boolean;
  fetch?: FetchLike;
}
