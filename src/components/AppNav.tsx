"use client";

import { usePathname } from "next/navigation";
import { tk } from "@/lib/i18n";
import { useT } from "./I18nProvider";

const COMPANY_ITEMS = [
  { href: "/app", label: tk("Dashboard") },
  { href: "/app/connections", label: tk("Data Connections") },
  { href: "/app/analytics", label: tk("Analytics") },
  { href: "/app/funnel", label: tk("Funnel") },
  { href: "/app/assistant", label: tk("Assistant") },
  { href: "/app/studio", label: tk("Ad Studio") },
  { href: "/app/settings", label: tk("Settings") },
];

/**
 * Two levels: the Companies list (no company menu), and inside a company its
 * own menu with a way back to the list.
 */
export function AppNav({ company }: { company: { name: string } | null }) {
  const path = usePathname();
  const t = useT();
  const onList = path.startsWith("/app/companies") || path.startsWith("/app/account");
  if (onList || !company) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <a href="/app/companies" className="text-sm text-gray-500 hover:text-gray-900">{t("← All companies")}</a>
      <span className="text-lg font-semibold text-gray-900" data-testid="current-company">{company.name}</span>
      <nav aria-label={t("Company")} className="flex flex-wrap gap-1">
        {COMPANY_ITEMS.map((i) => {
          const active = i.href === "/app" ? path === "/app" : path.startsWith(i.href);
          return (
            <a
              key={i.href}
              href={i.href}
              aria-current={active ? "page" : undefined}
              className={`rounded-lg px-3 py-2 text-sm font-medium ${active ? "bg-brand-50 text-brand-700" : "text-gray-600 hover:bg-gray-100"}`}
            >
              {t(i.label)}
            </a>
          );
        })}
      </nav>
    </div>
  );
}
