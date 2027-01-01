import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AppLink } from "@/components/AppLink";
import { TabIcon } from "@/components/AppNav";
import { SubmitButton } from "@/components/SubmitButton";
import { Notice, SimulatedBanner } from "@/components/ui";
import { addDays, localDate } from "@/lib/dates";
import { fmtInt, fmtMoney } from "@/lib/format";
import { INTL_TAG, type Locale, type TFunction } from "@/lib/i18n";
import { sellsOnline } from "@/lib/tabs";
import { arrange, taskText, type TodayTask } from "@/lib/today";
import type { Pair } from "@/lib/weekly";
import { getCompanyContext } from "@/server/appContext";
import { listAiKeys } from "@/server/assistant/credentials";
import { getPool } from "@/server/db";
import { getLocale, getT } from "@/server/i18n";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { loadSlow, quickTasks, type SlowPart } from "@/server/today";
import { getWarehouse } from "@/server/warehouse";
import { cachedWarehouseFor } from "@/server/warehouse/readCache";
import { answeredAction } from "./today-actions";

// The first screen of a company: one main thing to do, the money of the last 7 days, the rest.
// Charts live in Results (/app/results). People who only look at a company go straight there.

export const maxDuration = 60;

interface Look {
  t: TFunction;
  locale: Locale;
  tz: string;
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { password, ...old } = await searchParams;
  const ctx = await getCompanyContext("dashboard");
  // Links to the charts from before this screen existed (/app?p=28) keep working.
  const q = new URLSearchParams(Object.entries(old).filter((x): x is [string, string] => typeof x[1] === "string")).toString();
  if (q || ctx.access !== "manage") redirect(`/app/results${q ? `?${q}` : ""}`);
  const [t, locale] = await Promise.all([getT(), getLocale()]);
  const db = getPool();
  const { company } = ctx;
  const look: Look = { t, locale, tz: company.timezone };
  const [quick, aiKeys] = await Promise.all([quickTasks(db, company, ctx.tabs), ctx.tabs.includes("assistant") ? listAiKeys(db, ctx.userId) : []]);
  const slow = (async () => {
    const cfg = await loadConfigWithKeys();
    const wh = await cachedWarehouseFor(db, company.id, (p) => getWarehouse(p, cfg));
    return loadSlow(db, wh, ctx.userId, company, ctx.tabs, cfg);
  })().catch((): SlowPart => ({ facts: null, tasks: [] }));
  const { main } = arrange(quick, []);
  const connected = !quick.some((x) => x.key === "connect");

  return (
    <div className="space-y-6" data-testid="today">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Today")}</h1>
        <p className="mt-1 text-base text-gray-600 first-letter:uppercase">{new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: "long", day: "numeric", month: "long", timeZone: company.timezone }).format(new Date())}</p>
      </div>
      {password && <Notice tone="green">{t("Your password was updated.")}</Notice>}
      {main ? <Main task={main} {...look} /> : <Suspense fallback={<Wait className="h-56" label={t("Looking for what matters most…")} />}><SlowMain slow={slow} {...look} /></Suspense>}
      {aiKeys.length > 0 && <Ask ads={ctx.tabs.includes("studio")} t={t} />}
      {connected && <Suspense fallback={<Wait className="h-36" label={t("Collecting the numbers…")} />}><Numbers slow={slow} online={sellsOnline(company.business_type)} {...look} /></Suspense>}
      <Suspense fallback={quick.length > 1 ? <Rest tasks={quick.slice(1)} t={t} /> : null}><SlowRest quick={quick} slow={slow} t={t} /></Suspense>
    </div>
  );
}

/** Opens the assistant with these words in its box: nothing is sent or spent until the person presses Send there. Shown once an AI is connected. */
function Ask({ ads, t }: { ads: boolean; t: TFunction }) {
  return (
    <form action="/app/assistant" method="get" data-testid="today-ask" className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
      <label htmlFor="today-ask" className="block text-xl font-bold text-gray-900">{t("What should be done?")}</label>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row">
        <input id="today-ask" name="ask" required maxLength={500} autoComplete="off" placeholder={ads ? t("For example: an ad for AC repair in Glendale, $20 a day") : t("For example: where did the clients come from this week?")} className="min-h-12 w-full min-w-0 flex-1 rounded-xl border border-gray-300 bg-white px-4 text-base" />
        <button className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl bg-brand-600 px-6 text-base font-semibold text-white hover:bg-brand-700">{t("Ask the assistant")}</button>
      </div>
    </form>
  );
}

function Wait({ className, label }: { className: string; label: string }) {
  return <div role="status" className={`flex animate-pulse items-center justify-center rounded-2xl border border-gray-200 bg-white text-base text-gray-500 ${className}`}>{label}</div>;
}

/** A page of the app, a phone number, an e-mail or another service: each opens its own way. */
function Go({ href, className, children }: { href: string; className: string; children: React.ReactNode }) {
  if (href.startsWith("/app")) return <AppLink href={href} className={className}>{children}</AppLink>;
  return <a href={href} className={className} {...(href.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{children}</a>;
}

function since(iso: string, { t, locale, tz }: Look): string {
  const at = new Date(iso);
  const day = localDate(at, tz);
  const today = localDate(new Date(), tz);
  const time = at.toLocaleTimeString(INTL_TAG[locale], { timeStyle: "short", timeZone: tz });
  if (day === today) return t("Waiting since {time}.", { time });
  if (day === addDays(today, -1)) return t("Waiting since yesterday, {time}.", { time });
  return t("Waiting since {time}.", { time: at.toLocaleDateString(INTL_TAG[locale], { day: "numeric", month: "long", timeZone: tz }) });
}

function Main({ task, ...look }: { task: TodayTask } & Look) {
  const { t } = look;
  const x = taskText(task, t);
  return (
    <section className="rounded-3xl bg-ink p-5 text-on-ink shadow-sm sm:p-8" data-testid="today-main">
      <p className="text-base font-semibold text-sun">{task.calm ? t("Nothing urgent. A tip for today") : t("The main thing now")}</p>
      <h2 className="mt-1 break-words text-[1.6rem] font-extrabold leading-tight tracking-tight sm:text-3xl">{x.title}</h2>
      <p className="mt-2 max-w-3xl break-words text-base text-on-ink/85 sm:text-lg">{x.why}{task.since && <> {since(task.since, look)}</>}</p>
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Go href={task.href} className="inline-flex min-h-14 items-center justify-center rounded-2xl bg-sun px-8 text-lg font-bold text-[#14205c] transition hover:bg-sun-dark">{x.button}</Go>
        {task.lead && (
          <form action={answeredAction}>
            <input type="hidden" name="id" value={task.lead} />
            <SubmitButton pendingText={t("Saving…")} className="inline-flex min-h-14 w-full items-center justify-center rounded-2xl px-6 text-base font-semibold text-on-ink ring-1 ring-inset ring-on-ink/50 hover:bg-on-ink/10">{t("Already answered")}</SubmitButton>
          </form>
        )}
      </div>
    </section>
  );
}

async function SlowMain({ slow, ...look }: { slow: Promise<SlowPart> } & Look) {
  const { main } = arrange([], (await slow).tasks);
  if (main) return <Main task={main} {...look} />;
  return (
    <section className="rounded-3xl bg-ink p-5 text-on-ink sm:p-8" data-testid="today-main">
      <h2 className="text-[1.6rem] font-extrabold leading-tight sm:text-3xl">{look.t("Nothing urgent today")}</h2>
      <p className="mt-2 text-base text-on-ink/85 sm:text-lg">{look.t("When something needs you, it appears here.")}</p>
    </section>
  );
}

async function SlowRest({ quick, slow, t }: { quick: TodayTask[]; slow: Promise<SlowPart>; t: TFunction }) {
  const { rest } = arrange(quick, (await slow).tasks);
  return rest.length ? <Rest tasks={rest} t={t} /> : null;
}

function Rest({ tasks, t }: { tasks: TodayTask[]; t: TFunction }) {
  return (
    <section data-testid="today-rest">
      <h2 className="text-xl font-bold text-gray-900">{t("Also needs attention")}</h2>
      <ul className="mt-3 divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white shadow-sm">
        {tasks.map((task) => {
          const x = taskText(task, t);
          return (
            <li key={task.key} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:flex-nowrap sm:px-5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><TabIcon tab={task.icon} /></span>
              <div className="min-w-0 flex-1 basis-48 break-words">
                <h3 className="text-[17px] font-bold text-gray-900">{x.title}</h3>
                <p className="text-[15px] text-gray-600">{x.why}</p>
              </div>
              <Go href={task.href} className="inline-flex min-h-12 w-full shrink-0 items-center justify-center rounded-xl bg-white px-5 text-base font-semibold text-gray-900 ring-1 ring-gray-300 hover:bg-gray-50 sm:w-auto sm:min-w-32">{x.button}</Go>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

async function Numbers({ slow, online, t }: { slow: Promise<SlowPart>; online: boolean } & Look) {
  const { facts: f } = await slow;
  if (!f) return <Notice tone="amber">{t("The numbers did not answer just now. Refresh the page in a few minutes.")}</Notice>;
  const money = (currency: string | null) => (n: number) => fmtMoney(n, currency).replace(/\.00$/, "");
  const change = (p: Pair, show: (n: number) => string) => {
    if (p.now === null || p.before === null || p.now === p.before) return null;
    const d = show(Math.abs(p.now - p.before));
    return p.now > p.before ? t("{v} more than the week before", { v: d }) : t("{v} less than the week before", { v: d });
  };
  const third: [string, Pair] = online ? (f.sales.now !== null ? [t("Sales"), f.sales] : [t("Website visits"), f.visits]) : f.leads.now !== null ? [t("Requests and calls"), f.leads] : [t("Website visits"), f.visits];
  const tiles: { id: string; name: string; p: Pair; show: (n: number) => string; empty: string }[] = [
    { id: "spent", name: t("Spent on ads"), p: f.spend, show: money(f.spendCurrency), empty: t("No ad account is connected.") },
    { id: "got", name: t("Money back"), p: f.revenue, show: money(f.currency), empty: t("No source tells about payments yet.") },
    { id: "people", name: third[0], p: third[1], show: fmtInt, empty: t("No source tells about it yet.") },
  ];
  return (
    <section data-testid="today-numbers">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-bold text-gray-900">{t("In 7 days")}</h2>
        <AppLink href="/app/results" className="py-1 text-base font-semibold text-brand-700 hover:underline">{t("All charts")}</AppLink>
      </div>
      {f.sample && <div className="mt-3"><SimulatedBanner what={t("This company has a sample-data connection.")} /></div>}
      <dl className="mt-3 divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white px-4 shadow-sm md:grid md:grid-cols-3 md:gap-4 md:divide-y-0 md:border-0 md:bg-transparent md:px-0 md:shadow-none">
        {tiles.map((x) => (
          <div key={x.id} data-testid={`today-${x.id}`} className="flex flex-wrap items-baseline justify-between gap-x-3 py-3 md:block md:rounded-2xl md:border md:border-gray-200 md:bg-white md:p-5 md:shadow-sm">
            <dt className="text-base font-medium text-gray-700">{x.name}</dt>
            <dd className="text-2xl font-extrabold tracking-tight text-gray-900 tabular-nums md:mt-1 md:text-4xl">{x.p.now === null ? "—" : x.show(x.p.now)}</dd>
            <dd className="w-full text-[15px] text-gray-600 md:mt-1">{x.p.now === null ? x.empty : change(x.p, x.show)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
