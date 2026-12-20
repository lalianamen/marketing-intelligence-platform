"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { LOCALES } from "@/lib/i18n";
import { setLanguageAction } from "@/app/i18n-actions";
import { useLocale, useT } from "./I18nProvider";

/** Small language picker (header and sign-in pages). */
export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const locale = useLocale();
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className={`inline-flex items-center gap-1 text-sm text-gray-600 ${className}`} data-testid="language-switcher">
      <span aria-hidden>🌐</span>
      <span className="sr-only">{t("Language")}</span>
      <select
        value={locale}
        disabled={pending}
        onChange={(e) => {
          const lang = e.target.value;
          start(async () => {
            await setLanguageAction(lang);
            router.refresh();
          });
        }}
        className="min-h-10 rounded-xl border border-gray-300 bg-white px-2 py-1.5 text-sm"
        aria-label={t("Language")}
      >
        {LOCALES.map((l) => (
          <option key={l.code} value={l.code}>{l.label}</option>
        ))}
      </select>
    </label>
  );
}
