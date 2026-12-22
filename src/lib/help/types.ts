// Plain-words help shown next to every choice: what it is, why you would want it, what it costs.
// Texts are English keys marked with tk() (translated in src/lib/i18n), prices come from each
// service's own pricing page (`url`) and carry the date they were checked.

/** free: costs nothing. ads: the account is free, you pay for ads or per sale. paid: a paid plan or balance is needed. */
export type CostKind = "free" | "ads" | "paid";

export interface ServiceHelp {
  id: string;
  name: string;
  /** What it is, for someone who has never heard of it. */
  what: string;
  /** Why connect it here, and when it can be skipped. */
  why: string;
  kind: CostKind;
  /** The price in a few words, always visible on the card. */
  price: string;
  /** The price in full, line by line. */
  cost: string[];
  /** The service's own page with prices. */
  url: string;
}

export interface ScreenHelp {
  what: string;
  /** How to use it, step by step. */
  how: string[];
  cost: string;
}
