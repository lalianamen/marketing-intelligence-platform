"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCompanyContext, PREVIEW_COOKIE } from "@/server/appContext";
import { getPool } from "@/server/db";
import { cleanTabs, homeTab } from "@/lib/tabs";

// The company's Access tab: the agency (workspace owner / admin) invites a client to THIS
// company and ticks the tabs they see. Every action re-checks the role on the server
// (getCompanyContext("access") lets only owner / admin in; team.ts checks again).

const UUID = /^[0-9a-f-]{36}$/i;
const back = (q: string): never => redirect(`/app/access?${q}`);

async function accessContext() {
  const ctx = await getCompanyContext("access");
  return { ctx, workspaceId: ctx.company.workspace_id };
}

export async function inviteClientAction(form: FormData): Promise<void> {
  const { ctx, workspaceId } = await accessContext();
  const { inviteUser, isMemberRole, normalizeEmail } = await import("@/server/team/team");
  const email = normalizeEmail(String(form.get("email") ?? ""));
  const role = String(form.get("role") ?? "");
  const tabs = cleanTabs(form.getAll("tab").map(String)) ?? [];
  if (!email) back("error=" + encodeURIComponent("Please enter a valid email address."));
  if (!isMemberRole(role)) back("error=" + encodeURIComponent("Choose what the person may do."));
  if (tabs.length === 0) back("error=" + encodeURIComponent("Tick at least one tab."));
  const rl = await getPool().query<{ ok: boolean }>("select private.rate_limit_hit($1, 30, 3600) as ok", [`invite:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) back("error=" + encodeURIComponent("Too many invitations in an hour. Please try again later."));
  const problem = await inviteUser(getPool(), ctx.userId, { workspaceId, email: email!, role: role as "company_viewer", companyIds: [ctx.company.id], tabs });
  if (problem) back("error=" + encodeURIComponent(problem));
  revalidatePath("/app/access");
  back("invited=" + encodeURIComponent(email!));
}

export async function setTabsAction(form: FormData): Promise<void> {
  const { ctx, workspaceId } = await accessContext();
  const { setMemberTabs } = await import("@/server/team/team");
  const userId = String(form.get("user_id") ?? "");
  if (!UUID.test(userId)) back("error=" + encodeURIComponent("Not found."));
  const problem = await setMemberTabs(getPool(), ctx.userId, { workspaceId, userId, companyId: ctx.company.id, tabs: cleanTabs(form.getAll("tab").map(String)) ?? [] });
  if (problem) back("error=" + encodeURIComponent(problem));
  back("saved=1");
}

export async function setRoleAction(form: FormData): Promise<void> {
  const { ctx, workspaceId } = await accessContext();
  const { isMemberRole, setMemberAccess } = await import("@/server/team/team");
  const userId = String(form.get("user_id") ?? "");
  const role = String(form.get("role") ?? "");
  if (!UUID.test(userId)) back("error=" + encodeURIComponent("Not found."));
  await setMemberAccess(getPool(), ctx.userId, { workspaceId, userId, companyId: ctx.company.id, role: role === "remove" ? null : isMemberRole(role) ? role : null });
  back("saved=1");
}

export async function revokeClientInvitationAction(form: FormData): Promise<void> {
  const { ctx, workspaceId } = await accessContext();
  const { revokeInvitation } = await import("@/server/team/team");
  const id = String(form.get("invitation_id") ?? "");
  if (UUID.test(id)) await revokeInvitation(getPool(), ctx.userId, workspaceId, id);
  back("saved=1");
}

/** "View as client": the agency sees this company read-only with the ticked tabs, until "Back to my view". */
export async function startPreviewAction(form: FormData): Promise<void> {
  const { ctx } = await accessContext();
  const tabs = cleanTabs(form.getAll("tab").map(String)) ?? [];
  if (tabs.length === 0) back("error=" + encodeURIComponent("Tick at least one tab."));
  const store = await cookies();
  store.set(PREVIEW_COOKIE, `${ctx.company.id}:${tabs.join(",")}`, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 4 });
  redirect(homeTab(tabs)?.href ?? "/app");
}

export async function stopPreviewAction(): Promise<void> {
  const store = await cookies();
  store.delete(PREVIEW_COOKIE);
  redirect("/app/access");
}
