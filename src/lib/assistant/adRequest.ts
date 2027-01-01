import { isValidDate } from "../dates";
import { AUDIENCE_IDS, isAudienceId, type KitForm } from "../studio/audience";
import { isSearchLanguage } from "../studio/searchAds";

// "I want more AC repair calls in Glendale, $20 a day" → the same form as on "Who do you want to
// reach?". The AI fills in the fields; everything is read again here. Errors are for the AI: it asks
// the person or corrects itself.

export const PREPARE_ADS = "prepare_ads";

/** What the AI gets back and what the chat makes the card from. */
export interface PreparedAds {
  ready: true;
  /** Which prepared ads the card belongs to: a later request replaces them. */
  draft: string;
  daily_budget: number | null;
  last_day: string;
  /** Found before launch, without AI: may waste money. */
  warnings: { text: string; vars?: Record<string, string | number> }[];
}

export interface AdRequest {
  form: KitForm;
  budget: number | null;
  end: string;
}

const str = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().slice(0, max) : "");

export function readAdRequest(raw: unknown, company: { website: string | null; today: string }): { ok: true; value: AdRequest } | { ok: false; error: string } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const no = (error: string) => ({ ok: false as const, error });
  const own = str(o.customers_own_words, 120);
  const audience = isAudienceId(o.customers) ? o.customers : "own";
  if (audience === "own" && own.length < 3) return no(`Say who the customers are: one of ${AUDIENCE_IDS.join(", ")}, or "other" with customers_own_words.`);
  const places = (Array.isArray(o.places) ? o.places : []).map((p) => str(p, 120).replace(/;/g, ",")).filter(Boolean).slice(0, 50);
  if (places.length === 0) return no("The place is not known. Ask the person in which city to show the ad.");
  const offer = str(o.offer, 600);
  if (!offer) return no("Say what is offered in `offer`.");
  const link = str(o.link, 400) || (company.website ?? "").trim();
  if (!link) return no("The company has no website saved. Ask the person for the page the ad should open.");
  let budget: number | null = null;
  if (o.daily_budget !== undefined && o.daily_budget !== null) {
    budget = Math.floor(Number(o.daily_budget));
    if (!(budget >= 1 && budget <= 100000)) return no("daily_budget must be a whole number of at least 1, or left out.");
  }
  const end = str(o.last_day, 10);
  if (end && (!isValidDate(end) || end < company.today)) return no(`last_day must be YYYY-MM-DD, not before ${company.today}, or left out.`);
  const miles = Math.round(Number(o.radius_miles));
  return {
    ok: true,
    value: {
      budget,
      end,
      form: {
        audience, own: audience === "own" ? own : "", what: offer, places: places.join("\n"), radius: String(miles >= 1 && miles <= 50 ? miles : 15), link,
        phone: str(o.phone, 30), goal: o.goal === "traffic" ? "traffic" : "calls", language: isSearchLanguage(o.language) ? o.language : "en",
      },
    },
  };
}

/** The result of the tool kept in the conversation → the card, or null (an error, or something else). */
export function readPrepared(name: string, result: string): PreparedAds | null {
  if (name !== PREPARE_ADS) return null;
  try {
    const r = JSON.parse(result) as Partial<PreparedAds> | null;
    if (r?.ready !== true || typeof r.draft !== "string") return null;
    return {
      ready: true, draft: r.draft, daily_budget: typeof r.daily_budget === "number" ? r.daily_budget : null, last_day: typeof r.last_day === "string" ? r.last_day : "",
      warnings: Array.isArray(r.warnings) ? r.warnings.filter((w) => typeof w?.text === "string") : [],
    };
  } catch {
    return null;
  }
}
