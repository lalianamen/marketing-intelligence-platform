import { addDays, localDate, zonedTimeToUtc } from "./dates";
import { fmtInt, fmtMoney } from "./format";
import { type Locale, INTL_TAG, makeT, type TFunction, tk, type Vars } from "./i18n";
import { CHANNELS } from "./journey";
import type { Advice } from "./studio/adPath";
import type { TabKey } from "./tabs";

// "Results of the week": what was spent, what it brought and ONE thing to do next (no server code here).
// The same facts and the same words go to the page, the phone notification and the e-mail.

export const SEND_AT = "09:00";

/** Monday to Sunday of the last full week. */
export function lastWeek(today: string): { from: string; to: string } {
  const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const monday = addDays(today, -sinceMonday);
  return { from: addDays(monday, -7), to: addDays(monday, -1) };
}

/** The next Monday 9:00 in the company's time zone, always later than `now`. */
export function nextSend(now: Date, timeZone: string): Date {
  const thisMonday = addDays(lastWeek(localDate(now, timeZone)).to, 1);
  const at = zonedTimeToUtc(thisMonday, SEND_AT, timeZone);
  return at > now ? at : zonedTimeToUtc(addDays(thisMonday, 7), SEND_AT, timeZone);
}

/** A number of the week and of the week before; null: nobody can tell (no such source), not zero. */
export interface Pair {
  now: number | null;
  before: number | null;
}

export interface AdLine {
  channel: string;
  spend: number;
  /** null: visits by channel are not collected. */
  visits: number | null;
  actions: number;
  buyers: number;
  revenue: number;
  /** null: the two amounts are in different currencies. */
  profit: number | null;
}

export interface WeekFacts {
  from: string;
  to: string;
  businessType: string;
  /** Money spent on ads. */
  spend: Pair;
  spendCurrency: string | null;
  /** The whole business, not only the ads. */
  revenue: Pair;
  currency: string | null;
  sales: Pair;
  leads: Pair;
  visits: Pair;
  /** What the ads brought; null: no source can tell. */
  ads: AdLine[] | null;
  /** The free channel that brought most visits. */
  bestFree: { channel: string; visits: number } | null;
  /** Sources that stopped updating. */
  broken: { id: string; name: string }[];
  /** The company's payments did not answer: buyers from ads are not known this time. */
  paymentsFailed: boolean;
  sample: boolean;
}

/** One thing to do. Texts are English keys with values, so each person reads them in their language. */
export interface WeekAction {
  title: string;
  why: string;
  vars: Vars;
  /** Values of `vars` that are texts to translate themselves (channel names). */
  translate?: string[];
  button: string;
  href: string;
  tab: TabKey;
  /** Nothing is wrong: a tip for a quiet day, not something that waits for the person. */
  calm?: true;
}

export const hasNumbers = (f: WeekFacts): boolean => [f.spend, f.revenue, f.sales, f.leads, f.visits].some((p) => p.now !== null);

/** Fewer visits from an ad than this say nothing about the ad yet. */
const ENOUGH_VISITS = 30;
const ENOUGH_SPEND = 10;
const SEARCH_ADS: string[] = [CHANNELS.googleAds, CHANNELS.msAds];

/** Jobs are closed by phone: a purchase never shows on the website, so "0 purchases" would be a false zero. */
export const byPhone = (type: string) => type === "local_service" || type === "b2b_leads";

const ADVICE_TITLE: Record<Advice["kind"], string> = {
  ad: tk("Switch off the ad “{name}”?"),
  term: tk("Stop showing the ad for “{text}”?"),
  phrase: tk("Switch off the phrase “{text}”?"),
  count_words: tk("Start counting sign-ups by phrase"),
};
const fromAdvice = (a: Advice): WeekAction => ({ title: ADVICE_TITLE[a.kind], why: a.text, vars: { name: a.name, ...a.vars }, button: tk("Open the ads"), href: a.href, tab: "studio" });

/**
 * The most important thing first; the first rule that fits wins. advice: the first advice of the ads
 * themselves (lib/studio/adPath.ts). It knows the exact word or ad, so it goes before the general rules.
 */
export function chooseAction(f: WeekFacts, advice: Advice | null = null): WeekAction {
  const broken = f.broken[0];
  if (broken) {
    return {
      title: tk("Check the connection with {source}"),
      why: tk("{source} stopped sending numbers, so these results may be incomplete."),
      vars: { source: broken.name },
      button: tk("Open the connector"),
      href: `/app/connections/${broken.id}`,
      tab: "connections",
    };
  }
  if (advice && advice.kind !== "count_words") return fromAdvice(advice);
  if (!hasNumbers(f)) {
    return {
      title: tk("Connect your ads and your website"),
      why: tk("There is nothing to count yet. Once they are connected, the results come by themselves."),
      vars: {},
      button: tk("Connect"),
      href: "/app/connections",
      tab: "connections",
    };
  }

  const paid = (f.ads ?? []).filter((a) => a.spend > 0).sort((a, b) => b.spend - a.spend);
  const where = (a: AdLine): Pick<WeekAction, "href" | "tab" | "button"> => ({ href: SEARCH_ADS.includes(a.channel) ? "/app/search-ads" : "/app/studio", tab: "studio", button: tk("Open the ads") });
  const vars = (a: AdLine): Vars => ({
    channel: a.channel,
    spent: fmtMoney(a.spend, f.spendCurrency),
    visits: fmtInt(a.visits ?? 0),
    actions: fmtInt(a.actions),
    buyers: fmtInt(a.buyers),
    revenue: fmtMoney(a.revenue, f.currency),
  });
  const say = (a: AdLine, title: string, why: string, over: Partial<WeekAction> = {}): WeekAction => ({ title, why, vars: vars(a), translate: ["channel"], ...where(a), ...over });

  // Search ads only: people from Yelp, flyers or a chat ad may never open the website. Callers neither.
  const unseen = byPhone(f.businessType) ? undefined : paid.find((a) => SEARCH_ADS.includes(a.channel) && a.spend >= ENOUGH_SPEND && a.visits === 0 && a.actions === 0 && a.buyers === 0);
  if (unseen) return say(unseen, tk("Check where the ad “{channel}” leads"), tk("{spent} was spent, but not one visit from it is seen on the website. The link in the ad may be wrong."));

  const idle = paid.find((a) => (a.visits ?? 0) >= ENOUGH_VISITS && a.actions === 0 && a.buyers === 0);
  if (idle) return say(idle, tk("Look at who sees the ad “{channel}”"), tk("{visits} visits for {spent}, and the website counted no request, sign-up or purchase. Either the wrong people see the ad, or the website does not count requests."));

  // Without payments there is no telling whether a lead bought, so these rules stay silent.
  if (!f.paymentsFailed) {
    const loses = paid.find((a) => a.buyers > 0 && a.profit !== null && a.profit < 0);
    if (loses) return say(loses, tk("Do not add money to “{channel}” yet"), tk("This week it brought back {revenue} for {spent} spent. Try another text or other people first."));
    const earns = paid.filter((a) => a.buyers >= 2 && a.profit !== null && a.profit > 0).sort((a, b) => b.profit! - a.profit!)[0];
    if (earns) return say(earns, tk("Add a little money to “{channel}”"), tk("It brought {revenue} for {spent} spent, buyers: {buyers}. It is the ad channel that earns the most."));
  }

  const leads = paid.filter((a) => a.actions > 0).sort((a, b) => b.actions - a.actions)[0];
  if (leads && byPhone(f.businessType)) {
    return say(leads, tk("Call back everyone who wrote or called"), tk("The ad “{channel}” brought requests: {actions}. People usually choose whoever answers first."), { button: tk("Open the list"), href: "/app/leads", tab: "leads" });
  }
  const stuck = paid.find((a) => (a.visits ?? 0) >= ENOUGH_VISITS && a.actions > 0 && a.buyers === 0);
  if (stuck && !f.paymentsFailed) {
    return say(stuck, tk("See where people from the ad stop"), tk("{visits} visits came from “{channel}” and nobody paid. The funnel shows the step where they leave."), { button: tk("Open the funnel"), href: "/app/funnel", tab: "funnel" });
  }
  if (advice) return fromAdvice(advice);
  if ((f.spend.now ?? 0) > 0) {
    return {
      title: tk("Change nothing this week"),
      why: tk("The ads have brought too few people to judge them. Let them work for another week."),
      vars: {},
      button: tk("Open the results"),
      href: "/app/results",
      tab: "dashboard",
      calm: true,
    };
  }
  if (f.bestFree) {
    return {
      title: tk("Post one photo or video"),
      why: tk("There were no ads this week. Most people came from “{channel}”: {visits} visits. A fresh post is free."),
      vars: { channel: f.bestFree.channel, visits: fmtInt(f.bestFree.visits) },
      translate: ["channel"],
      button: tk("Open the media library"),
      href: "/app/studio",
      tab: "studio",
      calm: true,
    };
  }
  return { title: tk("Post one photo or video"), why: tk("There were no ads this week. A fresh post is free and reminds people about you."), vars: {}, button: tk("Open the media library"), href: "/app/studio", tab: "studio", calm: true };
}

export function actionText(a: WeekAction, t: TFunction): { title: string; why: string; button: string } {
  const vars = { ...a.vars };
  for (const k of a.translate ?? []) vars[k] = t(String(vars[k]));
  return { title: t(a.title, vars), why: t(a.why, vars), button: t(a.button) };
}

/** "Dec 21 – 27" in the reader's language. */
export function weekLabel(f: Pick<WeekFacts, "from" | "to">, locale: Locale): string {
  const d = (s: string) => new Date(`${s}T12:00:00Z`);
  return new Intl.DateTimeFormat(INTL_TAG[locale], { day: "numeric", month: "short", timeZone: "UTC" }).formatRange(d(f.from), d(f.to));
}

export interface AdsTotal {
  visits: number | null;
  actions: number;
  buyers: number;
  revenue: number;
}
export function adsTotal(f: WeekFacts): AdsTotal | null {
  if (!f.ads) return null;
  const sum = (k: "actions" | "buyers" | "revenue") => f.ads!.reduce((s, a) => s + a[k], 0);
  return { visits: f.ads.some((a) => a.visits !== null) ? f.ads.reduce((s, a) => s + (a.visits ?? 0), 0) : null, actions: sum("actions"), buyers: sum("buyers"), revenue: sum("revenue") };
}

/** The lines of the week, shortest first: used by the notification and the e-mail. */
export function weekLines(f: WeekFacts, t: TFunction): string[] {
  const out: string[] = [];
  const ads = adsTotal(f);
  if (f.spend.now !== null) out.push(t("Spent on ads: {money}", { money: fmtMoney(f.spend.now, f.spendCurrency) }));
  if (ads && (f.spend.now ?? 0) > 0) {
    const parts = [
      ...(ads.visits !== null ? [t("visits {n}", { n: fmtInt(ads.visits) })] : []),
      ...(ads.actions > 0 ? [t("leads and actions {n}", { n: fmtInt(ads.actions) })] : []),
      ...(f.paymentsFailed || (ads.buyers === 0 && byPhone(f.businessType)) ? [] : [t("purchases {n}", { n: fmtInt(ads.buyers) }) + (ads.revenue > 0 ? ` (${fmtMoney(ads.revenue, f.currency)})` : "")]),
    ];
    if (parts.length) out.push(t("Ads brought: {list}", { list: parts.join(", ") }));
  }
  const all = [
    ...(f.revenue.now !== null ? [fmtMoney(f.revenue.now, f.currency)] : []),
    ...(f.sales.now !== null ? [t("sales {n}", { n: fmtInt(f.sales.now) })] : []),
    ...(f.leads.now !== null ? [t("leads and calls {n}", { n: fmtInt(f.leads.now) })] : []),
  ];
  if (all.length) out.push(t("Whole business: {list}", { list: all.join(", ") }));
  else if (f.visits.now !== null) out.push(t("Visits to the website: {n}", { n: fmtInt(f.visits.now) }));
  return out;
}

export interface WeekMessage {
  title: string;
  body: string;
}
export function pushMessage(company: string, f: WeekFacts, action: WeekAction | null, locale: Locale): WeekMessage {
  const t = makeT(locale);
  const lines = weekLines(f, t);
  if (!lines.length) lines.push(t("No numbers for this week yet."));
  if (action) lines.push(t("To do: {what}", { what: actionText(action, t).title }));
  return { title: `${company.slice(0, 60)}: ${t("results of the week")}`, body: lines.join("\n") };
}
