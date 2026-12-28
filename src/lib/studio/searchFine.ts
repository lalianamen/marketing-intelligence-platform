import { tk } from "../i18n";
import type { Named } from "./adOptions";

// The finer settings of a Google Search ad: who sees it, on what, and where it must not appear.
// Everything has a safe default, so the form works without opening them. Google Search knows people
// only in these groups (age, gender, household income) and takes them as "everyone except…".

export const AGE_GROUPS = {
  "18_24": "18–24",
  "25_34": "25–34",
  "35_44": "35–44",
  "45_54": "45–54",
  "55_64": "55–64",
  "65_UP": "65+",
} as const;
export type AgeGroup = keyof typeof AGE_GROUPS;
export const AGE_GROUP_IDS = Object.keys(AGE_GROUPS) as AgeGroup[];

/** Household income compared with other homes of the area, as Google groups it. */
export const INCOME_GROUPS = {
  "90_UP": tk("Top 10%"),
  "80_90": tk("11–20%"),
  "70_80": tk("21–30%"),
  "60_70": tk("31–40%"),
  "50_60": tk("41–50%"),
  "0_50": tk("Lower 50%"),
} as const;
export type IncomeGroup = keyof typeof INCOME_GROUPS;
export const INCOME_GROUP_IDS = Object.keys(INCOME_GROUPS) as IncomeGroup[];

export interface SearchFine {
  /** Groups that see the ad; all of them = no limit. */
  ages: AgeGroup[];
  incomes: IncomeGroup[];
  gender: "all" | "male" | "female";
  /** Also people whose age, gender or income Google does not know (there are many). */
  unknown: boolean;
  devices: "all" | "mobile" | "desktop";
  /** Google's lists of people; not empty = only they see the ad. */
  interests: Named[];
  /** Typed places where the ad is not shown. */
  exclude: string[];
  /** Also people elsewhere who search for the place ("ac repair glendale" typed in Texas). */
  fromAfar: boolean;
  /** Search on Google's partner sites too. */
  partners: boolean;
  /** Average price of one sign-up or sale to aim for (only that goal); null = Google decides. */
  resultPrice: number | null;
}

export const FINE_LIMITS = { interests: 20, exclude: 30, placeChars: 80 } as const;

export const DEFAULT_FINE: SearchFine = {
  ages: AGE_GROUP_IDS,
  incomes: INCOME_GROUP_IDS,
  gender: "all",
  unknown: true,
  devices: "all",
  interests: [],
  exclude: [],
  fromAfar: false,
  partners: false,
  resultPrice: null,
};

const pick = <T extends string>(all: T[], v: unknown): T[] => (Array.isArray(v) ? all.filter((x) => v.includes(x)) : all);

/** Reads the form (or a stored plan). Returns the settings or a sentence for the person. */
export function readFine(raw: unknown): { ok: true; value: SearchFine } | { ok: false; text: string } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ages = pick(AGE_GROUP_IDS, o.ages);
  if (ages.length === 0) return { ok: false, text: tk("Tick at least one age group.") };
  const incomes = pick(INCOME_GROUP_IDS, o.incomes);
  if (incomes.length === 0) return { ok: false, text: tk("Tick at least one income group.") };
  const typed = Array.isArray(o.exclude) ? o.exclude.map(String) : String(o.exclude ?? "").split(/[\n;]+/);
  const exclude = [...new Set(typed.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (exclude.length > FINE_LIMITS.exclude) return { ok: false, text: tk("At most 30 places where the ad is not shown.") };
  if (exclude.some((p) => p.length > FINE_LIMITS.placeChars)) return { ok: false, text: tk("A place name is too long.") };
  const interests = (Array.isArray(o.interests) ? o.interests : [])
    .filter((i): i is Named => /^\d{1,30}$/.test(String((i as Named | null)?.id ?? "")))
    .map((i) => ({ id: String(i.id), name: String(i.name ?? "").slice(0, 200) }));
  if (interests.length > FINE_LIMITS.interests) return { ok: false, text: tk("At most 20 interests.") };
  const price = Number(String(o.resultPrice ?? "").replace(",", "."));
  if (!(price >= 0 && price <= 10_000)) return { ok: false, text: tk("The price of one sign-up or sale does not look right.") };
  return {
    ok: true,
    value: {
      ages,
      incomes,
      gender: o.gender === "male" || o.gender === "female" ? o.gender : "all",
      unknown: o.unknown !== false,
      devices: o.devices === "mobile" || o.devices === "desktop" ? o.devices : "all",
      interests,
      exclude,
      fromAfar: o.fromAfar === true,
      partners: o.partners === true,
      resultPrice: price > 0 ? Math.round(price * 100) / 100 : null,
    },
  };
}

/** Settings of a stored plan; plans saved before these settings existed have none. */
export function fineOf(plan: { fine?: SearchFine }): SearchFine {
  const r = readFine(plan.fine);
  return r.ok ? r.value : DEFAULT_FINE;
}

/** What each group of words must not be shown to, as Google's criteria. */
export function excludedPeople(f: SearchFine): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const cut = (field: string, off: string[], undetermined: string) => {
    if (off.length === 0) return;
    for (const type of f.unknown ? off : [...off, undetermined]) out.push({ [field]: { type } });
  };
  cut("ageRange", AGE_GROUP_IDS.filter((a) => !f.ages.includes(a)).map((a) => `AGE_RANGE_${a}`), "AGE_RANGE_UNDETERMINED");
  cut("incomeRange", INCOME_GROUP_IDS.filter((a) => !f.incomes.includes(a)).map((a) => `INCOME_RANGE_${a}`), "INCOME_RANGE_UNDETERMINED");
  cut("gender", f.gender === "all" ? [] : [f.gender === "male" ? "FEMALE" : "MALE"], "UNDETERMINED");
  return out;
}

/** Does anything narrow the people by age, gender or income? */
export const narrowsPeople = (f: SearchFine) => excludedPeople(f).length > 0;
