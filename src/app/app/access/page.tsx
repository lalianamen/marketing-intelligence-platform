import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadCompanyPeople } from "@/server/team/team";
import { Badge, Card, Notice } from "@/components/ui";
import { ConfirmButton } from "@/components/ConfirmButton";
import { DEFAULT_CLIENT_TABS, GRANTABLE_TABS, TABS, type TabKey } from "@/lib/tabs";
import { getT } from "@/server/i18n";
import type { TFunction } from "@/lib/i18n";
import { inviteClientAction, revokeClientInvitationAction, setRoleAction, setTabsAction, startPreviewAction } from "./actions";
import { PageHelp } from "@/components/ServiceInfo";

// Agency mode: who sees this company, and which tabs. Owner / admin of the workspace only.

const LABEL = new Map(TABS.map((t) => [t.key, t.label]));
const HINT = new Map(TABS.map((t) => [t.key, t.hint]));

function TabTicks({ name = "tab", checked, t, compact }: { name?: string; checked: TabKey[]; t: TFunction; compact?: boolean }) {
  return (
    <div className={`grid gap-2 ${compact ? "sm:grid-cols-4" : "sm:grid-cols-2"}`}>
      {GRANTABLE_TABS.map((k) => (
        <label key={k} className="flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
          <input type="checkbox" name={name} value={k} defaultChecked={checked.includes(k)} className="h-4 w-4" />
          <span>
            {t(LABEL.get(k)!)}
            {!compact && <span className="block text-xs text-gray-500">{t(HINT.get(k)!)}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

const roleText = (r: string, t: TFunction) => (r === "company_admin" ? t("View and change") : t("View only"));
const tabsText = (tabs: TabKey[] | null, t: TFunction) => (tabs ? tabs.map((k) => t(LABEL.get(k)!)).join(", ") : t("All tabs"));

export default async function AccessPage({ searchParams }: { searchParams: Promise<{ invited?: string; saved?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("access");
  const company = ctx.company;
  const { members, invitations } = await loadCompanyPeople(getPool(), ctx.userId, company.workspace_id, company.id);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Access")}</h1>
        <p className="text-sm text-gray-600">{t("Invite your client or a teammate to {company} and choose which tabs they see. Your other companies stay hidden from them.", { company: company.name })}</p>
      </div>
      <PageHelp id="access" t={t} />
      {sp.invited && <Notice tone="green">{t("Invitation saved for {email}. They get access when they sign in or sign up with this email.", { email: sp.invited })}</Notice>}
      {sp.saved && <Notice tone="green">{t("Saved.")}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Card title={t("Invite to this company")}>
          <form action={inviteClientAction} className="space-y-4" data-testid="invite-client">
            <label className="block">
              <span className="text-sm font-medium text-gray-800">{t("Email")}</span>
              <input type="email" name="email" required autoComplete="off" placeholder="client@example.com" className="mt-1 block min-h-11 w-full rounded-lg border border-gray-300 px-3 text-sm" />
            </label>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-gray-800">{t("What they may do")}</legend>
              <label className="flex items-center gap-2 text-sm"><input type="radio" name="role" value="company_viewer" defaultChecked className="h-4 w-4" /> {t("View only (client)")}</label>
              <label className="flex items-center gap-2 text-sm"><input type="radio" name="role" value="company_admin" className="h-4 w-4" /> {t("View and change (teammate: connects sources, publishes)")}</label>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-gray-800">{t("Tabs they see")}</legend>
              <TabTicks checked={DEFAULT_CLIENT_TABS} t={t} />
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-brand-600 px-4 text-[15px] font-semibold text-white hover:bg-brand-700">{t("Send invitation")}</button>
              <button formAction={startPreviewAction} formNoValidate className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 text-[15px] ring-1 ring-gray-300 hover:bg-gray-50" data-testid="preview-as-client">{t("View as client")}</button>
            </div>
            <p className="text-xs text-gray-500">{t("“View as client” opens this company with the ticked tabs, read only, so you see exactly what they will see.")}</p>
          </form>
        </Card>

        <div className="space-y-4">
          <Card title={t("Who sees this company")}>
            <ul className="divide-y divide-gray-100 text-sm">
              <li className="flex justify-between gap-2 py-2"><span>{t("You and your workspace team")}</span><span className="text-gray-500">{t("All tabs")}</span></li>
              {members.map((m) => (
                <li key={m.userId} className="flex flex-wrap justify-between gap-2 py-2"><span>{m.email}</span><span className="text-gray-500">{tabsText(m.tabs, t)}</span></li>
              ))}
              {invitations.map((i) => (
                <li key={i.id} className="flex flex-wrap justify-between gap-2 py-2"><span>{i.email} <Badge tone="amber">{t("invited")}</Badge></span><span className="text-gray-500">{tabsText(i.tabs, t)}</span></li>
              ))}
            </ul>
          </Card>
          <p className="rounded-xl bg-gray-100 p-4 text-xs leading-relaxed text-gray-700">{t("A hidden tab is closed on the server too: a direct link does not open it. Only you and your workspace admins see the Access tab.")}</p>
        </div>
      </div>

      {members.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">{t("People with access")}</h2>
          {members.map((m) => (
            <div key={m.userId} className="rounded-xl border border-gray-200 bg-white p-4" data-testid="company-person">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-gray-900">{m.email}</p>
                  <p className="text-xs text-gray-500">{roleText(m.role, t)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <form action={setRoleAction}>
                    <input type="hidden" name="user_id" value={m.userId} />
                    <input type="hidden" name="role" value={m.role === "company_admin" ? "company_viewer" : "company_admin"} />
                    <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 text-[15px] ring-1 ring-gray-300 hover:bg-gray-50">{m.role === "company_admin" ? t("Make view only") : t("Allow changes")}</button>
                  </form>
                  <ConfirmButton
                    action={setRoleAction}
                    fields={{ user_id: m.userId, role: "remove" }}
                    label={t("Remove access")}
                    title={t("Remove {email} from {company}?", { email: m.email, company: company.name })}
                    lines={[t("They will no longer see this company. You can invite them again later.")]}
                    confirmLabel={t("Remove access")}
                    pendingLabel={t("Removing…")}
                  />
                </div>
              </div>
              <form action={setTabsAction} className="space-y-2">
                <input type="hidden" name="user_id" value={m.userId} />
                <TabTicks checked={m.tabs ?? GRANTABLE_TABS} t={t} compact />
                <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 text-[15px] font-medium ring-1 ring-gray-300 hover:bg-gray-50">{t("Save tabs")}</button>
              </form>
            </div>
          ))}
        </section>
      )}

      {invitations.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">{t("Open invitations")}</h2>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white text-sm">
            {invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <span>{i.email} · {roleText(i.role, t)} · {tabsText(i.tabs, t)} · {t("until {date}", { date: i.expiresAt })}</span>
                <form action={revokeClientInvitationAction}>
                  <input type="hidden" name="invitation_id" value={i.id} />
                  <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-white px-4 py-2 text-[15px] text-red-700 ring-1 ring-gray-300 hover:bg-red-50">{t("Cancel invitation")}</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
