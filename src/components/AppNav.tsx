"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import { MENU_COOKIE, TABS, type TabKey } from "@/lib/tabs";
import { AppLink } from "./AppLink";
import { tk } from "@/lib/i18n";
import { useT } from "./I18nProvider";

// Simple outline icons (24×24, stroke), one per tab.
type Icon = TabKey | "products" | "search" | "telegram" | "audience" | "weekly" | "today" | "ads" | "results" | "ai" | "more";

const ICON: Record<Icon, string> = {
  today: "M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6",
  ads: "M3 10v4h3l9 5V5L6 10zM18.5 9a4 4 0 0 1 0 6M7 14v5h3v-3.5",
  results: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  ai: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
  more: "M4 7h16M4 12h16M4 17h16",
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

export function TabIcon({ tab, className = "h-5 w-5" }: { tab: Icon; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden>
      <path d={ICON[tab]} />
    </svg>
  );
}

interface Item {
  icon: Icon;
  href: string;
  label: string;
  hint: string;
  /** Pages that belong to this item while the menu is short. */
  covers?: string[];
}

/** The short menu: what an owner opens every day. The sections behind it: everything else. */
export function menuItems(o: { tabs: TabKey[]; manage: boolean; products: boolean; leads: boolean }): { main: Item[]; sections: { label: string; items: Item[] }[] } {
  const has = (k: TabKey) => o.tabs.includes(k);
  const tab = (k: TabKey): Item[] => {
    const x = TABS.find((i) => i.key === k)!;
    return has(k) ? [{ icon: k, href: x.href, label: x.label, hint: x.hint }] : [];
  };
  const main: Item[] = [
    ...(has("dashboard") && o.manage ? [{ icon: "today" as const, href: "/app", label: tk("Today"), hint: tk("The main thing to do now and the money of the week") }] : []),
    ...(has("studio") ? [{ icon: "ads" as const, href: "/app/ads", label: tk("Ads"), hint: tk("Everything that brings customers, in one place"), covers: ["/app/audience", "/app/studio", "/app/search-ads", "/app/telegram"] }] : []),
    ...(o.leads ? tab("leads") : []),
    ...(o.products && has("analytics") ? [{ icon: "products" as const, href: "/app/products", label: tk("Products"), hint: tk("Which products sell, and where") }] : []),
    ...(has("dashboard") ? [{ ...tab("dashboard")[0]!, icon: "results" as const, covers: ["/app/weekly", "/app/analytics", "/app/funnel", "/app/rank"] }] : []),
    ...tab("assistant"),
  ];
  // Personal, not a tab: for everyone whose pages here use AI.
  const ai: Item[] = has("assistant") || has("studio") ? [{ icon: "ai", href: "/app/ai", label: tk("Your AI"), hint: tk("Connect Claude, ChatGPT, Gemini and others once for the whole platform") }] : [];
  const sections = [
    {
      label: tk("Ads in detail"),
      items: has("studio")
        ? [
            { icon: "audience" as const, href: "/app/audience", label: tk("Reach customers"), hint: tk("Choose the customers and the city: ads for every channel are prepared") },
            ...tab("studio"),
            { icon: "search" as const, href: "/app/search-ads", label: tk("Search ads"), hint: tk("Ads for people who search for you in Google and Bing") },
            { icon: "telegram" as const, href: "/app/telegram", label: "Telegram", hint: tk("Your ad in your channel and in other groups and channels") },
          ]
        : [],
    },
    {
      label: tk("Numbers in detail"),
      items: [
        ...(has("dashboard") ? [{ icon: "weekly" as const, href: "/app/weekly", label: tk("Results of the week"), hint: tk("Last week in three numbers and one thing to do") }] : []),
        ...tab("analytics"),
        ...tab("funnel"),
      ],
    },
    { label: tk("Setup"), items: [...tab("connections"), ...ai, ...tab("access"), ...tab("settings")] },
  ].filter((s) => s.items.length > 0);
  return { main, sections };
}

const under = (path: string, href: string) => (href === "/app" ? path === "/app" : path === href || path.startsWith(`${href}/`));

/**
 * Two levels: the Companies list (no company menu), and inside a company its own menu with a way back
 * to the list. Five main items; "All sections" opens the rest and is remembered. Wide screens: a
 * sidebar. Phones: the main items at the bottom, under the thumb, the rest behind "More".
 */
export function AppNav({ company, tabs, products = false, leads = true, manage = true, waiting = 0, full = false }: { company: { name: string } | null; tabs: TabKey[]; products?: boolean; leads?: boolean; manage?: boolean; waiting?: number; full?: boolean }) {
  const path = usePathname();
  const t = useT();
  const [open, setOpen] = useState(full);
  // The page the phone menu was opened on: going anywhere closes it.
  const [moreOn, setMoreOn] = useState<string | null>(null);
  const onList = ["/app/companies", "/app/guide", "/app/account", "/app/platform", "/app/start"].some((p) => path.startsWith(p));
  if (onList || !company) return null;
  const { main, sections } = menuItems({ tabs, manage, products, leads });
  const details = sections.flatMap((s) => s.items);
  // A client with a few pages sees them all at once: nothing to hide.
  const small = main.length + details.length <= 6;
  const here = details.find((i) => under(path, i.href));
  const inMain = (i: Item) => under(path, i.href) || (!open && !small && (i.covers ?? []).some((c) => under(path, c)));
  const covered = main.some(inMain);
  // On a page that no main item stands for (Connectors, Settings) its section shows by itself.
  const shown = small || open ? sections : sections.filter((s) => here && !covered && s.items.includes(here));
  const more = moreOn === path;
  const bottom = main.slice(0, 5);

  const toggle = () => {
    setOpen(!open);
    document.cookie = `${MENU_COOKIE}=${open ? "short" : "full"}; path=/; max-age=31536000; samesite=lax`;
  };
  const badge = (i: Item) =>
    i.icon === "leads" && waiting > 0 ? (
      <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-sun px-1.5 text-sm font-bold text-[#14205c]" title={t("Waiting for an answer: {n}", { n: waiting })} data-testid="waiting">{waiting > 99 ? "99+" : waiting}</span>
    ) : null;
  const link = (i: Item, active: boolean, big: boolean) => (
    <li key={i.href}>
      <AppLink
        href={i.href}
        title={t(i.hint)}
        aria-current={active ? "page" : undefined}
        className={`flex items-center gap-3 rounded-xl px-3 transition ${big ? "min-h-12 text-[17px] font-semibold" : "min-h-11 text-[15px] font-medium"} ${active ? "bg-brand-600 text-white shadow-sm" : "text-gray-700 hover:bg-white hover:text-gray-900"}`}
      >
        <TabIcon tab={i.icon} />
        <span className="min-w-0 flex-1">{t(i.label)}</span>
        {badge(i)}
      </AppLink>
    </li>
  );
  const list = (ss: typeof sections) => ss.map((s) => (
    <div key={s.label}>
      <p className="mb-1 px-3 text-sm font-semibold text-gray-500">{t(s.label)}</p>
      <ul className="space-y-0.5">{s.items.map((i) => link(i, under(path, i.href), false))}</ul>
    </div>
  ));

  return (
    <>
      {/* Sidebar (wide screens) */}
      <aside className="hidden w-64 shrink-0 lg:block" data-testid="app-sidebar">
        <div className="sticky top-4 max-h-[calc(100vh-2rem)] space-y-4 overflow-y-auto pb-4">
          <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sun text-lg font-bold text-[#14205c]" aria-hidden>{([...company.name.trim()][0] ?? "?").toUpperCase()}</span>
              <p className="min-w-0 break-words text-[17px] font-bold leading-snug text-gray-900" data-testid="current-company">{company.name}</p>
            </div>
            <AppLink href="/app/companies" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">{t("Switch company")}</AppLink>
          </div>
          <nav aria-label={t("Company")} className="space-y-4">
            <ul className="space-y-1">{main.map((i) => link(i, inMain(i), true))}</ul>
            {!small && (
              <button type="button" onClick={toggle} aria-expanded={open} className="min-h-11 w-full rounded-xl bg-white px-4 text-[15px] font-semibold text-gray-900 ring-1 ring-gray-300 hover:bg-gray-50" data-testid="menu-toggle">
                {open ? t("Short menu") : t("All sections")}
              </button>
            )}
            {list(shown)}
          </nav>
        </div>
      </aside>

      {/* Phones and small screens: company on top, the main items under the thumb */}
      <div className="-mx-4 mb-4 border-b border-gray-200 bg-white px-4 lg:hidden">
        <div className="flex min-h-14 items-center justify-between gap-3">
          <p className="truncate text-lg font-semibold text-gray-900">{company.name}</p>
          <button type="button" onClick={() => setMoreOn(more ? null : path)} aria-expanded={more} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-[15px] font-semibold text-brand-700 hover:bg-gray-100" data-testid="menu-more">
            <TabIcon tab="more" />{more ? t("Close") : t("More")}
          </button>
        </div>
        {more && (
          <nav aria-label={t("All sections")} className="space-y-4 border-t border-gray-100 py-4" data-testid="menu-more-list">
            {main.length > bottom.length && <ul className="space-y-1">{main.slice(5).map((i) => link(i, inMain(i), false))}</ul>}
            {list(sections)}
            <AppLink href="/app/companies" className="flex min-h-11 items-center px-3 text-[15px] font-medium text-brand-700">{t("Switch company")}</AppLink>
          </nav>
        )}
      </div>
      {bottom.length > 1 && (
        <nav aria-label={t("Company")} className="fixed inset-x-0 bottom-0 z-40 flex border-t border-gray-200 bg-white px-1 pb-[env(safe-area-inset-bottom)] lg:hidden" data-testid="bottom-menu">
          {bottom.map((i) => {
            const active = inMain(i) || (i.covers ?? []).some((c) => under(path, c));
            return (
              <AppLink key={i.href} href={i.href} aria-current={active ? "page" : undefined} className={`relative flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12px] font-semibold ${active ? "text-brand-700" : "text-gray-600"}`}>
                <TabIcon tab={i.icon} className="h-6 w-6" />
                <span className="max-w-full truncate">{i.icon === "leads" ? t("Requests") : t(i.label)}</span>
                {badge(i) && <span className="absolute left-1/2 top-1 ml-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-sun px-1 text-xs font-bold text-[#14205c]">{waiting > 99 ? "99+" : waiting}</span>}
              </AppLink>
            );
          })}
        </nav>
      )}
    </>
  );
}
