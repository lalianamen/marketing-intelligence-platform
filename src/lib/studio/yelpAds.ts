import { tk } from "../i18n";
import { placementKey } from "./fileResults";

// Yelp ads (pay per click on Yelp). Shared by the server and the pages (no server code here).
//
// Yelp lets only its partners create ads through its Ads API. So a plan made here works in two ways:
//   guided : the platform fills everything in, the person opens Yelp Ads, copies the values in and
//            presses Start there; here they mark it as started, and visits and sales are counted.
//   api    : the company got Ads API logins from Yelp (a Yelp Solutions Engineer issues them). Then the
//            platform starts and ends the ad itself. Yelp cannot make an ad switched off: it starts
//            spending from the start day, so the page asks for a yes first.

export const YELP_MIN_BUDGET_CENTS = 2500; // Yelp's own minimum: $25 a month.
export const YELP_MAX_BUDGET_CENTS = 10_000_000;
export const YELP_TEXT_MIN = 15;
export const YELP_TEXT_MAX = 1500;
export const YELP_MAX_PLACES = 500;
export const YELP_ADS_URL = "https://biz.yelp.com/ads";

export type YelpGoal = "DEFAULT" | "CALLS" | "WEBSITE_CLICKS";
export const YELP_GOALS: { id: YelpGoal; label: string; hint: string }[] = [
  { id: "CALLS", label: tk("More calls"), hint: tk("Yelp shows the ad to people who tend to call. Good for repairs and urgent jobs.") },
  { id: "DEFAULT", label: tk("More visits to your Yelp page"), hint: tk("Yelp's usual choice: people open your page, read reviews, then call or write.") },
  { id: "WEBSITE_CLICKS", label: tk("More visits to your website"), hint: tk("Yelp shows the ad to people who tend to open websites. The platform then sees who bought.") },
];

export type YelpPlanStatus = "draft" | "started" | "creating" | "active" | "ending" | "ended" | "failed";

export interface YelpPlanForm {
  budgetCents: number;
  goal: YelpGoal;
  /** Miles around the business (1–60), or null when places are listed. */
  radius: number | null;
  /** ZIP codes, cities, neighborhoods or counties in the US. */
  places: string[];
  openingHours: boolean;
  text: string;
  endsOn: string | null;
}

export interface YelpPlan extends YelpPlanForm {
  id: string;
  status: YelpPlanStatus;
  mode: "guided" | "api";
  programId: string | null;
  problem: string | null;
  startedOn: string | null;
  createdAt: string;
}

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

export function readPlanForm(raw: Record<string, string>, today: string): Read<YelpPlanForm> {
  const dollars = Number(String(raw.budget ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isFinite(dollars) || dollars <= 0) return { ok: false, error: tk("Write the budget for a month in dollars, for example 300.") };
  const budgetCents = Math.round(dollars * 100);
  if (budgetCents < YELP_MIN_BUDGET_CENTS) return { ok: false, error: tk("Yelp's smallest budget is $25 a month.") };
  if (budgetCents > YELP_MAX_BUDGET_CENTS) return { ok: false, error: tk("This budget is too large. Check the number.") };
  const goal = YELP_GOALS.some((g) => g.id === raw.goal) ? (raw.goal as YelpGoal) : "DEFAULT";
  const places = [...new Set(String(raw.places ?? "").split(/[\n;]+/).map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean))];
  if (places.length > YELP_MAX_PLACES) return { ok: false, error: tk("Yelp takes at most 500 places. Use fewer, or a radius instead.") };
  if (places.some((p) => p.length > 100)) return { ok: false, error: tk("One of the places is too long. Write one ZIP code or city per line.") };
  let radius: number | null = null;
  if (places.length === 0) {
    radius = Math.round(Number(raw.radius ?? 15));
    if (!Number.isFinite(radius) || radius < 1 || radius > 60) return { ok: false, error: tk("The radius must be from 1 to 60 miles.") };
  }
  const text = String(raw.text ?? "").trim().replace(/\s+/g, " ");
  if (text && (text.length < YELP_TEXT_MIN || text.length > YELP_TEXT_MAX)) return { ok: false, error: tk("The ad text must be from 15 to 1500 characters.") };
  if (/(https?:\/\/|www\.)\S+/i.test(text)) return { ok: false, error: tk("Yelp does not allow web addresses in the ad text.") };
  const endsOn = /^\d{4}-\d{2}-\d{2}$/.test(raw.ends ?? "") ? raw.ends! : null;
  if (endsOn && endsOn <= today) return { ok: false, error: tk("The last day must be after today.") };
  return { ok: true, value: { budgetCents, goal, radius, places, openingHours: raw.hours === "on" || raw.hours === "1", text, endsOn } };
}

/** The tag Yelp puts on website clicks from this ad, so visits and sales find the ad. */
export const yelpTag = (planId: string) => `yl-${placementKey(planId)}`;
export const yelpTracking = (planId: string) => `utm_source=yelp&utm_medium=cpc&utm_campaign=yelp_ads&utm_content=${yelpTag(planId)}`;

/** The company's website with the tag, for the website field of the Yelp page (guided way). */
export function yelpWebsite(website: string | null | undefined, planId: string): string | null {
  if (!website) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
  } catch {
    return null;
  }
  for (const [k, v] of new URLSearchParams(yelpTracking(planId))) u.searchParams.set(k, v);
  return u.toString();
}

/** A first ad text from what the platform knows; the person changes it. Empty when nothing fits. */
export function suggestYelpText(company: string, what: string | null, city: string | null): string {
  const name = company.trim();
  if (!name) return "";
  const doing = what?.trim() ? what.trim() : null;
  const where = city?.trim() ? ` in ${city.trim()}` : "";
  const s = doing ? `${name}: ${doing}${where}. Fast replies and clear prices. Call us today.` : `${name}${where}. Fast replies and clear prices. Call us today.`;
  return s.slice(0, YELP_TEXT_MAX);
}

/** Settings of the ad on Yelp (Program Feature API). Set after Yelp has created the ad. */
export function yelpFeatures(plan: YelpPlanForm & { id: string }, businessId: string): Record<string, unknown> {
  const tracking = yelpTracking(plan.id);
  const f: Record<string, unknown> = {
    AD_GOAL: { ad_goal: plan.goal },
    AD_SCHEDULING: { uses_opening_hours: plan.openingHours },
    LINK_TRACKING: { website: tracking, menu: null, call_to_action: tracking },
  };
  if (plan.places.length > 0) f.CUSTOM_LOCATION_TARGETING = { businesses: [{ business_id: businessId, locations: plan.places }] };
  else if (plan.radius) f.CUSTOM_RADIUS_TARGETING = { custom_radius: plan.radius };
  if (plan.text) f.CUSTOM_AD_TEXT = { custom_text: plan.text };
  return f;
}

/** Yelp's error codes in plain words. */
export const YELP_ADS_ERRORS: Record<string, string> = {
  INVALID_OR_MISSING_KEY: tk("Yelp did not accept the Ads API login. Check the login and password from Yelp."),
  UNAUTHORIZED: tk("Yelp did not accept the Ads API login. Check the login and password from Yelp."),
  CONFLICTS_WITH_ANOTHER_ACTIVE_PROGRAM: tk("This business already has a Yelp ad running. End it in Yelp Ads first, or change that one."),
  CANNOT_ADD_PROGRAM_IN_PAST: tk("The start day is in the past. Try again."),
  BUSINESS_RESTRICTED_FROM_ADVERTISING: tk("Yelp does not allow ads for this business. Yelp support can tell why."),
  UNSUPPORTED_CATEGORIES: tk("Yelp does not sell ads for this business's categories."),
  NO_CATEGORIES: tk("The Yelp page has no categories. Add them on biz.yelp.com and try again."),
  BID_TOO_HIGH_FOR_BUDGET: tk("The budget is too small for this area. Raise the budget."),
  BUSINESS_NOT_ACTIVE: tk("The Yelp page is closed or not active."),
  INVALID_BUSINESS: tk("Yelp did not find this business. Check the Yelp page link."),
};

export const yelpAdsProblem = (code: string | null | undefined, message?: string | null) =>
  (code && YELP_ADS_ERRORS[code]) ?? (message ? `Yelp: ${message.slice(0, 200)}` : tk("Yelp did not create the ad. Try again later."));

/** What Yelp's job status says: still working, done (with the ad's id), or refused (with why). */
export type YelpJob = { state: "working" } | { state: "done"; programId: string | null } | { state: "refused"; code: string | null; message: string | null };

export function readYelpJob(body: unknown): YelpJob {
  const j = (body ?? {}) as { status?: string; business_results?: unknown[] };
  const status = String(j.status ?? "").toUpperCase();
  if (status !== "COMPLETED" && status !== "REJECTED") return { state: "working" };
  let programId: string | null = null;
  const errors: { code: string | null; message: string | null }[] = [];
  const walk = (v: unknown, key: string) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, key));
    const o = v as Record<string, unknown>;
    if (key === "program_id" && typeof o.requested_value === "string") programId = o.requested_value;
    const e = o.error as { code?: unknown; message?: unknown } | undefined;
    if (e && typeof e === "object" && e.code !== "PARENT_WAS_REJECTED") errors.push({ code: typeof e.code === "string" ? e.code : null, message: typeof e.message === "string" ? e.message : null });
    for (const [k, x] of Object.entries(o)) if (k !== "error") walk(x, k);
  };
  walk(j.business_results, "");
  if (status === "REJECTED" || (errors.length > 0 && !programId)) return { state: "refused", code: errors[0]?.code ?? null, message: errors[0]?.message ?? null };
  return { state: "done", programId };
}

export const STATUS_LABEL: Record<YelpPlanStatus, string> = {
  draft: tk("Ready to start"),
  started: tk("Started in Yelp Ads"),
  creating: tk("Yelp is creating it…"),
  active: tk("Running on Yelp"),
  ending: tk("Yelp is ending it…"),
  ended: tk("Ended"),
  failed: tk("Not created"),
};
