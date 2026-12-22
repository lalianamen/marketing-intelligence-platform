import "server-only";
import { cache } from "react";
import { profileOf } from "@/server/userPrefs";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getUser } from "./supabase/server";
import { allowedTabs, cleanTabs, homeTab, type TabKey } from "../lib/tabs";

export interface CompanySummary {
  id: string;
  name: string;
  timezone: string;
  workspace_id: string;
  website: string | null;
  industry: string | null;
  country: string | null;
  business_type: string;
}

export interface AppContext {
  userId: string;
  email: string;
  /** Name and photo from Google / Microsoft / Apple, or the name typed at sign-up. */
  profile: { name: string | null; avatarUrl: string | null };
  workspaces: { id: string; name: string; role: string }[];
  workspace: { id: string; name: string; role: string };
  companies: CompanySummary[];
  company: CompanySummary | null;
  /** What the user may do in the selected company: manage (owner/editor) or read (viewer). */
  access: "manage" | "read" | null;
  /** Tabs of the selected company this person may open (empty without a company). */
  tabs: TabKey[];
  /** The agency is looking at the company "as the client" (read only, chosen tabs). */
  preview: TabKey[] | null;
}

export const COMPANY_COOKIE = "mip_company";
/** "<company id>:<tab>,<tab>" — set by "View as client" on the Access tab, owner/admin only. */
export const PREVIEW_COOKIE = "mip_preview";

export function parsePreview(raw: string | undefined, companyId: string): TabKey[] | null {
  if (!raw) return null;
  const i = raw.indexOf(":");
  if (i < 0 || raw.slice(0, i) !== companyId) return null;
  return cleanTabs(raw.slice(i + 1).split(",")) ?? null;
}

/**
 * Resolves the signed-in user's workspace and selected company. All reads go
 * through the RLS-scoped client: a forged company id in the cookie or URL is
 * simply not found among the user's companies.
 *
 * Remembered for one page render: the layout and the page ask for the same thing.
 */
export const getAppContext = cache(async (): Promise<AppContext> => {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  if (!user.email_confirmed_at) redirect("/check-email");

  // Idempotent onboarding: creates the workspace on first verified visit.
  // People invited to companies of another workspace get that access once their email is verified.
  // All four go out together (each is a trip to the database); the lists are read again only in the
  // rare case that the first two changed something.
  // Each read carries its own abort signal: without one, React answers a repeated GET of the same
  // render with the first response, and the second reading would not see the new workspace.
  const readLists = () => {
    const { signal } = new AbortController();
    return Promise.all([
      supabase.from("workspace_members").select("role, workspaces(id, name)").abortSignal(signal),
      supabase
        .from("companies")
        .select("id, name, timezone, workspace_id, website, industry, country, business_type")
        .eq("status", "active")
        .order("created_at")
        .abortSignal(signal),
    ]);
  };
  const [boot, accepted, firstLists] = await Promise.all([supabase.rpc("bootstrap_workspace", {}), supabase.rpc("accept_my_invitations", {}), readLists()]);
  if (boot.error) throw new Error("Could not prepare your workspace. Please try again.");
  const hasOwn = (firstLists[0].data ?? []).some((m) => (m.workspaces as unknown as { id: string } | null)?.id === boot.data);
  const [{ data: memberships }, { data: companies }] = hasOwn && !accepted.data ? firstLists : await readLists();
  const workspaces = (memberships ?? [])
    .map((m) => {
      const w = m.workspaces as unknown as { id: string; name: string } | null;
      return w ? { id: w.id, name: w.name, role: m.role as string } : null;
    })
    .filter((x): x is { id: string; name: string; role: string } => x !== null);
  const workspace = workspaces.find((w) => w.id === boot.data) ?? workspaces[0];
  if (!workspace) throw new Error("No workspace available");

  const list = (companies ?? []) as CompanySummary[];
  const store = await cookies();
  const wanted = store.get(COMPANY_COOKIE)?.value ?? null;
  // No silent fallback: the user picks a company on the Companies page and works inside it.
  const company = list.find((c) => c.id === wanted) ?? null;
  let access: AppContext["access"] = null;
  let tabs: TabKey[] = [];
  let preview: TabKey[] | null = null;
  if (company) {
    const wsRole = workspaces.find((w) => w.id === company.workspace_id)?.role;
    if (wsRole && ["owner", "admin", "member"].includes(wsRole)) {
      access = "manage";
      tabs = allowedTabs(wsRole, null);
    } else {
      const { data: cm } = await supabase.from("company_members").select("role, tabs").eq("company_id", company.id).eq("user_id", user.id).maybeSingle();
      access = cm?.role === "company_admin" ? "manage" : cm?.role === "company_viewer" ? "read" : null;
      tabs = access ? allowedTabs(null, cm?.tabs ?? null) : [];
    }
    // "View as client": only someone who manages the whole workspace, and only for this company.
    if (wsRole === "owner" || wsRole === "admin") {
      preview = parsePreview(store.get(PREVIEW_COOKIE)?.value, company.id);
      if (preview) {
        access = "read";
        tabs = preview;
      }
    }
  }
  return { userId: user.id, email: user.email ?? "", profile: profileOf(user), workspaces, workspace, companies: list, company, access, tabs, preview };
});

/**
 * For pages inside a company: without one, go to the Companies list; a tab this person may not
 * open sends them to their first allowed tab (the server refuses it, not only the menu).
 */
export async function getCompanyContext(tab: TabKey): Promise<AppContext & { company: CompanySummary }> {
  const ctx = await getAppContext();
  if (!ctx.company) redirect("/app/companies");
  if (!ctx.tabs.includes(tab)) {
    const home = homeTab(ctx.tabs);
    redirect(home ? home.href : "/app/companies");
  }
  return ctx as AppContext & { company: CompanySummary };
}

/** For pages that change a company (connect sources, upload): viewers are sent back with a note. */
export async function getManageContext(tab: TabKey): Promise<AppContext & { company: CompanySummary }> {
  const ctx = await getCompanyContext(tab);
  if (ctx.access !== "manage") redirect("/app/connections?oauth=" + encodeURIComponent("You have view-only access to this company."));
  return ctx;
}
