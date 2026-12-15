import { tk } from "./i18n";

// The tabs inside a company, in menu order. Who sees which tab:
//   - the workspace's own team (owner / admin / member): every tab; "Access" only owner / admin;
//   - people invited to one company: the tabs ticked for them (company_members.tabs).
//     No list stored (older invitations) = every tab except Access.
// A hidden tab is closed on the server too (pages and data routes check it), not only in the menu.

export const TAB_KEYS = ["dashboard", "analytics", "funnel", "assistant", "studio", "connections", "access", "settings"] as const;
export type TabKey = (typeof TAB_KEYS)[number];

export const TABS: { key: TabKey; href: string; label: string }[] = [
  { key: "dashboard", href: "/app", label: tk("Dashboard") },
  { key: "analytics", href: "/app/analytics", label: tk("Analytics") },
  { key: "funnel", href: "/app/funnel", label: tk("Funnel") },
  { key: "assistant", href: "/app/assistant", label: tk("Assistant") },
  { key: "studio", href: "/app/studio", label: tk("Media library") },
  { key: "connections", href: "/app/connections", label: tk("Connectors") },
  { key: "access", href: "/app/access", label: tk("Access") },
  { key: "settings", href: "/app/settings", label: tk("Settings") },
];

/** Tabs that can be ticked for an invited person ("Access" stays with the agency). */
export const GRANTABLE_TABS: TabKey[] = TAB_KEYS.filter((k) => k !== "access");

/** What a new client sees when nothing else is ticked. */
export const DEFAULT_CLIENT_TABS: TabKey[] = ["dashboard"];

export const isTabKey = (v: unknown): v is TabKey => typeof v === "string" && (TAB_KEYS as readonly string[]).includes(v);

/** Cleans a stored or posted list: known grantable tabs only, menu order, no repeats. null stays null. */
export function cleanTabs(value: unknown): TabKey[] | null {
  if (value === null || value === undefined) return null;
  const list = Array.isArray(value) ? value : [];
  const set = new Set(list.filter(isTabKey));
  return GRANTABLE_TABS.filter((k) => set.has(k));
}

/**
 * Tabs a person may open in a company.
 *   wsRole: their role in the company's workspace (null when only invited to the company);
 *   memberTabs: company_members.tabs for an invited person (null = all grantable tabs).
 */
export function allowedTabs(wsRole: string | null | undefined, memberTabs: unknown): TabKey[] {
  if (wsRole === "owner" || wsRole === "admin") return [...TAB_KEYS];
  if (wsRole === "member") return [...GRANTABLE_TABS];
  return cleanTabs(memberTabs) ?? [...GRANTABLE_TABS];
}

/** First tab a person may open (where to send them from a closed one). */
export function homeTab(tabs: TabKey[]): (typeof TABS)[number] | null {
  return TABS.find((t) => tabs.includes(t.key)) ?? null;
}
