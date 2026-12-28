import { tk } from "../i18n";

// Google Business Profile, looked at the way Google and customers do: what is filled in, what is
// missing and why it matters. Only facts read from the profile; no invented scores of position.

export const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
export type Day = (typeof DAYS)[number];
export const DAY_LABEL: Record<Day, string> = {
  MONDAY: tk("Mon"), TUESDAY: tk("Tue"), WEDNESDAY: tk("Wed"), THURSDAY: tk("Thu"), FRIDAY: tk("Fri"), SATURDAY: tk("Sat"), SUNDAY: tk("Sun"),
};

/** Google leaves zeros out: {} is midnight, { hours: 24 } the end of the day. */
export interface GoogleTime {
  hours?: number;
  minutes?: number;
}
export interface Period {
  openDay: string;
  openTime?: GoogleTime;
  closeDay: string;
  closeTime?: GoogleTime;
}

export interface BusinessReview {
  name: string;
  author: string;
  stars: number;
  text: string;
  at: string;
  reply: string | null;
}

export interface BusinessProfile {
  title: string;
  description: string;
  website: string;
  phone: string;
  periods: Period[];
  specialDays: number;
  mainCategory: string;
  moreCategories: number;
  services: number;
  hasPlace: boolean;
  open: boolean;
  mapsUrl: string | null;
  reviewUrl: string | null;
  /** null: Google did not answer this part. */
  photos: number | null;
  videos: number | null;
  lastPostAt: string | null;
  postsKnown: boolean;
  reviews: BusinessReview[] | null;
  rating: number | null;
  reviewCount: number | null;
}

export type CheckState = "good" | "fix" | "unknown";
export interface ProfileCheck {
  id: string;
  state: CheckState;
  title: string;
  why: string;
  vars?: Record<string, string | number>;
  /** Where it is fixed: a part of our page, the library, or Google itself. */
  fix: "details" | "reviews" | "library" | "google";
}

const DAY_MS = 86400_000;
export const MIN_DESCRIPTION = 250;
export const MAX_DESCRIPTION = 750;
const MIN_PHOTOS = 10;
const POST_DAYS = 30;

export function profileChecks(p: BusinessProfile, now = Date.now()): ProfileCheck[] {
  const is = (ok: boolean): CheckState => (ok ? "good" : "fix");
  const waiting = p.reviews?.filter((r) => !r.reply).length ?? 0;
  const postAge = p.lastPostAt ? (now - Date.parse(p.lastPostAt)) / DAY_MS : Infinity;
  return [
    { id: "description", fix: "details", state: is(p.description.length >= MIN_DESCRIPTION), title: tk("Description: {n} of 750 characters"), vars: { n: p.description.length }, why: tk("Say what you do, where and for whom. It is the only place where people read about you in your own words.") },
    { id: "phone", fix: "details", state: is(Boolean(p.phone)), title: tk("Phone number"), why: tk("Puts the Call button on Maps and in search. Without it people call the next company.") },
    { id: "website", fix: "details", state: is(Boolean(p.website)), title: tk("Website"), why: tk("Google reads the site to understand your services, and people check it before they call.") },
    { id: "hours", fix: "details", state: is(p.periods.length > 0), title: tk("Opening hours"), why: tk("People who search right now look for a place that is open, and Google shows them the hours.") },
    { id: "category", fix: "google", state: is(Boolean(p.mainCategory) && p.moreCategories > 0), title: p.mainCategory ? tk("Categories: {main} and {n} more") : tk("Main category is not set"), vars: { main: p.mainCategory, n: p.moreCategories }, why: tk("The category decides in which searches you appear. Add the extra ones that you really do, for example heating besides cooling.") },
    { id: "services", fix: "google", state: is(p.services > 0), title: tk("List of services: {n}"), vars: { n: p.services }, why: tk("Every service is one more search you can be found by.") },
    { id: "place", fix: "google", state: is(p.hasPlace), title: tk("Address or service area"), why: tk("Without it Google does not know near whom to show you.") },
    { id: "photos", fix: "library", state: p.photos === null ? "unknown" : is(p.photos >= MIN_PHOTOS), title: tk("Photos: {n}"), vars: { n: p.photos ?? "?" }, why: tk("People choose with their eyes. Ten or more real photos of your work, the team and the van look more trustworthy than a logo.") },
    { id: "videos", fix: "library", state: p.videos === null ? "unknown" : is(p.videos > 0), title: tk("Videos: {n}"), vars: { n: p.videos ?? "?" }, why: tk("A video of up to 30 seconds shows how you work. People trust what they have seen.") },
    { id: "post", fix: "library", state: !p.postsKnown ? "unknown" : is(postAge <= POST_DAYS), title: tk("A fresh post in the last 30 days"), why: tk("A new post shows that the business is alive. A photo of a finished job with two lines of text is enough.") },
    { id: "reviews", fix: "reviews", state: p.reviews === null ? "unknown" : is(waiting === 0), title: tk("Reviews without an answer: {n}"), vars: { n: p.reviews === null ? "?" : waiting }, why: tk("New customers read your answers, above all to bad reviews. A calm answer often matters more than the review.") },
  ];
}

export interface DayHours {
  day: Day;
  closed: boolean;
  open: string;
  close: string;
}

const two = (n: number) => String(n).padStart(2, "0");
const clock = (x: GoogleTime | undefined) => `${two(x?.hours ?? 0)}:${two(x?.minutes ?? 0)}`;

/**
 * Hours as one line per day; null when the profile has breaks in the day or hours past midnight:
 * our simple form would lose them, so those are changed in Google.
 */
export function simpleHours(periods: Period[]): DayHours[] | null {
  const byDay = new Map<string, Period>();
  for (const p of periods) {
    if (byDay.has(p.openDay) || p.closeDay !== p.openDay) return null;
    byDay.set(p.openDay, p);
  }
  return DAYS.map((day) => {
    const p = byDay.get(day);
    return p ? { day, closed: false, open: clock(p.openTime), close: clock(p.closeTime) } : { day, closed: true, open: "08:00", close: "18:00" };
  });
}

/** The form's lines → Google's periods, or a sentence for the person. */
export function periodsFrom(days: DayHours[]): { ok: true; value: Period[] } | { ok: false; error: string } {
  const out: Period[] = [];
  for (const d of days) {
    if (d.closed) continue;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.open) || !/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/.test(d.close) || d.open >= d.close) return { ok: false, error: "Opening hours: \"from\" must be before \"to\" on every open day." };
    const time = (s: string): GoogleTime => ({ hours: Number(s.slice(0, 2)), minutes: Number(s.slice(3)) });
    out.push({ openDay: d.day, openTime: time(d.open), closeDay: d.day, closeTime: time(d.close) });
  }
  if (out.length === 0) return { ok: false, error: "Leave at least one day open. A temporary closing is set in Google." };
  return { ok: true, value: out };
}
