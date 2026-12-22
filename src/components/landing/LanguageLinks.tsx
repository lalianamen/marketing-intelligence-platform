"use client";

import { LOCALE_COOKIE, LOCALES, type Locale } from "@/lib/i18n";

/** Start page in another language: a real link (search engines follow it) that also remembers the choice. `short`: only the code on phones. */
export function LanguageLinks({ current, paths, short = false, className = "" }: { current: Locale; paths: Record<Locale, string>; short?: boolean; className?: string }) {
  return (
    <span className={`inline-flex gap-1 ${className}`} data-testid="landing-languages">
      {LOCALES.filter((l) => l.code !== current).map((l) => (
        <a
          key={l.code}
          href={paths[l.code]}
          hrefLang={l.code}
          lang={l.code}
          onClick={() => { document.cookie = `${LOCALE_COOKIE}=${l.code}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`; }}
          className="inline-flex min-h-11 items-center rounded-xl px-2 text-[15px] font-medium hover:bg-white/10 sm:px-3"
        >
          {short ? <><span className="uppercase sm:hidden" aria-hidden>{l.code}</span><span className="max-sm:sr-only">{l.label}</span></> : l.label}
        </a>
      ))}
    </span>
  );
}
