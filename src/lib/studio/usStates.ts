// US states in typed places ("Glendale, CA"), in search phrases and on web pages.

export const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina",
  ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

/** "CA" or "california" → "California"; null when it is not a US state. */
export const usStateName = (s: string): string | null => US_STATES[s.trim().toUpperCase()] ?? Object.values(US_STATES).find((n) => n.toLowerCase() === s.trim().toLowerCase()) ?? null;

/** From this many states on, a page is taken to list where the business works. */
export const NAMED_STATES = 3;

/** The state of a typed place: "Glendale, CA", "Glendale, California, US", "Nevada", "TX"; null when it is not said. */
export function stateOfPlace(q: string): string | null {
  const parts = q.split(",").map((s) => s.trim()).filter((s) => s && !/^(us|usa|united states)$/i.test(s));
  const last = (parts.at(-1) ?? "").replace(/\s+\d{5}(-\d{4})?$/, "");
  return usStateName(last);
}

/** Names that exist in one state only: the boards that license contractors. */
const BOARDS: Record<string, string> = { cslb: "California", tdlr: "Texas", dbpr: "Florida", cilb: "Florida", nscb: "Nevada" };
/** Short names that are not also everyday words ("in", "me", "or", "hi"…). */
const SHORT = ["CA", "TX", "NV", "FL", "NY", "AZ", "NJ", "NC", "SC", "TN", "UT", "NM"];
// Longest first: "West Virginia" before "Virginia".
const NAMES = Object.values(US_STATES).sort((a, b) => b.length - a.length).map((name) => ({ name, re: new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, "giu") }));

/** States named in a phrase or a text. Cities that carry another state's name do not count. */
export function statesIn(text: string): string[] {
  let rest = text.replace(/kansas city|washington,? d\.?c\.?|(?:fort|lake|port) washington/giu, " ");
  const out = new Set<string>();
  for (const { name, re } of NAMES) {
    const cut = rest.replace(re, " ");
    if (cut !== rest) out.add(name);
    rest = cut;
  }
  for (const w of rest.split(/[^\p{L}\p{N}]+/u)) {
    const board = BOARDS[w.toLowerCase()];
    if (board) out.add(board);
    // A search phrase is in small letters, a text is not: there only "CA" counts, not "ca".
    else if (SHORT.includes(w.toUpperCase()) && (w === w.toUpperCase() || text === text.toLowerCase())) out.add(US_STATES[w.toUpperCase()]!);
  }
  return [...out];
}
