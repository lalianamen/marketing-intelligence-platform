import { cookies, headers } from "next/headers";
import { DEFAULT_LOCALE, isLocale, LOCALE_COOKIE, localeFromAcceptLanguage, makeT, type Locale, type TFunction } from "@/lib/i18n";

/** Interface language: the cookie set by the language switcher, else the browser's language, else English. */
export async function getLocale(): Promise<Locale> {
  const c = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(c)) return c;
  return localeFromAcceptLanguage((await headers()).get("accept-language")) ?? DEFAULT_LOCALE;
}

/** Translator for server components and server actions. */
export async function getT(): Promise<TFunction> {
  return makeT(await getLocale());
}
