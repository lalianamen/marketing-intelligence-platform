import type { ReactNode } from "react";
import { fmtInt, fmtMoney } from "@/lib/format";
import { tk, type TFunction } from "@/lib/i18n";
import { CHANNEL_LABEL, type ChannelResult, type FileResults, LEAD_LABEL, type LibraryResults, returnPerOne } from "@/lib/studio/fileResults";
import { AppLink } from "@/components/AppLink";
import { Rich } from "@/components/Rich";
import { Card, Notice } from "@/components/ui";
import { getT } from "@/server/i18n";

// What a library file has brought. A dash always means "nobody can tell", a zero means zero.

type Waiting = { id: string; results: Promise<LibraryResults | null> };

const channelName = (r: Pick<ChannelResult, "channel" | "paid">, t: TFunction) => `${CHANNEL_LABEL[r.channel]} · ${r.paid ? t("ad") : t("post")}`;

/** On a tile: the money first, then one short line per channel. */
export async function FileResultsBrief({ id, results }: Waiting) {
  const t = await getT();
  const all = await results;
  const r = all?.files[id];
  if (!all || !r) return null;
  const parts = (c: Omit<ChannelResult, "channel" | "paid">): [string, string][] =>
    (
      [
        [t("Spent"), c.spend === null ? null : fmtMoney(c.spend, c.spendCurrency)],
        [t("Views"), c.views === null ? null : fmtInt(c.views)],
        [t("Clicks"), c.clicks === null ? null : fmtInt(c.clicks)],
        [t("Visits"), c.visits === null ? null : fmtInt(c.visits)],
        [t("Sales"), c.sales === null ? null : fmtInt(c.sales)],
      ] as [string, string | null][]
    ).filter((x): x is [string, string] => x[1] !== null);
  return (
    <div className="space-y-1.5 rounded-lg bg-gray-50 p-2" data-testid="file-results">
      {r.total.revenue !== null && (
        <p className="text-gray-600">
          {t("Brought in")} <strong className={`text-base ${r.total.revenue > 0 ? "text-green-700" : "text-gray-900"}`}>{fmtMoney(r.total.revenue, all.revenueCurrency)}</strong>
        </p>
      )}
      {r.channels.map((c) => {
        const p = parts(c);
        return (
          <div key={`${c.channel}${c.paid}`}>
            <p className="font-medium text-gray-800">{channelName(c, t)}</p>
            <p className="text-gray-600">{p.length ? p.map(([k, v]) => `${k}: ${v}`).join(" · ") : t("No numbers from there")}</p>
          </div>
        );
      })}
      <FullFunnel id={id} t={t} />
    </div>
  );
}

const FullFunnel = ({ id, t, className = "inline-block" }: { id: string; t: TFunction; className?: string }) => (
  <AppLink href={`/app/studio/place?media=${id}#results`} className={`font-medium text-brand-700 hover:underline ${className}`}>{t("The whole funnel")} →</AppLink>
);

function ResultsTable({ all, r, t }: { all: LibraryResults; r: FileResults; t: TFunction }) {
  const cells = (c: Omit<ChannelResult, "channel" | "paid">) => [
    fmtMoney(c.revenue, all.revenueCurrency),
    fmtMoney(c.spend, c.spendCurrency),
    fmtInt(c.views),
    fmtInt(c.clicks),
    fmtInt(c.visits),
    fmtInt(c.leads),
    fmtInt(c.sales),
  ];
  const heads = [t("Brought in"), t("Spent"), t("Views"), t("Clicks"), t("Visits"), t(LEAD_LABEL[all.salesFrom]), t("Sales")];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm tabular-nums" data-testid="results-table">
        <thead className="text-xs text-gray-500">
          <tr>
            <th className="py-1 pr-3 font-medium">{t("Where")}</th>
            {heads.map((h) => <th key={h} className="px-2 py-1 text-right align-bottom font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {r.channels.map((c) => (
            <tr key={`${c.channel}${c.paid}`}>
              <th scope="row" className="whitespace-nowrap py-1.5 pr-3 font-medium text-gray-800">{channelName(c, t)}</th>
              {cells(c).map((v, i) => <td key={i} className="whitespace-nowrap px-2 py-1.5 text-right">{v}</td>)}
            </tr>
          ))}
        </tbody>
        {r.channels.length > 1 && (
          <tfoot className="border-t border-gray-300 font-semibold text-gray-900">
            <tr>
              <th scope="row" className="py-1.5 pr-3">{t("In total")}</th>
              {cells(r.total).map((v, i) => <td key={i} className="whitespace-nowrap px-2 py-1.5 text-right">{v}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** In the list: every channel is a row, every step of the funnel a column. */
export async function FileResultsTable({ id, results }: Waiting) {
  const t = await getT();
  const all = await results;
  const r = all?.files[id];
  if (!all || !r) return null;
  // Eight columns do not fit a phone: the same numbers go in lines there.
  return (
    <>
      <div className="hidden sm:block"><ResultsTable all={all} r={r} t={t} /></div>
      <div className="sm:hidden"><FileResultsBrief id={id} results={results} /></div>
      <FullFunnel id={id} t={t} className="hidden sm:inline-block" />
    </>
  );
}

const SOURCE: Record<LibraryResults["salesFrom"], string> = {
  payments: tk("Sales and money are the real payments in your app (Supabase), renewals included. Visits are from Google Analytics."),
  ga4: tk("Visits, sales and money are from Google Analytics."),
  none: tk("Visits, sales and money are not counted yet: [connect Google Analytics](/app/connections/new)."),
};

/** Above the files: sources that did not answer, and what is missing to see the money. */
export async function ResultsNotes({ results }: { results: Promise<LibraryResults | null> }) {
  const t = await getT();
  const all = await results;
  if (!all || Object.keys(all.files).length === 0) return null;
  return (
    <>
      {all.salesFrom === "none" && Object.values(all.files).some((f) => !f.untracked) && <p className="text-sm text-gray-600"><Rich text={t(SOURCE.none)} /></p>}
      <Problems all={all} t={t} />
    </>
  );
}

function Problems({ all, t }: { all: LibraryResults; t: TFunction }) {
  if (all.problems.length === 0) return null;
  return (
    <Notice tone="amber">
      {t("Some numbers did not arrive, so there is a dash instead of them:")}
      <ul className="list-disc pl-5" data-testid="results-problems">
        {all.problems.map((p) => <li key={p.who}><span className="font-medium">{p.who}</span>: {p.why}</li>)}
      </ul>
    </Notice>
  );
}

/** On the file's own page: the whole way from a view to the money, then the same by channel. */
export async function FileFunnel({ id, results }: Waiting) {
  const t = await getT();
  const all = await results;
  const r = all?.files[id];
  if (!all || !r) return null;
  const s = r.total;
  const steps: { label: string; n: number | null }[] = [
    { label: t("Views"), n: s.views },
    { label: t("Clicks"), n: s.clicks },
    { label: t("Visits"), n: s.visits },
    { label: t(LEAD_LABEL[all.salesFrom]), n: s.leads },
    { label: t("Sales"), n: s.sales },
  ];
  const back = returnPerOne(s, all.revenueCurrency);
  const money: [string, ReactNode][] = [
    [t("Spent"), fmtMoney(s.spend, s.spendCurrency)],
    [t("Brought in"), <span key="r" className={s.revenue ? "text-green-700" : ""}>{fmtMoney(s.revenue, all.revenueCurrency)}</span>],
    [t("Came back per {one} spent", { one: fmtMoney(1, s.spendCurrency ?? all.revenueCurrency ?? "USD").replace(/[.,]00$/, "") }), back === null ? "—" : fmtMoney(back, all.revenueCurrency)],
  ];
  return (
    <Card title={t("What this file has brought")}>
      <div id="results" className="scroll-mt-24 space-y-5" data-testid="file-funnel">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {money.map(([k, v]) => (
            <div key={k} className="rounded-xl bg-gray-50 p-3">
              <dt className="text-sm text-gray-600">{k}</dt>
              <dd className="text-2xl font-bold text-gray-900">{v}</dd>
            </div>
          ))}
        </dl>
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {steps.map((x, i) => {
            const before = i > 0 ? steps[i - 1]!.n : null;
            return (
              <li key={x.label} className="rounded-xl border border-gray-200 p-3">
                <p className="text-sm text-gray-600">{i > 0 && <span aria-hidden>→ </span>}{x.label}</p>
                <p className="text-xl font-bold text-gray-900">{fmtInt(x.n)}</p>
                {before && x.n !== null && x.n <= before ? <p className="text-xs text-gray-500">{t("{pct} of previous", { pct: `${((x.n / before) * 100).toFixed(1).replace(/\.0$/, "")}%` })}</p> : null}
              </li>
            );
          })}
        </ol>
        <ResultsTable all={all} r={r} t={t} />
        <ul className="space-y-1 text-xs text-gray-500">
          <li><Rich text={t(SOURCE[all.salesFrom])} /></li>
          <li>{t("Everything since the file was placed. Refreshed about every 10 minutes; Google Analytics may be up to a day late.")}</li>
          {r.untracked && <li>{t("A dash means nobody can tell. Sales cannot be seen from posts without a link to your site (Instagram and TikTok posts, calls, messages) and from anything placed before this report appeared.")}</li>}
          {r.shared && <li>{t("This file was posted together with others: the numbers are for the whole post.")}</li>}
        </ul>
        <Problems all={all} t={t} />
      </div>
    </Card>
  );
}
