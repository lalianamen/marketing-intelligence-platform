import { cleanKeyword, blocks, LIMITS, type MatchType, type SearchGoal, type SearchPlan } from "./searchAds";
import { fineOf, type SearchFine } from "./searchFine";
import type { Targeting } from "./targeting";

// A search ad that already exists, as the form wants it: to change it or to make a copy.

export interface FilledForm {
  link: string;
  goal: SearchGoal;
  phone: string;
  budget: string;
  /** YYYY-MM-DD or "". */
  end: string;
  where: { area: string; places: string; radius: string; hours: boolean; days: number[]; fromHour: number; toHour: number };
  /** ref: the group in Google; null for a copy. */
  groups: { ref: string | null; name: string; keywords: string; headlines: string; descriptions: string }[];
  match: MatchType;
  negatives: string;
  callouts: string;
  maxClick: string;
  fine: SearchFine;
}

export function fillForm(x: { goal: SearchGoal; plan: SearchPlan; link: string; phone: string | null; budget: number; end: string; targeting: Targeting; refs?: string[] }): FilledForm {
  const { plan, targeting: t } = x;
  return {
    link: x.link,
    goal: x.goal,
    phone: x.phone ?? "",
    budget: String(x.budget),
    end: x.end,
    where: { area: t.area, places: t.places.map((p) => p.q).join("\n"), radius: String(t.radiusMiles), hours: Boolean(t.schedule), days: t.schedule?.days ?? [1, 2, 3, 4, 5], fromHour: t.schedule?.fromHour ?? 8, toHour: t.schedule?.toHour ?? 18 },
    groups: plan.groups.map((g, i) => ({ ref: x.refs?.[i] ?? null, name: g.name, keywords: g.keywords.join("\n"), headlines: g.headlines.join("\n"), descriptions: g.descriptions.join("\n") })),
    match: plan.match,
    negatives: plan.negatives.join("\n"),
    callouts: plan.callouts.join("\n"),
    maxClick: plan.maxClick ? String(plan.maxClick) : "",
    fine: fineOf(plan),
  };
}

/** Searches and phrases the owner switched off by a tip (state.advice): a copy must not bring them back. */
export function withoutSwitchedOff(plan: SearchPlan, advice: unknown): SearchPlan {
  const off = (Array.isArray(advice) ? advice : []).filter((a): a is { kind: string; text: string } => a?.done === "off" && typeof a.text === "string").map((a) => ({ kind: a.kind, text: cleanKeyword(a.text) }));
  const phrases = new Set(off.filter((a) => a.kind === "phrase").map((a) => a.text));
  const groups = plan.groups.map((g) => ({ ...g, keywords: g.keywords.filter((k) => !phrases.has(k)) })).filter((g) => g.keywords.length > 0);
  const kept = groups.length ? groups : plan.groups;
  const all = kept.flatMap((g) => g.keywords);
  // A tip stops one exact search; a stop word stops every search with these words, so never one of the ad's own phrases.
  const stop = off.filter((a) => a.kind === "term" && a.text && !all.some((k) => blocks(a.text, k))).map((a) => a.text);
  return { ...plan, groups: kept, negatives: [...new Set([...plan.negatives, ...stop])].slice(0, LIMITS.negatives) };
}
