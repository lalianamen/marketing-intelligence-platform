import { cookies, headers } from "next/headers";
import { PAGE_LOCALE_HEADER } from "@/lib/landing";
import { DEFAULT_LOCALE, isLocale, LOCALE_COOKIE, localeFromAcceptLanguage, makeT, type Locale, type TFunction } from "@/lib/i18n";

/** Interface language: the page address when it names one (/ru), then the cookie set by the language switcher, else the browser's language, else English. */
export async function getLocale(): Promise<Locale> {
  const h = await headers();
  const page = h.get(PAGE_LOCALE_HEADER);
  if (isLocale(page)) return page;
  const c = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(c)) return c;
  return localeFromAcceptLanguage(h.get("accept-language")) ?? DEFAULT_LOCALE;
}

/** Translator for server components and server actions. */
export async function getT(): Promise<TFunction> {
  return makeT(await getLocale());
}
