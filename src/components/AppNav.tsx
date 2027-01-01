"use client";

import { usePathname } from "next/navigation";
import { TABS, TAB_GROUPS, type TabKey } from "@/lib/tabs";
import { AppLink } from "./AppLink";
import { tk } from "@/lib/i18n";
import { useT } from "./I18nProvider";

// Simple outline icons (24×24, stroke), one per tab.
const ICON: Record<TabKey | "products" | "search" | "telegram" | "audience" | "weekly", string> = {
  audience: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01",
  weekly: "M5 5h14v15H5zM5 9.5h14M9 3v4M15 3v4M9 14.5l2 2 4-4",
  telegram: "M21 4L3 11l6 2.5M21 4l-3 16-9-6.5M21 4L9 13.5V20l3.2-4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4M8.5 11h5",
  products: "M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8",
  dashboard: "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
  analytics: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  funnel: "M3 4h18l-7 8v6l-4 2v-8z",
  leads: "M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.5 2.8.7a2 2 0 0 1 1.7 2z",
  assistant: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z",
  studio: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01",
  connections: "M9 7V3M15 7V3M6 7h12v4a6 6 0 0 1-12 0zM12 17v4",
  access: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
};

export function TabIcon({ tab, className = "h-5 w-5" }: { tab: TabKey | "products" | "search" | "telegram" | "audience" | "weekly"; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden>
      <path d={ICON[tab]} />
    </svg>
  );
}

/**
 * Two levels: the Companies list (no company menu), and inside a company its
 * own menu with a way back to the list. Wide screens: a sidebar with the menu in
 * three sections (results · work · setup). Phones: one row of large buttons.
 */
export function AppNav({ company, tabs, products = false, leads = true }: { company: { name: string } | null; tabs: TabKey[]; products?: boolean; leads?: boolean }) {
  const path = usePathname();
  const t = useT();
  const onList = path.startsWith("/app/companies") || path.startsWith("/app/guide") || path.startsWith("/app/account") || path.startsWith("/app/platform");
  if (onList || !company) return null;
  // Product companies get a "Products" item right after Analytics (same access as Analytics).
  const visible: { key: TabKey; icon: TabKey | "products" | "search" | "telegram" | "audience" | "weekly"; href: string; label: string; group: string; hint: string }[] = [];
  for (const i of TABS) {
    if (!tabs.includes(i.key) || (i.key === "leads" && !leads)) continue;
    visible.push({ ...i, icon: i.key });
    if (i.key === "dashboard") visible.push({ key: "dashboard", icon: "weekly", href: "/app/weekly", label: tk("Results of the week"), group: i.group, hint: tk("Last week in three numbers and one thing to do") });
    if (i.key === "analytics" && products) visible.push({ key: "analytics", icon: "products", href: "/app/products", label: "Products", group: i.group, hint: "Which products sell, and where" });
    // Ads without a file live next to the Media library and open with the same access.
    if (i.key === "studio") visible.push({ key: "studio", icon: "audience", href: "/app/audience", label: tk("Reach customers"), group: i.group, hint: tk("Choose the customers and the city: ads for every channel are prepared") }, { key: "studio", icon: "search", href: "/app/search-ads", label: "Search ads", group: i.group, hint: tk("Ads for people who search for you in Google and Bing") }, { key: "studio", icon: "telegram", href: "/app/telegram", label: "Telegram", group: i.group, hint: tk("Your ad in your channel and in other groups and channels") });
  }
  const isActive = (href: string) => (href === "/app" ? path === "/app" : path.startsWith(href));

  return (
    <>
      {/* Sidebar (wide screens) */}
      <aside className="hidden w-60 shrink-0 lg:block" data-testid="app-sidebar">
        <div className="sticky top-4 space-y-5">
          <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sun text-lg font-bold text-ink" aria-hidden>{([...company.name.trim()][0] ?? "?").toUpperCase()}</span>
              <p className="min-w-0 break-words text-[17px] font-bold leading-snug text-gray-900" data-testid="current-company">{company.name}</p>
            </div>
            <AppLink href="/app/companies" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">{t("Switch company")}</AppLink>
          </div>
          <nav aria-label={t("Company")} className="space-y-5">
            {TAB_GROUPS.map((g) => {
              const items = visible.filter((i) => i.group === g.key);
              if (items.length === 0) return null;
              return (
                <div key={g.key}>
                  <p className="mb-1.5 px-3 text-sm font-semibold text-gray-500">{t(g.label)}</p>
                  <ul className="space-y-1">
                    {items.map((i) => {
                      const active = isActive(i.href);
                      return (
                        <li key={i.href}>
                          <AppLink
                            href={i.href}
                            title={t(i.hint)}
                            aria-current={active ? "page" : undefined}
                            className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition ${active ? "bg-brand-600 text-white shadow-sm" : "text-gray-700 hover:bg-white hover:text-gray-900"}`}
                          >
                            <TabIcon tab={i.icon} />
                            {t(i.label)}
                          </AppLink>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* Phones and small screens: company + one scrollable row of large buttons */}
      <div className="-mx-4 mb-4 border-b border-gray-200 bg-white px-4 pb-3 pt-1 lg:hidden">
        <div className="flex items-baseline justify-between gap-3">
          <p className="truncate text-lg font-semibold text-gray-900">{company.name}</p>
          <AppLink href="/app/companies" className="shrink-0 text-sm font-medium text-brand-700">{t("Switch company")}</AppLink>
        </div>
        <nav aria-label={t("Company")} className="mt-2 flex gap-2 overflow-x-auto pb-1">
          {visible.map((i) => {
            const active = isActive(i.href);
            return (
              <AppLink
                key={i.href}
                href={i.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 text-[15px] font-medium ${active ? "bg-brand-600 text-white" : "bg-gray-100 text-gray-700"}`}
              >
                <TabIcon tab={i.icon} className="h-[18px] w-[18px]" />
                {t(i.label)}
              </AppLink>
            );
          })}
        </nav>
      </div>
    </>
  );
}
