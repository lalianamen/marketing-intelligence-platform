"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { aboutBing, DEFAULT_LOCALE, makeT, type Locale, type TFunction } from "@/lib/i18n";

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE);
const BingContext = createContext(false);

/** Inside, texts written about Google speak about Bing (search ads). */
export function AboutBing({ on, children }: { on: boolean; children: ReactNode }) {
  return <BingContext.Provider value={on}>{children}</BingContext.Provider>;
}
export const useAboutBing = () => useContext(BingContext);

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

/** Translator for client components. */
export function useT(): TFunction {
  const locale = useLocale();
  const bing = useAboutBing();
  return useMemo(() => (bing ? aboutBing(makeT(locale)) : makeT(locale)), [locale, bing]);
}

/** Translated text inside components that can render on the server or the client (e.g. `ui.tsx`). */
export function T({ children, vars }: { children: string; vars?: Record<string, string | number> }) {
  return <>{useT()(children, vars)}</>;
}
