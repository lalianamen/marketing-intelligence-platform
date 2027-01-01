import { Hint } from "@/components/Hint";
import { PageHelp } from "@/components/ServiceInfo";
import { LinkButton, Notice, SimulatedBanner } from "@/components/ui";
import { WeeklyPhone } from "@/components/WeeklyPhone";
import { fmtInt, fmtMoney } from "@/lib/format";
import { INTL_TAG } from "@/lib/i18n";
import { actionText, adsTotal, byPhone, hasNumbers, type Pair, weekLabel } from "@/lib/weekly";
import { getCompanyContext } from "@/server/appContext";
import { loadConfig } from "@/server/config";
import { emailConfigured } from "@/server/email/resend";
import { getPool } from "@/server/db";
import { getLocale, getT } from "@/server/i18n";
import { getWarehouse } from "@/server/warehouse";
import { cachedWarehouseFor } from "@/server/warehouse/readCache";
import { loadWeek } from "@/server/weekly/facts";
import { pushKeys } from "@/server/weekly/push";
import { weeklyState } from "@/server/weekly/subscriptions";

// The last full week in three numbers and one thing to do; the same goes to the phone every Monday.

export default async function WeeklyPage() {
  const ctx = await getCompanyContext("dashboard");
  const [t, locale] = await Promise.all([getT(), getLocale()]);
  const db = getPool();
  const cfg = loadConfig();
  const wh = await cachedWarehouseFor(db, ctx.company.id, (p) => getWarehouse(p, cfg));
  const [{ facts: f, action }, state, keys] = await Promise.all([
    loadWeek(db, wh, ctx.userId, ctx.company.id, { now: new Date(), encryptionKey: cfg.tokenEncryptionKey }),
    weeklyState(db, ctx.userId, ctx.company.id),
    cfg.tokenEncryptionKey ? pushKeys(db, cfg.tokenEncryptionKey) : null,
  ]);
  const ads = adsTotal(f);
  const todo = action && ctx.access === "manage" ? actionText(action, t) : null;
  const before = (p: Pair, show: (n: number) => string) => (p.before === null ? null : t("the week before: {v}", { v: show(p.before) }));
  const spend = (n: number) => fmtMoney(n, f.spendCurrency);
  const money = (n: number) => fmtMoney(n, f.currency);
  const nextAt = state.nextAt ? new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: ctx.company.timezone }).format(state.nextAt) : null;

  const allSmall = [
    f.sales.now !== null && f.revenue.now !== null && t("sales {n}", { n: fmtInt(f.sales.now) }),
    f.leads.now !== null && f.revenue.now !== null && t("leads and calls {n}", { n: fmtInt(f.leads.now) }),
    f.visits.now !== null && t("visits {n}", { n: fmtInt(f.visits.now) }),
  ].filter(Boolean);
  const whole: { big: string; before: string | null } =
    f.revenue.now !== null ? { big: money(f.revenue.now), before: before(f.revenue, money) }
    : f.sales.now !== null ? { big: t("sales {n}", { n: fmtInt(f.sales.now) }), before: before(f.sales, fmtInt) }
    : f.leads.now !== null ? { big: t("leads and calls {n}", { n: fmtInt(f.leads.now) }), before: before(f.leads, fmtInt) }
    : { big: "—", before: null };

  const tile = (id: string, title: string, big: string, lines: (string | null | false)[], hint: string) => (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm" data-testid={`week-${id}`}>
      <h2 className="flex items-center gap-2 text-base font-semibold text-gray-700">{title} <Hint text={hint} /></h2>
      <p className="mt-1 text-4xl font-bold tracking-tight text-gray-900 tabular-nums">{big}</p>
      {lines.filter(Boolean).map((l) => <p key={String(l)} className="mt-1 text-[15px] text-gray-600">{l}</p>)}
    </section>
  );

  const noSales = ads !== null && ads.buyers === 0 && byPhone(f.businessType);
  const adsBig = !ads || (f.spend.now ?? 0) === 0 ? "—" : f.paymentsFailed ? "—" : ads.revenue > 0 ? money(ads.revenue) : ads.buyers > 0 ? t("purchases {n}", { n: fmtInt(ads.buyers) }) : noSales ? t("leads and actions {n}", { n: fmtInt(ads.actions) }) : money(0);
  const adsLines = !ads || (f.spend.now ?? 0) === 0
    ? [(f.spend.now ?? 0) === 0 ? t("There were no ads this week.") : t("Connect Google Analytics or your payments to see it.")]
    : [
        f.paymentsFailed && t("Your payments did not answer just now. Refresh the page in a few minutes."),
        [ads.visits !== null && t("visits {n}", { n: fmtInt(ads.visits) }), ads.actions > 0 && !noSales && t("leads and actions {n}", { n: fmtInt(ads.actions) }), !f.paymentsFailed && !noSales && t("purchases {n}", { n: fmtInt(ads.buyers) })].filter(Boolean).join(" · "),
      ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Results of the week")}</h1>
        <p className="mt-1 text-[15px] text-gray-600">{weekLabel(f, locale)}</p>
      </div>
      <PageHelp id="weekly" t={t} />
      {f.sample && <SimulatedBanner what={t("This company has a sample-data connection.")} />}
      {!hasNumbers(f) && <Notice tone="blue">{t("No numbers for this week yet.")}</Notice>}

      {hasNumbers(f) && (
        <div className="grid gap-4 md:grid-cols-3">
          {tile("spent", t("Spent on ads"), f.spend.now === null ? "—" : spend(f.spend.now), [before(f.spend, spend)], t("Money spent in all connected ad platforms from Monday to Sunday."))}
          {tile("ads", t("Ads brought"), adsBig, adsLines, t("Money and people that came from ads. People who saw an ad but did not tap it cannot be recognized."))}
          {tile("all", t("The whole business"), whole.big, [allSmall.join(" · "), whole.before], t("All sales and requests of the week, from ads and without them."))}
        </div>
      )}

      {todo && action && (
        <section className="rounded-2xl bg-ink p-5 text-on-ink shadow-sm sm:p-6" data-testid="week-action">
          <p className="text-sm font-semibold text-sun">{t("One thing to do this week")}</p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight">{todo.title}</h2>
          <p className="mt-2 max-w-2xl text-[15px] text-on-ink/85">{todo.why}</p>
          <div className="mt-4"><LinkButton href={action.href} variant="secondary">{todo.button}</LinkButton></div>
        </section>
      )}

      {ctx.preview === null && (
        <WeeklyPhone
          publicKey={keys?.publicKey ?? null}
          on={state.byPush}
          devices={state.devices}
          email={emailConfigured(cfg.email) ? { address: ctx.email, on: state.byEmail } : null}
          nextAt={nextAt}
          lastResult={state.lastResult}
          siteUrl={cfg.appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")}
        />
      )}
      <p className="text-sm text-gray-500">{t("Google Analytics may add a few visits for the last two days later.")}</p>
    </div>
  );
}
