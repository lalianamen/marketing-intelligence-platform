import { DEFAULT_TARGETING, type BudgetType, type Targeting } from "./targeting";
import { adOptionsFromStored, DEFAULT_AD_OPTIONS, type AdOptions } from "./adOptions";
import type { CampaignGoal } from "./platforms";

/**
 * Field names of the Place form. Ad settings are per ad account and per variant
 * ("v.<account>.<n>.<field>"); a channel's own post settings are "opt.<account>.<field>".
 */
export const vName = (account: string, i: number, field: string) => `v.${account}.${i}.${field}`;
export const optName = (account: string, field: string) => `opt.${account}.${field}`;

/** The variant numbers sent for one ad account, in order. */
export function variantIndexes(keys: Iterable<string>, account: string): number[] {
  const out = new Set<number>();
  const prefix = `v.${account}.`;
  for (const k of keys) {
    if (!k.startsWith(prefix)) continue;
    const n = Number(k.slice(prefix.length).split(".")[0]);
    if (Number.isInteger(n) && n >= 0 && n < 20) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/** One channel's gear fields as sent by the form. */
export function optionsFromForm(form: { getAll(name: string): FormDataEntryValue[] }, keys: Iterable<string>, account: string): Record<string, unknown> {
  const prefix = `opt.${account}.`;
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = String(form.getAll(k)[0] ?? "");
  return out;
}

/** What an ad account's saved defaults prefill in a new variant. */
export interface AdDefaults {
  goal: CampaignGoal;
  budget: string;
  budgetType: BudgetType;
  targeting: Targeting;
  /** Meta only. */
  options: AdOptions;
}

export const DEFAULT_AD: AdDefaults = { goal: "traffic", budget: "", budgetType: "daily", targeting: DEFAULT_TARGETING, options: DEFAULT_AD_OPTIONS };

/** packGoal: the goal the company's business pack starts new ads with, when nothing was saved. */
export function adDefaultsFrom(stored: unknown, packGoal?: CampaignGoal): AdDefaults {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<AdDefaults>;
  return {
    goal: s.goal ?? packGoal ?? DEFAULT_AD.goal,
    budget: typeof s.budget === "string" ? s.budget : DEFAULT_AD.budget,
    budgetType: s.budgetType === "total" ? "total" : "daily",
    targeting: { ...DEFAULT_TARGETING, ...(s.targeting ?? {}) },
    options: adOptionsFromStored(s.options),
  };
}

/** Ad defaults with one typed place (a city, state or ZIP) instead of the saved area. */
export function withPlace(d: AdDefaults, where: string): AdDefaults {
  const q = where.trim();
  if (!q) return d;
  return { ...d, targeting: { ...d.targeting, area: "custom", places: [{ q }] } };
}
