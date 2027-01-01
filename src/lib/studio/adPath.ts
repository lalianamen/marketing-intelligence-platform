import { tk } from "../i18n";
import { fmtMoney } from "../format";
import { LIMITS, cleanKeyword } from "./searchAds";
import type { SalesSource } from "./fileResults";

// The road of every ad from money spent to money received, and advice with a button.
// Pure rules, shared by the page, the weekly summary and the tests (no server code here).
//
// null everywhere means "nobody can tell us this", never zero. Advice is given only when the site
// really reports about this ad: a lost tag must not look like "no sign-ups".

export interface AdStep {
  /** The company's own name of a funnel stage ("Free test"). */
  label: string;
  count: number;
  /** Stands after the sign-up (trial, checkout), not before it. */
  after: boolean;
}

export interface AdPath {
  /** id in studio_campaigns. */
  campaign: string;
  name: string;
  platform: string;
  currency: string | null;
  spend: number | null;
  clicks: number | null;
  visits: number | null;
  steps: AdStep[];
  signups: number | null;
  /** payments: sign-ups in the company's own app; ga4: everything GA4 counts as an action. */
  from: SalesSource;
  buyers: number | null;
  revenue: number | null;
  revenueCurrency: string | null;
}

/** What a person typed (term) or a phrase of the ad (phrase), with what it cost. */
export interface WordRow {
  kind: "term" | "phrase";
  text: string;
  /** For a term: the phrase of the ad Google showed it for. */
  phrase: string;
  clicks: number;
  spend: number;
  /** Sign-ups and other actions it brought; null: not known. */
  results: number | null;
}

/** What the person has already decided; kept in studio_campaigns.state.advice. */
export interface Decision {
  kind: AdviceKind;
  text: string;
  /** Google's names of what was added or paused, to undo it. */
  ref: string[];
  done: "off" | "keep";
  /** YYYY-MM-DD */
  at: string;
}

export type AdviceKind = "term" | "phrase" | "ad" | "count_words";

export interface Advice {
  kind: AdviceKind;
  campaign: string;
  name: string;
  platform: string;
  /** The word it is about ("" for the whole ad). */
  subject: string;
  /** English text for t(), with {vars}. */
  text: string;
  vars: Record<string, string>;
  /** Few clicks yet: the person judges by the meaning of the words. */
  early: boolean;
  spend: number;
  href: string;
}

export interface AdForAdvice {
  path: AdPath;
  status: string;
  budget: number;
  budgetType: "daily" | "total";
  search: boolean;
  /** The days the words are counted for. */
  since: string;
  words: WordRow[];
  /** Phrases still switched on: the last one is never advised to be switched off. */
  phrasesOn: number;
  /** Since when the links say which phrase brought the person; null: they do not. */
  wordsFrom: string | null;
  /** GA4 is connected, so counting by phrase would be seen. */
  canCountWords: boolean;
  decisions: Decision[];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const decided = (list: Decision[], kind: AdviceKind, text: string) => list.some((d) => d.kind === kind && same(d.text, text));

/** The site answers about this ad: at least one person from it was seen there. */
export const isSeen = (p: AdPath) => (p.visits ?? 0) > 0 || (p.signups ?? 0) > 0 || (p.buyers ?? 0) > 0 || p.steps.some((s) => s.count > 0);

/** The whole ad has brought nobody: then none of its words has either. Unknown is not "nobody". */
export const broughtNobody = (p: AdPath) => isSeen(p) && p.signups === 0 && (p.buyers ?? 0) === 0;

/** Can Google take it as a "do not show for this" word? */
export const canExclude = (text: string) => {
  const s = cleanKeyword(text);
  return s.length > 0 && s.length <= LIMITS.keywordChars && s.split(" ").length <= LIMITS.keywordWords;
};

/** Money that says something in this ad: one day of its budget. */
const oneDay = (ad: Pick<AdForAdvice, "budget" | "budgetType">) => (ad.budgetType === "total" ? ad.budget / 5 : ad.budget);

const ENOUGH = { term: { clicks: 8, days: 1 }, phrase: { clicks: 15, days: 2 }, ad: { clicks: 50, days: 5 } } as const;
/** Under this many clicks "nobody signed up" can still be chance. */
const SURE_CLICKS = 30;

export const AD_PAGE: Record<string, string> = { google_ads: "/app/search-ads", microsoft_ads: "/app/search-ads?on=bing" };

/** Advice about one ad, the most money first. */
export function adviceFor(ad: AdForAdvice): Advice[] {
  const { path } = ad;
  if (ad.status !== "active") return [];
  const day = oneDay(ad);
  const money = (n: number) => fmtMoney(n, path.currency);
  const base = { campaign: path.campaign, name: path.name, platform: path.platform, href: ad.search ? (AD_PAGE[path.platform] ?? "/app/studio") : "/app/studio" };
  const out: Advice[] = [];

  if (broughtNobody(path) && path.spend !== null && (path.clicks ?? 0) >= ENOUGH.ad.clicks && path.spend >= ENOUGH.ad.days * day && !decided(ad.decisions, "ad", "")) {
    out.push({ ...base, kind: "ad", subject: "", early: false, spend: path.spend, text: tk("The ad “{name}” has spent {money} for {clicks} clicks and nobody signed up or paid. Switch it off?"), vars: { name: path.name, money: money(path.spend), clicks: String(path.clicks) } });
  }

  const wasted = (w: WordRow) => w.results === 0 && w.clicks >= ENOUGH[w.kind].clicks && w.spend >= ENOUGH[w.kind].days * day && !decided(ad.decisions, w.kind, w.text);
  const byMoney = (a: { spend: number }, b: { spend: number }) => b.spend - a.spend;
  const terms = ad.words.filter((w) => w.kind === "term" && canExclude(w.text) && wasted(w)).sort(byMoney);
  // A phrase is blamed only when its money is not already explained by one search inside it.
  const phrases = ad.phrasesOn > 1 ? ad.words.filter((w) => w.kind === "phrase" && wasted(w) && !terms.some((x) => same(x.phrase, w.text))).sort(byMoney).slice(0, ad.phrasesOn - 1) : [];
  for (const w of [...terms, ...phrases].sort(byMoney)) {
    out.push({
      ...base, kind: w.kind, subject: w.text, spend: w.spend, early: w.clicks < SURE_CLICKS,
      text: w.kind === "term" ? tk("People searched “{text}”: {money} spent for {clicks} clicks since {since}, nobody signed up. Stop showing the ad for it?") : tk("Your phrase “{text}”: {money} spent for {clicks} clicks since {since}, nobody signed up. Switch it off?"),
      vars: { text: w.text, money: money(w.spend), clicks: String(w.clicks), since: ad.since },
    });
  }

  if (ad.search && path.platform === "google_ads" && ad.wordsFrom === null && ad.canCountWords && (path.signups ?? 0) + (path.buyers ?? 0) > 0 && !decided(ad.decisions, "count_words", "")) {
    out.push({ ...base, kind: "count_words", subject: "", early: false, spend: 0, text: tk("The ad “{name}” brings sign-ups, but it is not visible from which phrase. Start counting by phrase? Then the platform can tell which words waste money."), vars: { name: path.name } });
  }
  return out;
}

const RANK: Record<AdviceKind, number> = { ad: 0, term: 1, phrase: 1, count_words: 2 };
export const sortAdvice = (list: Advice[]) => [...list].sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.spend - a.spend);

/** What each word brought. leads: GA4's actions per phrase, null when GA4 cannot tell. */
export function wordResults(words: Omit<WordRow, "results">[], path: AdPath, leads: Record<string, number> | null): WordRow[] {
  if (broughtNobody(path)) return words.map((w) => ({ ...w, results: 0 }));
  // GA4 knows of no action at all although the ad has sign-ups: it does not count them, so it cannot judge.
  if (!leads || !Object.values(leads).some((n) => n > 0)) return words.map((w) => ({ ...w, results: null }));
  const got = new Map(Object.entries(leads).map(([k, n]) => [k.trim().toLowerCase(), n]));
  return words.map((w) => {
    const n = got.get(w.phrase.trim().toLowerCase()) ?? 0;
    // A phrase that brought somebody: which of the searches inside it did is not known.
    return { ...w, results: w.kind === "phrase" || n === 0 ? n : null };
  });
}

export function readDecisions(v: unknown): Decision[] {
  if (!Array.isArray(v)) return [];
  return v.filter((d): d is Decision => Boolean(d) && typeof d === "object" && typeof (d as Decision).text === "string" && ["off", "keep"].includes((d as Decision).done) && ["term", "phrase", "ad", "count_words"].includes((d as Decision).kind)).map((d) => ({ ...d, ref: Array.isArray(d.ref) ? d.ref.map(String) : [], at: String(d.at ?? "") }));
}
