import { getT } from "@/server/i18n";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { nextCache, quickFetch } from "@/server/studio/fileResults";
import { connectedYelpBusiness, listYelpPlans, loadYelpResults, loginName, refreshPlan } from "@/server/studio/yelpAds";
import type { CompanySummary } from "@/server/appContext";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CopyField } from "@/components/CopyField";
import { Rich } from "@/components/Rich";
import { SubmitButton } from "@/components/SubmitButton";
import { Card, Field, Notice } from "@/components/ui";
import { tk } from "@/lib/i18n";
import { STATUS_LABEL, suggestYelpText, YELP_ADS_URL, YELP_GOALS, yelpTracking, yelpWebsite, type YelpPlan } from "@/lib/studio/yelpAds";
import { deleteYelpPlanAction, launchYelpPlanAction, markYelpEndedAction, markYelpStartedAction, removeYelpLoginAction, saveYelpLoginAction, saveYelpPlanAction, stopYelpPlanAction } from "./yelpActions";

// Yelp tab of "Search ads": fill in a plan once → start it (in Yelp Ads by hand, or here with the
// company's own Yelp Ads API login) → visits and sales with its tag show under it.

const DONE: Record<string, string> = {
  started: tk("Marked as started. Visits and sales from Yelp are counted from today."),
  ended: tk("Marked as ended."),
  deleted: tk("The plan is deleted."),
  launched: tk("Yelp is creating the ad. It usually takes a few minutes; this page checks by itself."),
  stopped: tk("Yelp is ending the ad. It stops spending within a few minutes."),
  login: tk("The Yelp Ads API login is saved. Now ads can be started from here."),
  logout: tk("The Yelp Ads API login is removed."),
};

const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export async function YelpTab({ company, manage, sp }: { company: CompanySummary; manage: boolean; sp: { error?: string; saved?: string; done?: string } }) {
  const t = await getT();
  const db = getPool();
  const cfg = loadConfig();
  const [business, login] = await Promise.all([connectedYelpBusiness(db, company.id), loginName(db, company.id)]);
  let plans = await listYelpPlans(db, company.id);
  if (login && cfg.tokenEncryptionKey && plans.some((p) => p.status === "creating" || p.status === "ending")) {
    for (const p of plans.filter((x) => x.status === "creating" || x.status === "ending")) await refreshPlan(db, cfg.tokenEncryptionKey, quickFetch, company.id, p.id).catch(() => undefined);
    plans = await listYelpPlans(db, company.id);
  }
  const results = plans.some((p) => p.startedOn) ? await loadYelpResults(db, cfg, company.id, plans, { fetch: quickFetch, cache: nextCache }).catch(() => null) : null;
  const text = suggestYelpText(company.name, company.industry ?? null, null);

  return (
    <div className="space-y-5" data-testid="yelp-ads">
      <AutoRefresh active={plans.some((p) => p.status === "creating" || p.status === "ending")} everyMs={15000} />
      <p className="text-sm text-gray-600">{t("On Yelp you pay only when a person clicks your ad. The ad shows above other businesses when people look for what you do near them.")}</p>
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.done && DONE[sp.done] && <Notice tone="green">{t(DONE[sp.done]!)}</Notice>}
      {!business && (
        <Notice tone="blue"><Rich text={t("Tip: [connect Yelp](/app/connections/yelp) too. Then the spend, clicks and calls from the ad come into the reports by themselves.")} /></Notice>
      )}

      {plans.length > 0 && (
        <section className="space-y-3" data-testid="yelp-plans">
          <h2 className="text-lg font-bold tracking-tight">{t("Your Yelp ads")}</h2>
          {plans.map((p) => (
            <PlanCard key={p.id} plan={p} t={t} manage={manage} api={login !== null} fresh={sp.saved === p.id} website={company.website} result={results?.byId[p.id] ?? null} currency={results?.currency ?? null} />
          ))}
        </section>
      )}

      {manage && (
        <Card title={t(plans.length > 0 ? "New Yelp ad" : "Make a Yelp ad")}>
          <form action={saveYelpPlanAction} className="space-y-4" data-testid="yelp-plan-form">
            <Field label={t("Budget for a month, $")} name="budget" type="number" required defaultValue="300" hint={t("Yelp's smallest is $25. The month's budget does not carry over to the next month.")} />
            <fieldset className="space-y-2">
              <legend className="text-[15px] font-medium text-gray-800">{t("What do you want most?")}</legend>
              {YELP_GOALS.map((g, i) => (
                <label key={g.id} className="flex items-start gap-2 text-sm">
                  <input type="radio" name="goal" value={g.id} defaultChecked={company.business_type === "local_service" ? g.id === "CALLS" : i === 1} className="mt-1" />
                  <span><span className="font-medium text-gray-900">{t(g.label)}</span> <span className="text-gray-500">{t(g.hint)}</span></span>
                </label>
              ))}
            </fieldset>
            <Field label={t("Show within, miles")} name="radius" type="number" defaultValue="15" hint={t("From 1 to 60 miles around the business.")} />
            <label className="block">
              <span className="text-[15px] font-medium text-gray-800">{t("Or only in these places")} <span className="font-normal text-gray-500">{t("(optional)")}</span></span>
              <textarea name="places" rows={3} placeholder={"91201\nGlendale, CA\nBurbank, CA"} className="mt-1.5 block w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-[15px] shadow-sm" />
              <span className="mt-1 block text-xs text-gray-500">{t("ZIP codes, cities or neighborhoods in the US, one per line. When filled, the radius is not used.")}</span>
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="hours" /> {t("Show the ad only while the business is open")}</label>
            <label className="block">
              <span className="text-[15px] font-medium text-gray-800">{t("Ad text")} <span className="font-normal text-gray-500">{t("(optional)")}</span></span>
              <textarea name="text" rows={3} maxLength={1500} defaultValue={text} className="mt-1.5 block w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-[15px] shadow-sm" />
              <span className="mt-1 block text-xs text-gray-500">{t("From 15 to 1500 characters, no web addresses. Empty: Yelp writes it from your page.")}</span>
            </label>
            <Field label={t("Last day")} name="ends" type="date" hint={t("Empty: runs until you end it.")} />
            {!business && <Field label={t("Link to your Yelp page")} name="business" placeholder="https://www.yelp.com/biz/your-business-city" hint={t("Needed only to start the ad from here.")} />}
            <SubmitButton>{t("Save the plan")}</SubmitButton>
            <p className="text-xs text-gray-500">{t("Saving spends nothing.")}</p>
          </form>
        </Card>
      )}

      {manage && (
        <Card title={t("Start ads from here (optional)")}>
          <div className="space-y-3 text-sm text-gray-700" data-testid="yelp-login">
            {login ? (
              <>
                <p>{t("Yelp Ads API login: {name}. The platform starts and ends Yelp ads itself.", { name: login })}</p>
                <form action={removeYelpLoginAction}><SubmitButton variant="danger">{t("Remove the login")}</SubmitButton></form>
              </>
            ) : (
              <>
                <p>{t("Yelp gives its Ads API only on request. Without it everything works too: you copy the values into Yelp Ads, it takes about 3 minutes.")}</p>
                <p><Rich text={t("To get it: write to Yelp ([business.yelp.com/advertise](https://business.yelp.com/advertise/) → Contact us) and ask for “Ads API credentials for my business”. Yelp sends a login and a password; paste them here.")} /></p>
                <form action={saveYelpLoginAction} className="space-y-3">
                  <Field label={t("Login")} name="username" required autoComplete="off" />
                  <Field label={t("Password")} name="password" type="password" required autoComplete="new-password" />
                  <SubmitButton>{t("Save the login")}</SubmitButton>
                </form>
              </>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

function PlanCard({ plan: p, t, manage, api, fresh, website, result, currency }: {
  plan: YelpPlan; t: Awaited<ReturnType<typeof getT>>; manage: boolean; api: boolean; fresh: boolean; website: string | null;
  result: { visits: number | null; sales: number | null; revenue: number | null } | null; currency: string | null;
}) {
  const goal = YELP_GOALS.find((g) => g.id === p.goal)!;
  const area = p.places.length > 0 ? p.places.join(", ") : t("{n} miles around the business", { n: p.radius ?? 15 });
  const site = yelpWebsite(website, p.id);
  const open = p.status === "draft" || p.status === "failed";
  return (
    <Card title={`${money(p.budgetCents)} ${t("a month")} · ${t(goal.label)}`} actions={<span className="text-sm font-medium text-gray-600">{t(STATUS_LABEL[p.status])}</span>}>
      <div className="space-y-3 text-sm text-gray-700" data-testid="yelp-plan">
        {p.problem && <Notice tone={p.status === "failed" ? "red" : "amber"}>{t(p.problem)}</Notice>}
        <p>{t("Where")}: {area}{p.openingHours ? ` · ${t("only while open")}` : ""}{p.endsOn ? ` · ${t("until {day}", { day: p.endsOn })}` : ""}</p>
        {result && (
          <p className="font-medium text-gray-900" data-testid="yelp-results">
            {t("Website visits from the ad")}: {result.visits ?? "—"} · {t("Sales")}: {result.sales ?? "—"}
            {result.revenue ? ` · ${result.revenue.toLocaleString("en-US")} ${currency ?? ""}` : ""}
          </p>
        )}
        {manage && open && (
          <details open={fresh || !api} className="space-y-3">
            <summary className="cursor-pointer font-semibold text-brand-700">{t("Start it in Yelp Ads (about 3 minutes)")}</summary>
            <ol className="list-decimal space-y-2 pl-5">
              <li><Rich text={t("Open [Yelp Ads]({link}) and sign in with your Yelp for Business account.", { link: YELP_ADS_URL })} /></li>
              <li>{t("Choose “Get more leads” or “Start advertising”, then copy in the values below.")}</li>
              <li>{t("Check the price Yelp shows and press Start there. Yelp charges the card in your Yelp account.")}</li>
              <li>{t("Come back and press “I started it”: from that day the platform counts what the ad brings.")}</li>
            </ol>
            <div className="grid gap-2 sm:grid-cols-2">
              <CopyField label={t("Budget for a month")} value={money(p.budgetCents)} />
              <CopyField label={t("Goal")} value={t(goal.label)} />
              <CopyField label={t("Where")} value={area} />
              {p.text && <CopyField label={t("Ad text")} value={p.text} />}
            </div>
            {site && (
              <div className="space-y-1">
                <CopyField label={t("Website link for your Yelp page")} value={site} />
                <p className="text-xs text-gray-500">{t("Optional: put it in biz.yelp.com → Business information → Website. Then the platform sees which visits and sales came from Yelp.")}</p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <a href={YELP_ADS_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl bg-red-600 px-5 py-2.5 text-[15px] font-semibold text-white hover:bg-red-700">{t("Open Yelp Ads")}</a>
              <form action={markYelpStartedAction}><input type="hidden" name="plan" value={p.id} /><SubmitButton>{t("I started it")}</SubmitButton></form>
            </div>
          </details>
        )}
        {manage && (
          <div className="flex flex-wrap items-center gap-2">
            {open && api && (
              <ConfirmButton
                action={launchYelpPlanAction}
                fields={{ plan: p.id }}
                label={t("Start on Yelp")}
                title={t("Start the ad on Yelp now?")}
                lines={[
                  t("Yelp cannot make an ad switched off: it starts showing and spending today."),
                  t("Up to {budget} a month, charged by Yelp to the card in your Yelp account.", { budget: money(p.budgetCents) }),
                  t("You can end it here at any time."),
                ]}
                confirmLabel={t("Yes, start")}
                pendingLabel={t("Starting…")}
                danger={false}
              />
            )}
            {p.status === "active" && api && (
              <ConfirmButton action={stopYelpPlanAction} fields={{ plan: p.id }} label={t("End the ad")} title={t("End the ad on Yelp?")} lines={[t("It stops showing and spending. To run it again, start a new plan.")]} confirmLabel={t("Yes, end")} pendingLabel={t("Ending…")} />
            )}
            {p.status === "started" && (
              <form action={markYelpEndedAction}><input type="hidden" name="plan" value={p.id} /><SubmitButton variant="danger">{t("I ended it in Yelp")}</SubmitButton></form>
            )}
            {open && (
              <form action={deleteYelpPlanAction}><input type="hidden" name="plan" value={p.id} /><SubmitButton variant="danger">{t("Delete")}</SubmitButton></form>
            )}
          </div>
        )}
        {p.startedOn && <p className="text-xs text-gray-500">{t("Tag in website links: {tag}", { tag: yelpTracking(p.id).split("utm_content=")[1]! })}</p>}
      </div>
    </Card>
  );
}
