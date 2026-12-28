import { tk } from "../i18n";

// "What these settings lead to": reads the ad form as it is filled in and says in plain words
// what it will cost and what it raises or lowers. No forecasts, only what follows from the settings.

export interface OutcomeInput {
  meta: boolean;
  google?: boolean;
  currency?: string | null;
  goal: string;
  budget: number;
  budgetType: "daily" | "total";
  /** YYYY-MM-DD, or "" when not set. */
  start: string;
  end: string;
  /** Price limit for one result (Meta), 0 = none. */
  price: number;
  age: boolean;
  gender: boolean;
  languages: boolean;
  devices: boolean;
  hours: boolean;
  placements: boolean;
  interests: boolean;
  audience: boolean;
  /** Meta may go beyond the chosen audience. */
  widen: boolean;
}

export interface OutcomeLine {
  tone: "info" | "good" | "warn";
  text: string;
  vars?: Record<string, string | number>;
  /** Amounts to format in the account's currency. */
  money?: Record<string, number>;
  /** Keys to translate and join into {list}. */
  list?: string[];
}

const LEARNING = 50;
const GOOGLE_MIN_USD = 5;
/** Days an ad runs, both dates included; 0 while one of them is not set. */
export const runDays = (from: string, to: string) => (from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 86400_000) + 1 : 0);

export function adOutcome(x: OutcomeInput): OutcomeLine[] {
  const out: OutcomeLine[] = [];
  const run = runDays(x.start, x.end);
  const perDay = x.budgetType === "daily" ? x.budget : run > 0 ? x.budget / run : 0;
  if (!(x.budget > 0)) out.push({ tone: "info", text: tk("Set the budget to see what you will spend.") });
  else if (x.budgetType === "daily" && run > 0) out.push({ tone: "info", text: tk("At most {money} for the whole period, about {day} a day."), money: { money: x.budget * run, day: x.budget } });
  else if (x.budgetType === "daily") {
    out.push({ tone: "info", text: tk("Up to {week} a week, about {month} a month."), money: { week: x.budget * 7, month: x.budget * 30 } });
    out.push({ tone: "info", text: tk("Runs until you switch it off.") });
  } else if (run > 0) out.push({ tone: "info", text: tk("At most {money} for the whole period, about {day} a day."), money: { money: x.budget, day: perDay } });
  else out.push({ tone: "warn", text: tk("At most {money} for the whole period. Set the end date."), money: { money: x.budget } });

  if (x.google && perDay > 0 && perDay < GOOGLE_MIN_USD && (x.currency ?? "USD") === "USD") out.push({ tone: "warn", text: tk("Google takes at least $5 a day for these ads. Raise the budget or shorten the run.") });
  if (x.google && x.price > 0 && perDay > 0) {
    const n = Math.floor(perDay / x.price);
    out.push(
      n < 1
        ? { tone: "warn", text: tk("The price limit is higher than the budget for one day. Raise the budget or lower the limit.") }
        : { tone: "info", text: tk("With this price limit the budget is enough for about {n} results a day."), vars: { n } },
    );
  }

  if (run > 0 && run < 7) out.push({ tone: "warn", text: tk("Short run: give the ad at least 7 days, otherwise it will not have time to learn.") });

  if (x.meta && x.price > 0 && perDay > 0 && x.goal !== "awareness") {
    const n = Math.floor((perDay * 7) / x.price);
    out.push(
      n < LEARNING
        ? { tone: "warn", text: tk("With this price limit the budget is enough for about {n} results a week. Meta needs about 50 to learn: raise the budget or expect a slower start."), vars: { n } }
        : { tone: "good", text: tk("With this price limit the budget is enough for about {n} results a week: enough for Meta to learn."), vars: { n } },
    );
  }

  if (x.meta && x.hours && x.budgetType === "daily") out.push({ tone: "warn", text: tk("Show time works on Meta only with a budget \"for the whole period\". Change the budget or choose \"All the time\".") });

  const narrowed = ([
    // With "As a hint" Meta treats these only as a suggestion.
    x.age && !x.widen && tk("age"),
    x.gender && !x.widen && tk("gender"),
    x.interests && !x.widen && tk("interests"),
    x.audience && !x.widen && tk("own audience"),
    x.languages && tk("language"),
    x.devices && tk("devices"),
    x.hours && tk("hours"),
    x.placements && tk("places for the ad"),
  ] as (string | false)[]).filter((v): v is string => Boolean(v));
  if (narrowed.length === 0) out.push({ tone: "good", text: tk("The audience is wide: the platform itself finds those who respond. Good for a start.") });
  else if (narrowed.length < 4) out.push({ tone: "info", text: tk("The audience is narrowed by: {list}. More of the right people, but fewer people in all, and one view usually costs more."), list: narrowed });
  else out.push({ tone: "warn", text: tk("The audience is narrowed {n} times: {list}. The ad may get expensive or hardly be shown. Remove what is not necessary."), vars: { n: narrowed.length }, list: narrowed });
  return out;
}

export interface TextNote {
  tone: "good" | "warn" | "info";
  text: string;
}

/** Notes while the headline is typed; the platforms cut long ones. */
export function headlineNote(s: string): TextNote | null {
  const v = s.trim();
  if (!v) return null;
  if (shouts(v)) return { tone: "warn", text: SHOUT };
  return v.length > 40 ? { tone: "warn", text: tk("Longer than 40: phones may cut off the end.") } : { tone: "good", text: tk("Good length.") };
}

/** Notes while the ad text is typed. */
export function adTextNotes(s: string): TextNote[] {
  const v = s.trim();
  if (!v) return [];
  const out: TextNote[] = [];
  if (shouts(v)) out.push({ tone: "warn", text: SHOUT });
  if (!/\d/.test(v)) out.push({ tone: "info", text: tk("No number in the text. A price, a term or an amount usually brings more taps.") });
  out.push(v.length > 125 ? { tone: "info", text: tk("The first 125 characters are always visible; put the main thing there.") } : { tone: "good", text: tk("Good length.") });
  return out;
}

const SHOUT = tk("Too many capitals or exclamation marks: it looks like spam and people scroll past.");

/** Two exclamation marks, or three words in capitals (short ones like AC, LA, HVAC are fine). */
function shouts(s: string): boolean {
  return (s.match(/!/g) ?? []).length > 1 || (s.match(/\p{Lu}{5,}/gu) ?? []).length > 2;
}
