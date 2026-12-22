import { isLocale, type Locale } from "@/lib/i18n";
import { en } from "./en";
import { ru } from "./ru";
import type { LandingCopy } from "./types";

export type { LandingCopy } from "./types";

/**
 * The start page has one address per language, so search engines can show each one:
 * English at "/", other languages at "/<code>". To add a language: write its copy,
 * add it here and create src/app/<code>/page.tsx like src/app/ru/page.tsx.
 */
export const LANDING: Record<Locale, { path: string; copy: LandingCopy }> = {
  en: { path: "/", copy: en },
  ru: { path: "/ru", copy: ru },
};

/** Set by src/proxy.ts on language addresses, so the page and <html lang> match the address. */
export const PAGE_LOCALE_HEADER = "x-page-locale";

/** Language of a start page address ("/ru" → ru), or null when the address does not fix one. */
export function landingLocale(pathname: string): Locale | null {
  const code = pathname.replace(/\/$/, "").slice(1);
  return isLocale(code) && LANDING[code].path === `/${code}` ? code : null;
}

/** Money in the example on the start page: one month of a home service company, in dollars. */
export const EXAMPLE_FLOW = [
  { key: "google", spent: 1800, received: 9900 },
  { key: "search", spent: 0, received: 6300 },
  { key: "meta", spent: 1200, received: 4200 },
  { key: "yelp", spent: 900, received: 540 },
] as const;
