import { tk } from "../i18n";
import type { CampaignGoal } from "./platforms";
import type { PlacementId, Targeting } from "./targeting";

/**
 * Ad settings beyond the shared ones, mostly Meta's (Facebook + Instagram; Google takes a few, see googleAdOptions): interests, own audiences, website events,
 * where a chat opens, the button, a price limit. Saved with the campaign and in the account's
 * defaults; everything is optional, so an ad works without opening them.
 */

export interface Named {
  id: string;
  name: string;
}

export interface AdOptions {
  /** Goal "conversions": the Meta pixel and the event on the website that counts as a result. */
  pixelId: string | null;
  event: MetaEvent;
  /** Goal "messages": where the chat opens. */
  messageTo: "messenger" | "instagram";
  /** The button on the ad (calls and messages have their own). */
  button: MetaButton;
  /** Keep the average price of one result near this amount; null = Meta finds the lowest price. */
  resultPrice: number | null;
  /** Housing, jobs and credit ads have to be declared; Meta then limits the audience. */
  category: MetaCategory;
  interests: Named[];
  /** Own audiences from the ad account (customers, website visitors, lookalikes). */
  include: Named[];
  exclude: Named[];
  /** Where NOT to show, typed like the places. */
  excludePlaces: string[];
  /** true: Meta may go beyond the chosen audience when it expects cheaper results. */
  widen: boolean;
  /** Goal "leads": one question of the owner's in the form (null: only name and phone), ask for the e-mail too, the form's language. */
  leadQuestion: string | null;
  leadEmail: boolean;
  leadLang: LeadLang;
}

/** Languages of the form inside Facebook and Instagram, in Meta's codes. */
export const LEAD_LANGS = { EN_US: "English", ES_LA: "Español", RU_RU: "Русский" } as const;
export type LeadLang = keyof typeof LEAD_LANGS;

export const META_EVENTS = {
  PURCHASE: tk("Purchase"),
  COMPLETE_REGISTRATION: tk("Sign-up"),
  LEAD: tk("Request sent (lead)"),
  START_TRIAL: tk("Trial started"),
  SUBSCRIBE: tk("Subscription"),
  INITIATED_CHECKOUT: tk("Checkout started"),
  ADD_TO_CART: tk("Added to cart"),
  CONTACT: tk("Contact"),
  SCHEDULE: tk("Appointment booked"),
  CONTENT_VIEW: tk("Page viewed"),
} as const;
export type MetaEvent = keyof typeof META_EVENTS;

/** Meta counts these as leads; the other events belong to its Sales objective. */
export const LEAD_EVENTS: MetaEvent[] = ["LEAD", "CONTACT", "SCHEDULE", "COMPLETE_REGISTRATION"];

export const META_BUTTONS = {
  LEARN_MORE: tk("Learn more"),
  SIGN_UP: tk("Sign up"),
  GET_QUOTE: tk("Get quote"),
  CONTACT_US: tk("Contact us"),
  BOOK_TRAVEL: tk("Book now"),
  SHOP_NOW: tk("Shop now"),
  SUBSCRIBE: tk("Subscribe"),
  APPLY_NOW: tk("Apply now"),
  GET_OFFER: tk("Get offer"),
  DOWNLOAD: tk("Download"),
} as const;
export type MetaButton = keyof typeof META_BUTTONS;

/** Buttons Meta allows on an ad that opens a request form; any other becomes "Learn more". */
export const LEAD_BUTTONS: MetaButton[] = ["LEARN_MORE", "SIGN_UP", "GET_QUOTE", "SUBSCRIBE", "APPLY_NOW", "DOWNLOAD"];

/** The same buttons in Google Ads (it has no "Get offer"). */
export const GOOGLE_BUTTON: Partial<Record<MetaButton, string>> = {
  LEARN_MORE: "LEARN_MORE",
  SIGN_UP: "SIGN_UP",
  GET_QUOTE: "GET_QUOTE",
  CONTACT_US: "CONTACT_US",
  BOOK_TRAVEL: "BOOK_NOW",
  SHOP_NOW: "SHOP_NOW",
  SUBSCRIBE: "SUBSCRIBE",
  APPLY_NOW: "APPLY_NOW",
  DOWNLOAD: "DOWNLOAD",
};

/** What Google Ads takes from the settings below: the button, the price limit, interests and how strictly to follow them. */
export function googleAdOptions(o: AdOptions): Partial<AdOptions> {
  return { button: GOOGLE_BUTTON[o.button] ? o.button : "LEARN_MORE", resultPrice: o.resultPrice, interests: o.interests, widen: o.widen };
}

export const META_CATEGORIES = {
  NONE: tk("No, an ordinary ad"),
  FINANCIAL_PRODUCTS_SERVICES: tk("Loans, installment plans, insurance"),
  EMPLOYMENT: tk("Jobs"),
  HOUSING: tk("Housing"),
} as const;
export type MetaCategory = keyof typeof META_CATEGORIES;

export const DEFAULT_AD_OPTIONS: AdOptions = {
  pixelId: null,
  event: "PURCHASE",
  messageTo: "messenger",
  button: "LEARN_MORE",
  resultPrice: null,
  category: "NONE",
  interests: [],
  include: [],
  exclude: [],
  excludePlaces: [],
  widen: false,
  leadQuestion: null,
  leadEmail: false,
  leadLang: "EN_US",
};

export interface AdOptionsForm {
  pixel: string;
  event: string;
  messageTo: string;
  button: string;
  resultPrice: string;
  category: string;
  /** Each one is JSON {"id","name"} from a hidden field. */
  interests: string[];
  include: string[];
  exclude: string[];
  excludePlaces: string;
  widen: string;
  leadQuestion?: string;
  leadEmail?: string;
  leadLang?: string;
}

function named(list: string[], max: number): Named[] {
  const out = new Map<string, Named>();
  for (const raw of list) {
    try {
      const v = JSON.parse(raw) as { id?: unknown; name?: unknown };
      const id = String(v.id ?? "");
      if (/^\d{1,30}$/.test(id)) out.set(id, { id, name: String(v.name ?? "").slice(0, 100) });
    } catch {
      /* not one of our fields */
    }
  }
  return [...out.values()].slice(0, max);
}

const has = <T extends object>(o: T, k: string): k is Extract<keyof T, string> => Object.hasOwn(o, k);

/** Reads the form. Returns the settings or a sentence for the person. */
export function parseAdOptions(f: AdOptionsForm): { ok: true; value: AdOptions } | { ok: false; error: string } {
  const price = f.resultPrice.trim().replace(",", ".");
  if (price && !(Number(price) > 0 && Number(price) <= 10000)) return { ok: false, error: "The price of one result does not look right." };
  const excludePlaces = [...new Set(f.excludePlaces.split(/[\n;]+/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (excludePlaces.length > 50 || excludePlaces.some((p) => p.length > 80)) return { ok: false, error: "Places not to show the ad: at most 50, one per line." };
  return {
    ok: true,
    value: {
      pixelId: /^\d{1,30}$/.test(f.pixel) ? f.pixel : null,
      event: has(META_EVENTS, f.event) ? f.event : DEFAULT_AD_OPTIONS.event,
      messageTo: f.messageTo === "instagram" ? "instagram" : "messenger",
      button: has(META_BUTTONS, f.button) ? f.button : DEFAULT_AD_OPTIONS.button,
      resultPrice: price ? Math.round(Number(price) * 100) / 100 : null,
      category: has(META_CATEGORIES, f.category) ? f.category : "NONE",
      interests: named(f.interests, 50),
      include: named(f.include, 50),
      exclude: named(f.exclude, 50),
      excludePlaces,
      widen: f.widen === "1",
      leadQuestion: (f.leadQuestion ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || null,
      leadEmail: f.leadEmail === "1",
      leadLang: has(LEAD_LANGS, f.leadLang ?? "") ? (f.leadLang as LeadLang) : "EN_US",
    },
  };
}

export function adOptionsFromStored(stored: unknown): AdOptions {
  return { ...DEFAULT_AD_OPTIONS, ...((stored && typeof stored === "object" ? stored : {}) as Partial<AdOptions>) };
}

const onlyFacebook = (list: PlacementId[]) => list.length > 0 && !list.some((p) => p.startsWith("ig_"));

/** What Meta would refuse, said before anything is created; null when all is fine. */
export function metaAdProblem(goal: CampaignGoal, o: AdOptions, t: Targeting, account: { hasInstagram: boolean; leads?: boolean }): string | null {
  if (goal === "leads" && !account.leads) return "Facebook has not allowed request forms yet. Press \"Allow requests\" under this goal, then place the ad again.";
  if (goal === "leads" && t.ageMin < 18) return "Request forms are for people 18 and older.";
  if (goal === "conversions" && !o.pixelId) return "Choose the Meta pixel of your website, or choose the goal \"Visits to my website\".";
  if (goal === "messages" && o.messageTo === "instagram" && !account.hasInstagram) return "No Instagram is linked to this ad account's Page. Choose Messenger.";
  if (goal === "messages" && o.messageTo === "instagram" && onlyFacebook(t.placements)) return "Instagram chats need the ad to appear on Instagram too. Change where the ad appears.";
  if (goal === "calls" && t.ageMin < 18) return "Phone-call ads are for people 18 and older.";
  if (o.resultPrice !== null && goal === "awareness") return "A price limit does not work with \"Be seen by many people\". Remove it or choose another goal.";
  if (o.category !== "NONE") {
    const zips = [...t.places.map((p) => p.q), ...o.excludePlaces].some((q) => /^\d{5}$/.test(q));
    if (t.ageMin !== 18 || t.ageMax !== 65 || t.gender !== "all" || zips || o.excludePlaces.length > 0 || t.radiusMiles < 15) {
      return "For housing, jobs and credit ads Meta requires: ages 18–65+, all genders, a radius of at least 15 miles, no ZIP codes and no excluded places.";
    }
  }
  return null;
}
