"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useT } from "@/components/I18nProvider";
import { SORT_COOKIE, VIEW_COOKIE } from "@/lib/studio/fileResults";

const YEAR = 60 * 60 * 24 * 365;

/** Tiles or a list, newest or best earning first. Remembered in this browser. */
export function LibraryView({ view, sort }: { view: "tiles" | "list"; sort: "new" | "money" }) {
  const t = useT();
  const router = useRouter();
  const [busy, start] = useTransition();
  const save = (name: string, value: string) => {
    document.cookie = `${name}=${value}; path=/app; max-age=${YEAR}; samesite=lax`;
    start(() => router.refresh());
  };
  return (
    <div className={`flex w-full flex-wrap items-center gap-3 sm:w-auto ${busy ? "opacity-60" : ""}`} aria-busy={busy}>
      <select
        aria-label={t("Order of the files")}
        value={sort}
        onChange={(e) => save(SORT_COOKIE, e.target.value)}
        className="min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-[15px] sm:w-auto"
        data-testid="library-sort"
      >
        <option value="new">{t("Newest first")}</option>
        <option value="money">{t("Most money first")}</option>
      </select>
      <div role="group" aria-label={t("How to show the files")} className="flex w-full gap-1 rounded-2xl bg-gray-200/70 p-1 sm:w-auto">
        {(["tiles", "list"] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => save(VIEW_COOKIE, v)}
            data-testid={`library-view-${v}`}
            className={`flex min-h-11 flex-1 items-center justify-center gap-2 sm:flex-none rounded-xl px-3 text-[15px] font-medium ${view === v ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
          >
            <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="size-5">
              <path d={v === "tiles" ? "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" : "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"} />
            </svg>
            {v === "tiles" ? t("Tiles") : t("List")}
          </button>
        ))}
      </div>
    </div>
  );
}
