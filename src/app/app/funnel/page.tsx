import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { decryptSecret } from "@/server/crypto";
import { decodeSecret, type FunnelResult, listAppEvents, loadFunnel, loadPersonTimeline, type TimelineItem } from "@/server/connectors/appDatabase";
import { addDays, localDate } from "@/lib/dates";
import { MAX_STAGES, PAGE_VIEW, sanitizeStages } from "@/lib/funnel";
import { Button, Card, EmptyState, LinkButton, Notice } from "@/components/ui";
import { saveFunnelStagesAction } from "../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import type { TFunction } from "@/lib/i18n";
import { PageHelp, ServiceInfo } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";

const PERIODS: Record<string, number | null> = { "30": 30, "90": 90, "180": 180, all: null };

// Funnel: people grouped by where they first came from, and how far they got.
// Computed live in the company's own database (read-only); nothing person-level is
// stored by the platform. People are shown by an anonymous label only.
export default async function FunnelPage({ searchParams }: { searchParams: Promise<{ period?: string; testers?: string; error?: string; saved?: string; connected?: string; person?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("funnel");
  const cfg = loadConfig();
  const conn = (
    await getPool().query<{ id: string; ciphertext: string; settings: Record<string, unknown> | null }>(
      `select c.id, s.ciphertext, c.settings from public.company_connections c join public.connection_secrets s on s.connection_id = c.id
        where c.company_id = $1 and c.provider_id = 'app_database' and c.mode = 'live' and c.status in ('connected', 'error')
        order by c.created_at limit 1`,
      [ctx.company.id],
    )
  ).rows[0];

  if (!conn || !cfg.tokenEncryptionKey) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Funnel")}</h1>
        <EmptyState title={t("See every step from first visit to payment")}>
          {t("Connect your Supabase project once. The platform then shows where people came from, which steps they took and who paid.")}
          {ctx.access === "manage" && <div className="mt-4"><LinkButton href="/app/connections/app-database">{t("Connect Supabase")}</LinkButton></div>}
        </EmptyState>
        <PageHelp id="funnel" t={t} />
        <ServiceInfo id="app_database" t={t} />
      </div>
    );
  }

  const tz = ctx.company.timezone;
  const periodKey = sp.period && sp.period in PERIODS ? sp.period : "90";
  const days = PERIODS[periodKey] ?? null;
  const to = localDate(new Date(), tz);
  const from = days === null ? "2000-01-01" : addDays(to, -(days - 1));
  const excludeTesters = sp.testers !== "1";
  const stages = sanitizeStages(conn.settings?.funnel_stages);
  const secret = decodeSecret(decryptSecret(conn.ciphertext, cfg.tokenEncryptionKey, conn.id));
  let result: FunnelResult | null = null;
  let events: string[] = [];
  let timeline: TimelineItem[] | null = null;
  const person = sp.person && /^(user|visitor)-[0-9a-f]{8}$/.test(sp.person) ? sp.person : null;
  let problem: string | null = null;
  try {
    const ownHost = ctx.company.website ? new URL(/^https?:/.test(ctx.company.website) ? ctx.company.website : `https://${ctx.company.website}`).hostname : null;
    [result, events, timeline] = await Promise.all([
      loadFunnel(secret, { from, to, timezone: tz, stages, excludeTesters, ownHost }),
      ctx.access === "manage" ? listAppEvents(secret) : Promise.resolve([]),
      person ? loadPersonTimeline(secret, person) : Promise.resolve(null),
    ]);
  } catch (err) {
    problem = String((err as Error).message ?? "").replace(/^app database: /, "");
  }

  const money = (v: number) => (result?.currency ? new Intl.NumberFormat("en-US", { style: "currency", currency: result.currency, maximumFractionDigits: 0 }).format(v) : v.toFixed(0));
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const qs = (extra: Record<string, string>) => new URLSearchParams({ period: periodKey, ...(excludeTesters ? {} : { testers: "1" }), ...extra }).toString();
  const fmtTime = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const fmtDuration = (min: number | null) => (min === null ? "—" : min < 1 ? t("under a minute") : min < 90 ? t("{n} min", { n: min }) : min < 60 * 48 ? t("{n} h", { n: Math.round(min / 60) }) : t("{n} days", { n: Math.round(min / 1440) }));
  const fmtDay = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(iso)) : "");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Funnel")}</h1>
          <p className="text-sm text-gray-600">
            {t("People who first came in this period, by where they came from, and how far they got. Live from your Supabase project.")}
          </p>
        </div>
        <form className="flex flex-wrap items-center gap-2 text-sm" data-testid="funnel-filters">
          {Object.keys(PERIODS).map((k) => (
            <button key={k} name="period" value={k} className={`rounded-lg border px-3 py-1.5 ${k === periodKey ? "border-brand-300 bg-brand-50 text-brand-700" : "border-gray-300"}`}>
              {k === "all" ? t("All time") : t("{n} days", { n: k })}
            </button>
          ))}
          <label className="ml-2 flex items-center gap-1 text-xs text-gray-600">
            <input type="checkbox" name="testers" value="1" defaultChecked={!excludeTesters} /> {t("include test accounts")}
          </label>
        </form>
      </div>
      <PageHelp id="funnel" t={t} />
      {sp.connected && (
        <Notice tone="green">
          <Rich linkClassName="underline" text={t("Connected. This is your funnel — change the steps at the bottom of the page if they do not fit. To also see daily sign-ups and purchases on the dashboard, [turn on daily updates]({href}).", { href: `/app/connections/${conn.id}?setup=1` })} />
        </Notice>
      )}
      {sp.saved && <Notice tone="green">{t("Steps saved.")}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {problem && <Notice tone="red">{t("Could not read your Supabase project:")} {problem}</Notice>}

      {person && timeline && (
        <Card title={t("Path of {person}", { person })}>
          <PersonTimeline items={timeline} stages={stages} fmtTime={fmtTime} money={money} back={`/app/funnel?${qs({})}`} t={t} />
        </Card>
      )}

      {result && (
        <>
          {result.biggestDrop !== null && (() => {
            const d = result!.dropoffs[result!.biggestDrop!]!;
            return (
              <Notice tone="amber">
                <span data-testid="biggest-drop">
                  <Rich text={t("Most people are lost between **{from}** and **{to}**: {lost} of {reached} ({pct}) did not continue.", { from: d.from, to: d.to, lost: d.lost.toLocaleString("en-US"), reached: d.reached.toLocaleString("en-US"), pct: pct(d.lost, d.reached) })} />
                  {d.lastActions[0] && <> <Rich text={t("Their most common last action: **{action}**.", { action: d.lastActions[0].label })} /></>}{" "}
                  <a className="underline" href="#where-people-stop">{t("See where people stop")}</a>
                </span>
              </Notice>
            );
          })()}
          <Card title={t("Steps")}>
            <ol className="space-y-2" data-testid="funnel-steps">
              {result.stages.map((label, i) => {
                const n = result!.totals[i]!;
                const w = result!.totals[0] ? Math.max(2, Math.round((n / result!.totals[0]!) * 100)) : 0;
                return (
                  <li key={label} className="grid grid-cols-[8rem_1fr_7rem] items-center gap-3 text-sm sm:grid-cols-[10rem_1fr_9rem]">
                    <span className="font-medium text-gray-800">{label}</span>
                    <span className="h-6 rounded bg-gray-100">
                      <span className="block h-6 rounded bg-brand-500" style={{ width: `${w}%` }} />
                    </span>
                    <span className="text-right tabular-nums">
                      <strong>{n.toLocaleString("en-US")}</strong>
                      {i > 0 && <span className="ml-1 text-xs text-gray-500">{t("{pct} of previous", { pct: pct(n, result!.totals[i - 1]!) })}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="mt-3 text-xs text-gray-500">
              <Rich text={t("Revenue from these people: **{money}**", { money: money(result.byChannel.reduce((a, c) => a + c.revenue, 0)) })} />
              {result.medianDaysToLast !== null && <> · <Rich text={t("typical time from first visit to “{step}”: **{n} days**", { step: result.stages.at(-1) ?? "", n: result.medianDaysToLast })} /></>}
              . {t("A step counts only if the earlier steps were reached too.")}
            </p>
          </Card>

          <section id="where-people-stop">
            <Card title={t("Where people stop")}>
              <p className="mb-3 text-xs text-gray-500">
                {t("For each step: people who reached it but not the next one — what they did last before leaving, which page they had come in on, and how long they stayed. Look for one action or page that stands out: that is the bottleneck.")}
              </p>
              <div className="space-y-4" data-testid="dropoffs">
                {result.dropoffs.map((d, i) => (
                  <details key={i} open={i === result!.biggestDrop} className={`rounded-lg border p-3 ${i === result!.biggestDrop ? "border-amber-300 bg-amber-50/40" : "border-gray-200"}`}>
                    <summary className="cursor-pointer text-sm">
                      <strong>{d.from} → {d.to}</strong>: {t("lost {lost} of {reached} ({pct})", { lost: d.lost.toLocaleString("en-US"), reached: d.reached.toLocaleString("en-US"), pct: pct(d.lost, d.reached) })}
                      {d.medianMinutes !== null && <span className="text-gray-500"> · {t("typically left {time} after their first visit", { time: fmtDuration(d.medianMinutes) })}</span>}
                    </summary>
                    {d.lost > 0 && (
                      <div className="mt-3 grid gap-4 md:grid-cols-2">
                        <TopList title={t("Last action before leaving")} items={d.lastActions} total={d.lost} />
                        <TopList title={t("First page they opened")} items={d.landings} total={d.lost} />
                      </div>
                    )}
                  </details>
                ))}
              </div>
            </Card>
          </section>

          <FunnelTable title={t("By first page (where they came in)")} rows={result.byLanding.map((r) => ({ name: r.landing, counts: r.counts, revenue: r.revenue }))} stages={result.stages} money={money} pct={pct} t={t} />
          <FunnelTable title={t("By channel")} rows={result.byChannel.map((r) => ({ name: r.channel, counts: r.counts, revenue: r.revenue }))} stages={result.stages} money={money} pct={pct} t={t} />
          <FunnelTable title={t("By source (first site they came from)")} rows={result.bySource.map((r) => ({ name: r.source, sub: r.channel, counts: r.counts, revenue: r.revenue }))} stages={result.stages} money={money} pct={pct} t={t} />

          <Card title={t("People ({n} who got furthest)", { n: Math.min(result.people.length, 200) })}>
            <p className="mb-2 text-xs text-gray-500">{t("Anonymous labels — no names or emails leave your database. Click a label to see that person's whole path.")}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs" data-testid="funnel-people">
                <thead className="text-gray-500">
                  <tr>
                    <th className="py-1 pr-3">{t("Person")}</th>
                    <th className="pr-3">{t("Came from")}</th>
                    <th className="pr-3">{t("First page")}</th>
                    {result.stages.map((s) => <th key={s} className="pr-3">{s}</th>)}
                    <th className="pr-3">{t("Last action")}</th>
                    <th className="text-right">{t("Paid")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {result.people.map((p) => (
                    <tr key={p.key}>
                      <td className="py-1 pr-3 font-mono"><a className="text-brand-700 hover:underline" href={`/app/funnel?${qs({ person: p.key })}`}>{p.key}</a></td>
                      <td className="max-w-56 truncate pr-3" title={p.source ?? ""}>{p.channel}{p.source ? ` · ${p.source}` : ""}</td>
                      <td className="max-w-40 truncate pr-3" title={p.landing ?? ""}>{p.landing ?? "—"}</td>
                      {p.reached.map((d, i) => <td key={i} className="pr-3 tabular-nums">{d ? fmtDay(d) : <span className="text-gray-300">—</span>}</td>)}
                      <td className="max-w-40 truncate pr-3" title={p.lastAt ? fmtTime(p.lastAt) : ""}>{p.lastAction ?? "—"}</td>
                      <td className="text-right tabular-nums">{p.revenue ? money(p.revenue) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {ctx.access === "manage" && (
        <details id="stages" className="rounded-xl border border-gray-200 bg-white p-5 text-sm">
          <summary className="cursor-pointer font-semibold">{t("Change the steps")}</summary>
          <form action={saveFunnelStagesAction} className="mt-3 space-y-2">
            <input type="hidden" name="connection_id" value={conn.id} />
            <p className="text-xs text-gray-500">
              <Rich text={t("Each step is reached by any of its events (separate with commas). `{pv}` = opened any page. Events in your app: {events}", { pv: PAGE_VIEW, events: events.slice(0, 60).join(", ") || "—" })} />
            </p>
            {Array.from({ length: MAX_STAGES }, (_, i) => (
              <div key={i} className="grid grid-cols-[2rem_10rem_1fr] items-center gap-2">
                <span className="text-xs text-gray-500">{i + 1}.</span>
                <input name={`label_${i}`} defaultValue={stages[i]?.label ?? ""} placeholder={t("Step name")} maxLength={40} className="rounded-lg border border-gray-300 px-3 py-2" />
                <input name={`events_${i}`} defaultValue={stages[i]?.events.join(", ") ?? ""} placeholder={t("event names")} className="rounded-lg border border-gray-300 px-3 py-2 font-mono text-xs" list="app-events" />
              </div>
            ))}
            <datalist id="app-events">{[PAGE_VIEW, ...events].map((e) => <option key={e} value={e} />)}</datalist>
            <Button variant="secondary">{t("Save steps")}</Button>
          </form>
        </details>
      )}
    </div>
  );
}

function FunnelTable({ title, rows, stages, money, pct, t }: {
  t: TFunction;
  title: string;
  rows: { name: string; sub?: string; counts: number[]; revenue: number }[];
  stages: string[];
  money: (v: number) => string;
  pct: (a: number, b: number) => string;
}) {
  return (
    <Card title={title}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-gray-500">
            <tr>
              <th className="py-1 pr-3" />
              {stages.map((s) => <th key={s} className="pr-3 text-right">{s}</th>)}
              <th className="pr-3 text-right">{t("Overall")}</th>
              <th className="text-right">{t("Revenue")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => (
              <tr key={r.name}>
                <td className="py-1.5 pr-3">
                  <span className="font-medium text-gray-900">{r.name}</span>
                  {r.sub && <span className="ml-1 text-xs text-gray-500">{r.sub}</span>}
                </td>
                {r.counts.map((n, i) => (
                  <td key={i} className="pr-3 text-right tabular-nums">
                    {n.toLocaleString("en-US")}
                    {i > 0 && <span className="block text-[10px] text-gray-400">{pct(n, r.counts[i - 1]!)}</span>}
                  </td>
                ))}
                <td className="pr-3 text-right tabular-nums">{pct(r.counts.at(-1)!, r.counts[0]!)}</td>
                <td className="text-right tabular-nums">{r.revenue ? money(r.revenue) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function TopList({ title, items, total }: { title: string; items: { label: string; count: number }[]; total: number }) {
  const max = items[0]?.count ?? 1;
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-gray-700">{title}</p>
      <ul className="space-y-1">
        {items.map((it) => (
          <li key={it.label} className="text-xs">
            <div className="flex justify-between gap-2"><span className="truncate font-mono" title={it.label}>{it.label}</span><span className="tabular-nums text-gray-600">{it.count} · {Math.round((it.count / total) * 100)}%</span></div>
            <div className="mt-0.5 h-1.5 rounded bg-gray-100"><div className="h-1.5 rounded" style={{ width: `${(it.count / max) * 100}%`, background: "var(--series-1)" }} /></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PersonTimeline({ items, stages, fmtTime, money, back, t }: {
  t: TFunction;
  items: TimelineItem[];
  stages: { label: string; events: string[] }[];
  fmtTime: (iso: string) => string;
  money: (v: number) => string;
  back: string;
}) {
  if (items.length === 0) return <p className="text-sm text-gray-500">{t("Nothing found for this person.")} <a className="underline" href={back}>{t("Back")}</a></p>;
  const stageOf = (kind: string) => stages.find((s) => s.events.includes(kind === "page" ? PAGE_VIEW : kind))?.label;
  const seen = new Set<string>();
  const first = Date.parse(items[0]!.at);
  return (
    <div data-testid="person-timeline">
      <p className="mb-3 text-xs text-gray-500">
        {t("{n} actions · first {first} · last {last}", { n: items.length, first: fmtTime(items[0]!.at), last: fmtTime(items.at(-1)!.at) })} · <a className="underline" href={back}>{t("close")}</a>
      </p>
      <ol className="space-y-1 border-l-2 border-gray-200 pl-4 text-sm">
        {items.map((it, i) => {
          const st = stageOf(it.kind);
          const newStage = st && !seen.has(st) ? (seen.add(st), st) : null;
          const prev = i > 0 ? Date.parse(items[i - 1]!.at) : first;
          const gapH = (Date.parse(it.at) - prev) / 3_600_000;
          return (
            <li key={i}>
              {gapH >= 6 && <p className="my-1 text-xs text-gray-400">— {gapH >= 48 ? t("{n} days later", { n: Math.round(gapH / 24) }) : t("{n} h later", { n: Math.round(gapH) })} —</p>}
              <span className="mr-2 text-xs tabular-nums text-gray-500">{fmtTime(it.at)}</span>
              {it.kind === "page" ? <>{t("opened")} <span className="font-mono">{it.path ?? "?"}</span></> : <span className="font-medium">{it.kind}</span>}
              {it.refHost && <span className="text-xs text-gray-500"> · {t("from")} {it.refHost}</span>}
              {it.src && <span className="text-xs text-gray-500"> · {t("label")} {it.src}</span>}
              {it.amount !== null && it.amount !== 0 && <span className="text-xs text-gray-700"> · {money(it.amount)}</span>}
              {newStage && <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-xs text-brand-700">{t("step:")} {newStage}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
