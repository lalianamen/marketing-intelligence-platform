import { tk } from "../i18n";
import { US_STATES } from "../studio/usStates";
import { cleanKeyword, type SearchGoal, type SearchLanguage } from "../studio/searchAds";
import { isKind, isLocalKind, kindOf, type KindId } from "./kinds";

// What the new owner confirms on /app/start, shared by the page and the server.

export const MAX_SERVICES = 4;
export const MAX_PLACES_START = 15;
export const RADII = ["5", "10", "15", "25", "50"];

export interface StartFacts {
  name: string;
  /** "" = no website: the ad opens the company's own request page on the platform. */
  website: string;
  kind: KindId;
  services: string[];
  /** "Glendale, CA", "California". */
  places: string[];
  radius: string;
  phone: string;
  /** Places Google does not know, left out when the ad was made. */
  unknown?: string[];
}

/** What was found on the site, before the person looked at it. */
export interface Found {
  facts: StartFacts;
  /** The site opened and could be read. */
  read: boolean;
  /** An AI of the person looked at it too. */
  ai: boolean;
}

export const emptyFacts = (website = ""): StartFacts => ({ name: "", website, kind: "local_other", services: [], places: [], radius: "15", phone: "" });

const one = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const list = (v: unknown, n: number, max: number): string[] => {
  const all = (Array.isArray(v) ? v : []).map((x) => one(x, max)).filter(Boolean);
  return all.filter((x, i) => all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, n);
};

/** Pages on other people's sites: an ad must open the business's own page. */
export const isProfilePage = (website: string) => /^(https?:\/\/)?([\w-]+\.)*(facebook|instagram|yelp|tiktok|youtube|linkedin|x|twitter|nextdoor|thumbtack|angi|t|google)\.(com|me)([/?#]|$)/i.test(website.trim());

/** US numbers only: Google's call button takes no others. */
export function usPhone(raw: string): string | null {
  const d = raw.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return /^[2-9]\d{9}$/.test(d) ? d : null;
}
export const showUsPhone = (raw: string): string => {
  const d = usPhone(raw);
  return d ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : raw;
};

/** Reads the form again on the server. Everything that could stop the ad is said here, before a company is made. */
export function readFacts(raw: unknown, hasAi: boolean): { ok: true; value: StartFacts } | { ok: false; error: string } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const no = (error: string) => ({ ok: false as const, error });
  const name = one(o.name, 160);
  if (!name) return no(tk("Write the name of your business."));
  if (!isKind(o.kind)) return no(tk("Choose what your business does."));
  const services = list(o.services, MAX_SERVICES, 60);
  if (services.length === 0) return no(tk("Choose at least one service to advertise."));
  // Without AI the words go into English ads as they are.
  if (!hasAi && services.some((x) => /[^\x20-\x7E’]/.test(x))) return no(tk("Write your own services in English: customers see them in the ad, for example: AC repair."));
  if (services.some((x) => !cleanKeyword(x) || cleanKeyword(x).split(" ").length > 6)) return no(tk("Write each service in a few words, for example: AC repair."));
  const places = list(o.places, MAX_PLACES_START, 80);
  if (places.length === 0) return no(tk("Add at least one city where your customers are."));
  const website = one(o.website, 300);
  if (website && isProfilePage(website)) return no(tk("This is a page on someone else's site. Leave the address empty: the ad will open your own request page."));
  if (website && !/^(https?:\/\/)?[\w.-]+\.[a-z]{2,}([/?#].*)?$/i.test(website)) return no(tk("Website does not look like a web address."));
  const phone = one(o.phone, 30);
  if (phone && !usPhone(phone)) return no(tk("The phone does not look right. Example: +1 213 555 0100."));
  return { ok: true, value: { name, website, kind: o.kind, services, places, radius: RADII.includes(String(o.radius)) ? String(o.radius) : "15", phone: phone ? showUsPhone(phone) : "" } };
}

/** Calls for a local business with a phone, else visits to the page. */
export const goalOf = (f: Pick<StartFacts, "kind" | "phone">): Extract<SearchGoal, "calls" | "traffic"> => (isLocalKind(f.kind) && usPhone(f.phone) ? "calls" : "traffic");
export const START_LANGUAGE: SearchLanguage = "en";
export const tradeOf = (f: Pick<StartFacts, "kind">) => kindOf(f.kind).trade;

/** Most of each state's people live in this time zone. */
const TZ: Record<string, string> = {
  "America/Los_Angeles": "CA WA OR NV", "America/Denver": "CO UT NM WY MT ID", "America/Phoenix": "AZ", "America/Chicago": "TX IL MN WI MO IA KS NE OK AR LA MS AL TN ND SD",
  "America/Anchorage": "AK", "Pacific/Honolulu": "HI",
};
export function timezoneOf(places: string[]): string {
  const last = places.map((p) => p.split(",").at(-1)!.trim().replace(/\s+\d{5}$/, ""));
  for (const s of last) {
    const code = US_STATES[s.toUpperCase()] ? s.toUpperCase() : Object.keys(US_STATES).find((k) => US_STATES[k]!.toLowerCase() === s.toLowerCase());
    if (code) return Object.keys(TZ).find((z) => TZ[z]!.split(" ").includes(code)) ?? "America/New_York";
  }
  return "America/Los_Angeles";
}

export const BUDGETS = [10, 20, 40] as const;

export type StartStep = "ad" | "connect" | "create" | "check" | "on";
/** Where the launch stands, from what is really there. */
export function startStep(x: { draft: boolean; account: boolean; campaign: string | null }): StartStep {
  if (x.campaign === "active" || x.campaign === "ended") return "on";
  if (x.campaign) return "check";
  if (!x.draft) return "ad";
  return x.account ? "create" : "connect";
}
