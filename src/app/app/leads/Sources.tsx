import type { ReactNode } from "react";
import type { TFunction } from "@/lib/i18n";
import { FORM_PLACES, type FormPlace } from "@/lib/leads";
import { metaLeadsUrl } from "@/lib/studio/guides";
import { formUrl, type LeadSettings } from "@/server/leads";
import type { LeadSourceRow } from "@/server/leadSources";
import { CopyField } from "@/components/CopyField";
import { PriceBadge } from "@/components/ServiceInfo";
import { SubmitButton } from "@/components/SubmitButton";
import { AppLink } from "@/components/AppLink";
import { Badge, Card } from "@/components/ui";
import { leadSettingsAction } from "./actions";

// "Where requests come from": what already works, what one press switches on, and what each costs.

interface Props {
  t: TFunction;
  manage: boolean;
  show: string;
  appUrl: string;
  company: { id: string; type: string };
  settings: LeadSettings;
  sources: LeadSourceRow[];
  when: (v: Date) => string;
  metaReady: boolean;
  metaAds: boolean;
  metaLeads: boolean;
  emailReady: boolean;
}

const link = "inline-flex min-h-11 items-center rounded-xl bg-white px-4 text-[15px] font-semibold text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50";

export function LeadSourcesCard({ t, manage, show, appUrl, company, settings, sources, when, metaReady, metaAds, metaLeads, emailReady }: Props) {
  const of = (s: LeadSourceRow["source"]) => sources.filter((x) => x.source === s);
  const url = (p?: FormPlace) => formUrl(appUrl, settings.token, p);
  const local = company.type === "local_service" || company.type === "retail_store";
  const state = (list: LeadSourceRow[]) =>
    list.map((s) => (
      <p key={s.ref} className={`text-sm ${s.error ? "text-red-700" : "text-gray-600"}`}>
        {s.account_name ? `${s.account_name}: ` : ""}{s.error ? t("the last check did not work: {why}", { why: t(s.error) }) : s.last_at ? t("checked {when}", { when: when(s.last_at) }) : t("the first check is on its way")}
      </p>
    ));
  const toggle = (name: "form_on" | "alerts", on: boolean, turnOn: string, turnOff: string) => manage && (
    <form action={leadSettingsAction}>
      <input type="hidden" name="show" value={show} />
      <input type="hidden" name={name} value={on ? "0" : "1"} />
      <SubmitButton pendingText={t("Saving…")}>{on ? turnOff : turnOn}</SubmitButton>
    </form>
  );
  return (
    <div id="sources" className="scroll-mt-24">
      <Card title={t("Where requests come from")}>
        <div className="divide-y divide-gray-100">
          <Row title={t("Your request page")} badge={<><Badge tone="green">{t("Free")}</Badge>{settings.formOn ? <Badge tone="green">{t("On")}</Badge> : <Badge tone="gray">{t("Off")}</Badge>}</>}>
            <p>{t("A person leaves a name and phone, and you call back. The page speaks English, Spanish, Russian and Armenian. Put its link where people find you; each place has its own, so you see what brings customers.")}</p>
            {settings.formOn && (
              <>
                <div className="grid gap-x-6 sm:grid-cols-2" data-testid="form-links">
                  {(Object.keys(FORM_PLACES) as FormPlace[]).map((p) => <CopyField key={p} label={t(FORM_PLACES[p])} value={url(p)} />)}
                </div>
                <details className="text-sm">
                  <summary className="min-h-10 cursor-pointer py-2 font-medium text-brand-700">{t("Show the form right on your website")}</summary>
                  <p>{t("Give this line to whoever looks after your website, or paste it into the \"HTML\" block of your site builder.")}</p>
                  <CopyField label={t("Code for the website")} value={`<iframe src="${url("site")}" style="width:100%;height:720px;border:0" title="Request"></iframe>`} />
                </details>
              </>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {settings.formOn && <a href={url()} target="_blank" rel="noopener noreferrer" className={link}>{t("Open the page")} ↗</a>}
              {toggle("form_on", settings.formOn, t("Switch the page on"), t("Switch the page off"))}
            </div>
          </Row>

          <Row title={t("Forms in Facebook and Instagram ads")} badge={<><PriceBadge id="meta_ads" t={t} />{metaLeads && <Badge tone="green">{t("Connected")}</Badge>}</>}>
            <p>{t("A person taps the ad and leaves a phone without leaving Facebook or Instagram; the request comes here. You pay only for the ad itself.")}</p>
            {state(of("meta_form"))}
            {metaLeads ? (
              <><p>{t("To make such an ad: Media library → a file → Place → the goal \"Requests right in Facebook and Instagram\".")}</p><AppLink href="/app/studio" className={link}>{t("Open the Media library")}</AppLink></>
            ) : manage && metaReady ? (
              <>
                <a href={metaAds ? metaLeadsUrl(company.id) : "/app/connections/meta"} className={link}>{metaAds ? t("Allow requests") : t("Connect Facebook and Instagram")}</a>
                {metaAds && <p className="text-xs text-gray-500">{t("If Facebook shows \"Invalid Scopes\", the platform administrator has to add two permissions first: Platform setup → Facebook and Instagram.")}</p>}
              </>
            ) : null}
          </Row>

          {local && (
            <Row title={t("Google Local Services")} badge={<>{of("google_lsa").length > 0 && <Badge tone="green">{t("Connected")}</Badge>}</>}>
              <p>{t("The block \"Google Guaranteed\" above the usual search ads. Google takes money for a request, not for a click. Calls, messages and bookings come here by themselves through your Google Ads.")}</p>
              {state(of("google_lsa"))}
              {of("google_lsa").length === 0 && manage && <AppLink href="/app/connections/new" className={link}>{t("Connect Google Ads")}</AppLink>}
            </Row>
          )}

          <Row title={t("Phone calls: CallRail")} badge={<><PriceBadge id="callrail" t={t} />{of("callrail").length > 0 && <Badge tone="green">{t("Connected")}</Badge>}</>}>
            <p>{t("An ordinary phone does not tell the platform who called. CallRail gives a separate number for each place and passes the call to your phone. Then every call is here by itself, the missed ones too. It is a paid service; without it add calls by hand.")}</p>
            {state(of("callrail"))}
            {of("callrail").length === 0 && manage && <AppLink href="/app/connections/callrail" className={link}>{t("Connect CallRail")}</AppLink>}
          </Row>

          <Row title={t("Yelp and Google Maps")}>
            <p>{t("They do not give names and numbers of those who called or wrote to other programs. Answer there, and put the link to your request page into your profile: those requests come here.")}</p>
            <p className="flex flex-wrap gap-3">
              <a href="https://biz.yelp.com/" target="_blank" rel="noopener noreferrer" className={link}>{t("Open Yelp for Business")} ↗</a>
              <a href="https://business.google.com/" target="_blank" rel="noopener noreferrer" className={link}>{t("Open Google Business Profile")} ↗</a>
              <AppLink href="/app/search-ads?on=yelp" className={link}>{t("Ads on Yelp")}</AppLink>
            </p>
          </Row>

          <Row title={t("E-mail about a new request")} badge={settings.alerts ? <Badge tone="green">{t("On")}</Badge> : <Badge tone="gray">{t("Off")}</Badge>}>
            <p>{t("A letter comes to the owner right after a request or a missed call. People usually go with whoever answers first.")}</p>
            {!emailReady && <p className="text-amber-800">{t("E-mails are not set up on this server yet.")}</p>}
            {toggle("alerts", settings.alerts, t("Switch e-mails on"), t("Switch e-mails off"))}
          </Row>
        </div>
      </Card>
    </div>
  );
}

function Row({ title, badge, children }: { title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3 py-5 text-[15px] text-gray-700 first:pt-0 last:pb-0">
      <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold text-gray-900">{title} {badge}</h3>
      {children}
    </section>
  );
}
