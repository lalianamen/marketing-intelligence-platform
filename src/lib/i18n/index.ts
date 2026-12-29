import { ru } from "./ru";

/**
 * Interface languages. English text in the code is the key: `t("Save")` shows the
 * translation for the chosen language, or the English text when there is none yet
 * (so a missing translation never breaks a page).
 *
 * To add a language (for example Armenian or Spanish):
 *   1. copy `ru.ts` to `hy.ts` / `es.ts` and translate the right-hand side;
 *   2. add it to LOCALES and DICTIONARIES below.
 * `tests/unit/i18n.test.ts` lists any English text that still has no translation.
 */
export const LOCALES = [
  { code: "en", label: "English" },
  { code: "ru", label: "Русский" },
] as const;

export type Locale = (typeof LOCALES)[number]["code"];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "lang";

export type Dictionary = Record<string, string>;

const DICTIONARIES: Record<Locale, Dictionary | null> = {
  en: null,
  ru,
};

/** Locale tags for number and date formatting. */
export const INTL_TAG: Record<Locale, string> = { en: "en-US", ru: "ru-RU" };

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && LOCALES.some((l) => l.code === v);
}

/** First supported language in an Accept-Language header, or null. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const code = (part.trim().split(";")[0] ?? "").split("-")[0]?.toLowerCase();
    if (isLocale(code)) return code;
  }
  return null;
}

export type Vars = Record<string, string | number>;
export type TFunction = (text: string, vars?: Vars) => string;

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Translates English `text` into `locale`; `{name}` placeholders are filled from `vars`. */
export function translate(locale: Locale, text: string, vars?: Vars): string {
  const dict = DICTIONARIES[locale];
  return fill((dict && dict[text]) || text, vars);
}

export function makeT(locale: Locale): TFunction {
  return (text, vars) => translate(locale, text, vars);
}

/**
 * The search ad pages speak about Google; for the same ads on Bing the names change, the rest of the
 * text is the same. Only our own text changes, never what a person typed (it comes in `vars`).
 */
export function aboutBing(t: TFunction): TFunction {
  return (text, vars) => fill(t(text).replace(/Google Ads/g, "Microsoft Ads").replace(/Google/g, "Bing"), vars);
}

export function dictionaryFor(locale: Locale): Dictionary | null {
  return DICTIONARIES[locale];
}

/**
 * Marks English text that is translated later with `t(variable)` (labels in lists, messages
 * built elsewhere), so the translation check in the tests can find it. Returns it unchanged.
 */
export function tk<S extends string>(text: S): S {
  return text;
}
