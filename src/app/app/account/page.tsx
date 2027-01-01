import { getAppContext } from "@/server/appContext";
import { getUser } from "@/server/supabase/server";
import { googleOAuthConfigured, loadConfig } from "@/server/config";
import { Badge, Button, Card, Field, Notice } from "@/components/ui";
import { inviteUserAction, removeMemberAction, renameWorkspaceAction, revokeInvitationAction, setMemberAccessAction, setThemeAction } from "../actions";
import { getPool } from "@/server/db";
import { loadTeam, ROLE_LABEL } from "@/server/team/team";
import { cookies } from "next/headers";
import { getT } from "@/server/i18n";
import { tk } from "@/lib/i18n";
import { getAuthOptions } from "@/server/authOptions";
import { profileOf } from "@/server/userPrefs";
import { PasskeysManager } from "@/components/auth/PasskeysManager";

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; invited?: string; users_error?: string; users_saved?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getAppContext();
  const { supabase, user } = await getUser();
  const authOptions = await getAuthOptions();
  const profile = profileOf(user);
  const PROVIDER_LABEL: Record<string, string> = { email: "Email", google: "Google", azure: "Microsoft", apple: "Apple" };
  const methods = ((user?.app_metadata?.providers as string[] | undefined) ?? ["email"]).map((p) => PROVIDER_LABEL[p] ?? p);
  const cfg = loadConfig();
  const isAdmin = ["owner", "admin"].includes(ctx.workspace.role);
  const [{ data: resources }, { data: jobs }, { data: usage }, { data: audit }] = await Promise.all([
    supabase.from("analytics_resources").select("company_id,provider,project_id,dataset_id,location,status,schema_version,is_simulated,verified_at"),
    supabase.from("provisioning_jobs").select("company_id,status,attempts,last_error_code,created_at").order("created_at", { ascending: false }).limit(20),
    isAdmin ? supabase.from("usage_events").select("kind,quantity,unit,bytes_processed,bytes_billed,estimated_cost_usd").eq("workspace_id", ctx.workspace.id).limit(1000) : Promise.resolve({ data: [] }),
    isAdmin ? supabase.from("audit_logs").select("action,target_type,created_at,actor_type").eq("workspace_id", ctx.workspace.id).order("created_at", { ascending: false }).limit(20) : Promise.resolve({ data: [] }),
  ]);
  const usageByKind = new Map<string, { n: number; q: number; unit: string; bytes: number; cost: number }>();
  for (const u of usage ?? []) {
    const e = usageByKind.get(u.kind) ?? { n: 0, q: 0, unit: u.unit, bytes: 0, cost: 0 };
    e.n++;
    e.q += Number(u.quantity);
    e.bytes += Number(u.bytes_billed ?? 0);
    e.cost += Number(u.estimated_cost_usd ?? 0);
    usageByKind.set(u.kind, e);
  }
  const name = (id: string) => ctx.companies.find((c) => c.id === id)?.name ?? id;
  const theme = (await cookies()).get("theme")?.value ?? "light";
  const team = isAdmin ? await loadTeam(getPool(), ctx.userId, ctx.workspace.id) : null;
  const ownCompanies = ctx.companies.filter((c) => c.workspace_id === ctx.workspace.id);

  return (
    <div className="space-y-6">
      <div>
        <a href="/app/companies" className="text-sm text-brand-700 hover:underline">{t("← All companies")}</a>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Account settings")}</h1>
      </div>
      {sp.saved && <Notice tone="green">{t("Saved.")}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      <div className="grid gap-4 md:grid-cols-2">
        <Card title={t("Your account")}>
          <div className="flex items-center gap-3">
            {profile.avatarUrl
              ? <img src={profile.avatarUrl} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full" />
              : <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white" aria-hidden>{((profile.name ?? ctx.email)[0] ?? "?").toUpperCase()}</span>}
            <div className="min-w-0">
              {profile.name && <p className="truncate text-sm font-medium text-gray-900">{profile.name}</p>}
              <p className={profile.name ? "truncate text-xs text-gray-500" : "truncate text-sm font-medium text-gray-900"}>{ctx.email}</p>
            </div>
          </div>
          <p className="mt-2 text-xs text-gray-500">{t("Sign-in methods:")} {methods.join(", ")}</p>
          <p className="mt-1 text-xs text-gray-500">{t("Role in this workspace:")} {t(ctx.workspace.role)}</p>
          <a className="mt-3 inline-block text-sm text-brand-700" href="/forgot-password">{t("Change password")}</a>
        </Card>
        {authOptions.passkeys && (
          <Card title={t("Passkeys")}>
            <PasskeysManager />
          </Card>
        )}
        <Card title={t("Workspace")}>
          {isAdmin ? (
            <form action={renameWorkspaceAction} className="space-y-3">
              <input type="hidden" name="workspace_id" value={ctx.workspace.id} />
              <Field label={t("Workspace name")} name="name" required defaultValue={ctx.workspace.name} />
              <Button variant="secondary">{t("Save")}</Button>
            </form>
          ) : <p className="text-sm">{ctx.workspace.name}</p>}
        </Card>
        <Card title={t("Appearance")}>
          <form action={setThemeAction} id="appearance" className="space-y-3 text-sm" data-testid="appearance">
            <fieldset className="flex flex-wrap gap-4">
              <legend className="mb-2 text-xs text-gray-500">{t("Theme")}</legend>
              {([["light", tk("Light")], ["dark", tk("Dark")], ["system", tk("Same as my device")]] as const).map(([v, label]) => (
                <label key={v} className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="theme" value={v} defaultChecked={theme === v} />
                  {t(label)}
                </label>
              ))}
            </fieldset>
            <Button variant="secondary">{t("Save")}</Button>
          </form>
        </Card>
      </div>


      {team && (
        <section id="users" className="space-y-4 rounded-xl border border-gray-200 bg-white p-5" data-testid="users">
          <div>
            <h2 className="text-base font-semibold">{t("Users")}</h2>
            <p className="text-sm text-gray-600">{t("Give other people access to the companies you choose. They see nothing else.")}</p>
          </div>
          {sp.users_error && <Notice tone="red">{t(sp.users_error)}</Notice>}
          {sp.users_saved && <Notice tone="green">{t("Saved.")}</Notice>}
          {sp.invited && (
            <Notice tone="green">
              {t("Done. Tell {who} to open {url} (or log in, if they already have an account) with this email. The chosen companies appear in their list right away.", { who: sp.invited, url: `${cfg.appUrl}/signup` })}
            </Notice>
          )}

          {ownCompanies.length === 0 ? (
            <p className="text-sm text-gray-600">{t("Add a company first.")}</p>
          ) : (
            <form action={inviteUserAction} className="space-y-4 rounded-lg border border-gray-200 p-4 text-sm" data-testid="invite-form">
              <h3 className="font-semibold">{t("Add a person")}</h3>
              <Field label={t("Their email")} name="email" type="email" required />
              <fieldset className="space-y-2">
                <legend className="mb-1 font-medium text-gray-800">{t("What can they do?")}</legend>
                <label className="flex cursor-pointer items-start gap-2">
                  <input type="radio" name="role" value="company_viewer" defaultChecked className="mt-1" />
                  <span><strong>{t("Viewer")}</strong> — {t("sees the dashboard and data, cannot change anything.")}</span>
                </label>
                <label className="flex cursor-pointer items-start gap-2">
                  <input type="radio" name="role" value="company_admin" className="mt-1" />
                  <span><strong>{t("Editor")}</strong> — {t("also connects sources, uploads files and changes company settings. Cannot delete companies or add people.")}</span>
                </label>
              </fieldset>
              <fieldset className="space-y-1.5">
                <legend className="mb-1 font-medium text-gray-800">{t("Which companies?")}</legend>
                {ownCompanies.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" name="company" value={c.id} defaultChecked={ownCompanies.length === 1 || c.id === ctx.company?.id} />
                    {c.name}
                  </label>
                ))}
              </fieldset>
              <Button>{t("Give access")}</Button>
            </form>
          )}

          {team.members.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold">{t("People with access")}</h3>
              {team.members.map((m) => (
                <div key={m.userId} className="rounded-lg border border-gray-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-gray-900">{m.email}</span>
                    <form action={removeMemberAction}>
                      <input type="hidden" name="user_id" value={m.userId} />
                      <button className="text-xs text-red-700 hover:underline">{t("Remove from all companies")}</button>
                    </form>
                  </div>
                  <ul className="mt-2 divide-y divide-gray-100">
                    {m.companies.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <span>{c.name}</span>
                        <form action={setMemberAccessAction} className="flex items-center gap-2">
                          <input type="hidden" name="user_id" value={m.userId} />
                          <input type="hidden" name="company_id" value={c.id} />
                          <select name="role" defaultValue={c.role} className="rounded-lg border border-gray-300 px-3 py-2 text-xs" aria-label={t("Role in {name}", { name: c.name })}>
                            <option value="company_viewer">{t("Viewer")}</option>
                            <option value="company_admin">{t("Editor")}</option>
                            <option value="remove">{t("No access")}</option>
                          </select>
                          <button className="inline-flex items-center justify-center min-h-11 rounded-xl border border-gray-300 px-4 py-2 text-[15px] hover:bg-gray-50">{t("Save")}</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {team.invitations.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{t("Waiting to sign up")}</h3>
              <ul className="divide-y divide-gray-100 text-sm">
                {team.invitations.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-medium">{i.email}</span> · {t(ROLE_LABEL[i.role])} · {i.companies.map((c) => c.name).join(", ")}
                      <span className="block text-xs text-gray-500">{t("Valid until {date}. Access starts when they sign up with this email.", { date: i.expiresAt })}</span>
                    </span>
                    <form action={revokeInvitationAction}>
                      <input type="hidden" name="invitation_id" value={i.id} />
                      <button className="text-xs text-red-700 hover:underline">{t("Cancel")}</button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <details className="rounded-xl border border-gray-200 bg-white p-5" data-testid="advanced">
        <summary className="cursor-pointer text-base font-semibold">{t("Advanced (administrator / developer)")}</summary>
        <div className="mt-4 space-y-6 text-sm">
          <div className="flex flex-wrap gap-2">
            <Badge tone={cfg.warehouseMode === "bigquery" ? "green" : "amber"}>Warehouse: {cfg.warehouseMode === "bigquery" ? "BigQuery (real)" : "local simulated (not BigQuery)"}</Badge>
            {cfg.warehouseMode === "bigquery" && <Badge tone={cfg.bigquery.billingApproved ? "green" : "red"}>Billing approved: {String(cfg.bigquery.billingApproved)}</Badge>}
            <Badge tone={googleOAuthConfigured(cfg) ? "green" : "gray"}>Google OAuth: {googleOAuthConfigured(cfg) ? "configured" : "not configured"}</Badge>
            <Badge tone="gray">Max bytes billed per query: {cfg.bigquery.maxBytesBilled.toLocaleString("en-US")}</Badge>
          </div>
          <div>
            <h3 className="mb-2 font-semibold">Resource registry (company → dataset)</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-gray-500"><tr><th className="py-1">Company</th><th>Provider</th><th>Project</th><th>Dataset</th><th>Location</th><th>Status</th><th>Schema</th><th>Verified</th></tr></thead>
                <tbody className="divide-y divide-gray-100 font-mono">
                  {(resources ?? []).map((r) => (
                    <tr key={r.dataset_id}><td className="py-1 font-sans">{name(r.company_id)}</td><td>{r.provider}{r.is_simulated ? " (simulated)" : ""}</td><td>{r.project_id}</td><td>{r.dataset_id}</td><td>{r.location}</td><td>{r.status}</td><td>v{r.schema_version}</td><td>{r.verified_at?.slice(0, 19) ?? "—"}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <h3 className="mb-2 font-semibold">Provisioning jobs</h3>
            <ul className="space-y-1 text-xs">{(jobs ?? []).map((j, i) => <li key={i}>{name(j.company_id)} — {j.status} (attempts {j.attempts}){j.last_error_code ? ` — ${j.last_error_code}` : ""}</li>)}</ul>
          </div>
          {isAdmin && (
            <div>
              <h3 className="mb-2 font-semibold">Usage (this workspace)</h3>
              <p className="mb-2 text-xs text-gray-500">Costs here are <strong>estimates</strong> at list price for bytes billed by BigQuery queries, not your actual bill. The monthly free tier applies per billing account and is not subtracted. Actual cost comes from Cloud Billing export (not set up in Phase 1). In local mode no cloud cost is incurred.</p>
              <table className="text-xs"><tbody>
                {[...usageByKind.entries()].map(([k, v]) => <tr key={k}><td className="pr-4">{k}</td><td className="pr-4">{v.n} events</td><td className="pr-4">{v.q.toLocaleString("en-US")} {v.unit}</td><td className="pr-4">{v.bytes.toLocaleString("en-US")} bytes billed</td><td>est. ${v.cost.toFixed(4)}</td></tr>)}
              </tbody></table>
            </div>
          )}
          {isAdmin && (
            <div>
              <h3 className="mb-2 font-semibold">Recent audit log</h3>
              <ul className="space-y-1 text-xs">{(audit ?? []).map((a, i) => <li key={i}>{a.created_at.slice(0, 19)} — {a.actor_type} — {a.action}</li>)}</ul>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
