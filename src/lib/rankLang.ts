// Language of a Google position search. Google is asked in that language (DataForSEO language_code),
// so "ремонт кондиционеров" and "reparación de aire acondicionado" are checked as people who search
// in Russian or Spanish see Google. The language is guessed from the words; a search can be marked by
// hand with a prefix, "es: ac repair", which is how it is stored when the guess would be wrong.

export const RANK_LANGS = ["en", "es", "ru"] as const;
export type RankLang = (typeof RANK_LANGS)[number];

export const RANK_LANG_LABEL: Record<RankLang, string> = { en: "English", es: "Spanish", ru: "Russian" };

// Common Spanish words in service searches; one is enough when the text has no Spanish letters.
// Not "la", "los", "el", "de": they are in place names people type in English ("los angeles ac repair").
const ES_WORDS = new Set(
  "para por cerca con reparacion reparación aire acondicionado calefaccion calefacción calentador servicio servicios precio precios mejor barato barata instalacion instalación tecnico técnico tecnicos técnicos empresa compania compañía casa hogar urgente emergencia limpieza mantenimiento examen licencia contratista contratistas curso estado ciudad abogado dentista plomero plomeria plomería electricista techo techos".split(" "),
);

/** The language the words are in: Cyrillic → Russian; Spanish letters or words → Spanish; else English. */
export function detectLang(text: string): RankLang {
  if (/[\u0400-\u04FF]/.test(text)) return "ru";
  if (/[ñáéíóúü¿¡]/i.test(text)) return "es";
  const words = text.toLowerCase().split(/[^a-zñáéíóúü]+/).filter(Boolean);
  return words.some((w) => ES_WORDS.has(w)) ? "es" : "en";
}

const PREFIX = /^\s*(en|es|ru)\s*:\s*/i;

/** A stored search: its language and the words Google gets. */
export function splitLang(stored: string): { lang: RankLang; text: string } {
  const m = stored.match(PREFIX);
  if (m) return { lang: m[1]!.toLowerCase() as RankLang, text: stored.slice(m[0].length).trim() };
  return { lang: detectLang(stored), text: stored.trim() };
}

/** How to store a search: plain when the guess is right, "es: …" when it was chosen by hand. */
export function joinLang(lang: RankLang, text: string): string {
  const clean = text.replace(PREFIX, "").trim();
  return detectLang(clean) === lang ? clean : `${lang}: ${clean}`;
}

export const keywordText = (stored: string) => splitLang(stored).text;
export const keywordLang = (stored: string) => splitLang(stored).lang;
