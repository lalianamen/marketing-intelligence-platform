import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getLocale, getT } from "@/server/i18n";
import { leadSettings, leadSummary, LIST_MAX, listLeads, type Lead, type LeadView } from "@/server/leads";
import { leadSources } from "@/server/leadSources";
import { listStudioAccounts } from "@/server/studio/accounts";
import { emailConfigured } from "@/server/email/resend";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { metaOAuthConfigured } from "@/server/config";
import { FORM_PLACES, isLeadStatus, KIND_LABEL, LEAD_STATUSES, showPhone, SOURCE_LABEL, STATUS_LABEL, type LeadSource } from "@/lib/leads";
import { fmtInt, fmtMoney } from "@/lib/format";
import { INTL_TAG } from "@/lib/i18n";
import { ConfirmButton } from "@/components/ConfirmButton";
import { PageHelp } from "@/components/ServiceInfo";
import { ScrollX } from "@/components/ScrollX";
import { SubmitButton } from "@/components/SubmitButton";
import { AppLink } from "@/components/AppLink";
import { Badge, Card, EmptyState, Notice, PageHeader } from "@/components/ui";
import { LeadSourcesCard } from "./Sources";
import { addLeadAction, checkLeadsAction, eraseLeadAction, saveLeadAction } from "./actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Requests and calls: everyone who contacted the business, from every source, in one list.
// Whoever still waits for an answer comes first: that is where the money is lost.

const input = "mt-1 block min-h-11 w-full rounded-lg border border-gray-300 px-3 py-2 text-[15px]";
const act = "inline-flex min-h-11 items-center justify-center rounded-xl px-5 text-[15px] font-semibold";
const TONE = { new: "amber", talking: "blue", booked: "blue", won: "green", lost: "gray" } as const;
const PLACES = new Set<string>(Object.values(FORM_PLACES));

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ show?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const [t, locale, ctx] = [await getT(), await getLocale(), await getCompanyContext("leads")];
  const db = getPool();
  const id = ctx.company.id;
  const view: LeadView = sp.show === "all" || isLeadStatus(sp.show) ? (sp.show as LeadView) : "new";
  const [cfg, leads, sum, settings, sources, accounts] = await Promise.all([
    loadConfigWithKeys(db), listLeads(db, id, view), leadSummary(db, id), leadSettings(db, { companyId: id, workspaceId: ctx.company.workspace_id }, locale), leadSources(db, id), listStudioAccounts(db, id),
  ]);
  const manage = ctx.access === "manage";
  const when = (v: string | Date) => new Date(v).toLocaleString(INTL_TAG[locale], { dateStyle: "medium", timeStyle: "short", timeZone: ctx.company.timezone });
  const channel = (source: LeadSource, name: string | null) => (name ? (PLACES.has(name) ? t(name) : name) : t(SOURCE_LABEL[source]));
  const total = Object.values(sum.counts).reduce((a, b) => a + b, 0);
  const money = sum.channels.reduce((a, c) => a + c.money, 0);
  const people = sum.channels.reduce((a, c) => a + c.leads, 0);
  const missed = sum.channels.reduce((a, c) => a + c.missed, 0);
  const won = sum.channels.reduce((a, c) => a + c.won, 0);

  const sourcesCard = (
    <LeadSourcesCard
      t={t} manage={manage} show={view} appUrl={cfg.appUrl} settings={settings} sources={sources} when={when} company={{ id, type: ctx.company.business_type }}
      metaReady={metaOAuthConfigured(cfg)} metaLeads={accounts.some((a) => a.platform === "facebook_page" && a.status === "connected" && a.details.leads === true)}
      metaAds={accounts.some((a) => a.platform === "meta_ads" && a.status === "connected")} emailReady={emailConfigured(cfg.email)}
    />
  );
  return (
    <div className="space-y-5">
      <PageHeader
        title={t("Requests and calls")}
        subtitle={t("Everyone who called or left a request, in one list. Those still waiting for an answer come first.")}
        actions={manage && sources.length > 0 ? (
          <form action={checkLeadsAction}><input type="hidden" name="show" value={view} /><SubmitButton pendingText={t("Checking…")}>{t("Check now")}</SubmitButton></form>
        ) : undefined}
      />
      <PageHelp id="leads" t={t} />
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}

      {total === 0 ? (
        <>
          <EmptyState title={t("No requests yet")}>
            <p>{t("Put the link to your request page where people find you. The first request appears here and comes to your e-mail.")}</p>
          </EmptyState>
          {sourcesCard}
        </>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="leads-summary">
            {([
              [t("Waiting for an answer"), fmtInt(sum.waiting), sum.waiting > 0],
              [t("People in 30 days"), fmtInt(people), false],
              [t("Missed calls in 30 days"), fmtInt(missed), false],
              [t("Paid in 30 days"), `${fmtInt(won)} · ${fmtMoney(money, "USD").replace(/\.00$/, "")}`, false],
            ] as const).map(([name, value, hot]) => (
              <div key={name} className={`rounded-2xl border p-4 ${hot ? "border-amber-300 bg-amber-50" : "border-gray-200 bg-white"}`}>
                <dt className="text-sm text-gray-600">{name}</dt>
                <dd className="mt-1 text-2xl font-bold text-gray-900">{value}</dd>
              </div>
            ))}
          </dl>

          <nav aria-label={t("Show")} className="flex flex-wrap gap-2">
            {([...LEAD_STATUSES, "all"] as const).map((s) => (
              <AppLink key={s} href={`/app/leads?show=${s}`} aria-current={view === s ? "page" : undefined} className={`flex min-h-11 items-center rounded-xl px-3.5 text-[15px] font-medium ${view === s ? "bg-brand-600 text-white" : "bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50"}`}>
                {s === "all" ? t("All") : t(STATUS_LABEL[s])}{s !== "all" && ` · ${fmtInt(sum.counts[s])}`}
              </AppLink>
            ))}
          </nav>

          {leads.length === 0 ? (
            <EmptyState title={view === "new" ? t("Nobody is waiting: everyone got an answer") : t("Nothing here yet")}><p>{t("New requests appear here by themselves.")}</p></EmptyState>
          ) : (
            leads.map(card)
          )}
          {leads.length === LIST_MAX && <p className="text-sm text-gray-500">{t("The latest {n} are shown.", { n: LIST_MAX })}</p>}

          {sum.channels.length > 0 && (
            <Card title={t("What brings people, last 30 days")}>
              <ScrollX>
                <table className="w-full min-w-[32rem] text-left text-sm" data-testid="leads-channels">
                  <thead className="text-gray-500">
                    <tr>{[t("Where from"), t("People"), t("Missed calls"), t("Paid jobs"), t("Money")].map((h, i) => <th key={h} className={`py-2 font-medium ${i ? "text-right" : ""}`}>{h}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {sum.channels.map((c) => (
                      <tr key={`${c.source}|${c.channel}`}>
                        <td className="py-2 pr-3 font-medium text-gray-900">{channel(c.source, c.channel)}</td>
                        <td className="py-2 text-right">{fmtInt(c.leads)}</td>
                        <td className="py-2 text-right">{fmtInt(c.missed)}</td>
                        <td className="py-2 text-right">{fmtInt(c.won)}</td>
                        <td className="py-2 text-right font-semibold">{fmtMoney(c.money, "USD")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollX>
              <p className="mt-2 text-xs text-gray-500">{t("Paid and money are what you marked in the list.")}</p>
            </Card>
          )}
        </>
      )}

      {manage && (
        <details id="add" className="scroll-mt-24 rounded-2xl border border-gray-200 bg-white px-5 shadow-sm" data-testid="lead-add">
          <summary className="flex min-h-14 cursor-pointer items-center text-[15px] font-semibold text-brand-700">{t("Add a person by hand")}</summary>
          <form action={addLeadAction} className="grid gap-4 pb-5 sm:grid-cols-2">
            <input type="hidden" name="show" value={view} />
            <p className="text-sm text-gray-600 sm:col-span-2">{t("For those who called your usual number, wrote on Yelp or came by: then the table shows all your customers, not only those from the internet.")}</p>
            <label className="text-sm font-medium text-gray-800">{t("Name")}<input name="name" maxLength={200} className={input} /></label>
            <label className="text-sm font-medium text-gray-800">{t("Phone")}<input name="phone" type="tel" maxLength={40} placeholder="(213) 555-0100" className={input} /></label>
            <label className="text-sm font-medium text-gray-800">{t("E-mail")}<input name="email" type="email" maxLength={200} className={input} /></label>
            <label className="text-sm font-medium text-gray-800">{t("How they contacted you")}
              <select name="kind" className={input}><option value="call">{t("Phone call")}</option><option value="message">{t("Message")}</option><option value="form">{t("Request")}</option></select>
            </label>
            <label className="text-sm font-medium text-gray-800">{t("Where they found you")}<input name="channel" maxLength={160} list="lead-channels" placeholder="Yelp" className={input} /></label>
            <datalist id="lead-channels">{["Yelp", "Google Maps", "Instagram", "Facebook", ...sum.channels.map((c) => c.channel).filter((c): c is string => Boolean(c))].filter((v, i, a) => a.indexOf(v) === i).map((v) => <option key={v} value={v} />)}</datalist>
            <label className="text-sm font-medium text-gray-800">{t("What they need")}<input name="message" maxLength={2000} className={input} /></label>
            <div><SubmitButton pendingText={t("Saving…")}>{t("Add")}</SubmitButton></div>
          </form>
        </details>
      )}
      {total > 0 && sourcesCard}
    </div>
  );

  function card(l: Lead) {
    const phone = showPhone(l.phoneKey, l.phone);
    return (
      <Card key={l.id}>
        <div id={`l-${l.id}`} className="scroll-mt-24" data-testid="lead">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={l.missed ? "red" : "gray"}>{l.missed ? t("Missed call") : t(KIND_LABEL[l.kind])}</Badge>
            <Badge tone={TONE[l.status]}>{t(STATUS_LABEL[l.status])}</Badge>
            {l.times > 1 && <Badge tone="blue">{t("Contacted you {n} times", { n: l.times })}</Badge>}
            <span className="text-gray-500">{when(l.receivedAt)}</span>
          </div>
          <p className="mt-2 text-xl font-bold text-gray-900">{l.name || phone || l.email || t("No contact details")}</p>
          <p className="text-sm text-gray-600">{[l.name && phone, l.name || phone ? l.email : null, l.city, channel(l.source, l.channel), l.seconds ? t("{n} min call", { n: Math.max(1, Math.round(l.seconds / 60)) }) : null].filter(Boolean).join(" · ")}</p>
          {l.message && <p className="mt-2 whitespace-pre-line text-[15px] text-gray-900">{l.message}</p>}
          {!manage && l.note && <p className="mt-2 text-sm text-gray-600">{l.note}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {l.phoneKey && <a href={`tel:${l.phoneKey}`} className={`${act} bg-brand-600 text-white hover:bg-brand-700`}>{t("Call back")}</a>}
            {l.phoneKey && <a href={`sms:${l.phoneKey}`} className={`${act} bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50`}>{t("Send a text")}</a>}
            {l.email && <a href={`mailto:${encodeURIComponent(l.email)}`} className={`${act} bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50`}>{t("E-mail")}</a>}
          </div>
          {manage && (
            <>
              <form action={saveLeadAction} className="mt-4 grid items-end gap-3 border-t border-gray-100 pt-4 sm:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1.4fr)_auto]">
                <input type="hidden" name="id" value={l.id} />
                <input type="hidden" name="show" value={view} />
                <label className="text-sm font-medium text-gray-800">{t("How it went")}
                  <select name="status" defaultValue={l.status} className={input}>{LEAD_STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_LABEL[s])}</option>)}</select>
                </label>
                <label className="text-sm font-medium text-gray-800">{t("If paid, how much, $")}<input name="amount" inputMode="decimal" defaultValue={l.amount ?? ""} placeholder="450" className={input} /></label>
                <label className="text-sm font-medium text-gray-800">{t("Your note")}<input name="note" maxLength={1000} defaultValue={l.note ?? ""} className={input} /></label>
                <div className="pb-0.5"><SubmitButton pendingText={t("Saving…")}>{t("Save")}</SubmitButton></div>
              </form>
              <div className="mt-2">
                <ConfirmButton
                  action={eraseLeadAction} fields={{ id: l.id, show: view }} label={t("Erase")} title={t("Erase this request?")}
                  lines={[t("The name, phone and text are erased for good, for every request from this number. Use it when a person asks to delete their data, or for spam.")]} confirmLabel={t("Erase")} pendingLabel={t("Erasing…")}
                />
              </div>
            </>
          )}
        </div>
      </Card>
    );
  }
}
