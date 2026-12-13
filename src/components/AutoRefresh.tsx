"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useT } from "./I18nProvider";

/** Re-renders the server page every few seconds while background work is pending. */
export function AutoRefresh({ active, everyMs = 3000 }: { active: boolean; everyMs?: number }) {
  const router = useRouter();
  const t = useT();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs, router]);
  return active ? <p className="text-xs text-gray-500" aria-live="polite">{t("Updating automatically…")}</p> : null;
}
