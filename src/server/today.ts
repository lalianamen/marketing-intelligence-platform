import "server-only";
import { unstable_cache } from "next/cache";
import { resolveRange } from "./metrics/dashboard";
import { PROVIDER_LABEL } from "./companyStatus";
import type { ServerConfig } from "./config";
import { redact } from "./crypto";
import type { Queryable } from "./db";
import { listLeads, type Lead } from "./leads";
import { openStarts } from "./start/start";
import { paymentInfo } from "./studio/metaForm";
import type { WarehouseProvider, Warehouse } from "./warehouse/types";
import { brokenSources, loadWeek } from "./weekly/facts";
import { hasPaymentCheck, type PaymentInfo } from "../lib/studio/payment";
import { connectTask, failedAdTask, leadTasks, paymentTask, setupTask, sourceTask, startTask, type TodayTask, weekTask } from "../lib/today";
import type { WeekFacts } from "../lib/weekly";
import type { TabKey } from "../lib/tabs";

// "Today": what waits for the person, most urgent first. Two parts, because the screen must open at
// once: quickTasks reads only our own database; loadSlow asks the warehouse and the ad platforms.

const PAYMENT_KEEP_S = 600;
const MAX_PER_KIND = 3;

interface Company {
  id: string;
  timezone: string;
}

export async function quickTasks(db: Queryable, company: Company, tabs: TabKey[]): Promise<TodayTask[]> {
  const sees = (tab: TabKey) => tabs.includes(tab);
  const [leads, broken, sources, failed, starts] = await Promise.all([
    sees("leads") ? listLeads(db, company.id, "new") : ([] as Lead[]),
    sees("connections") ? brokenSources(db, company.id) : [],
    sees("connections")
      ? db.query<{ id: string; provider_id: string; mode: string; activated_at: Date | null }>(`select id, provider_id, mode, activated_at from public.company_connections where company_id = $1 and status <> 'disconnected' order by created_at`, [company.id]).then((r) => r.rows)
      : null,
    sees("studio")
      ? db.query<{ name: string; platform: string; search: boolean; media_ids: string[] }>(
          `select c.name, a.platform, c.search is not null as search, c.media_ids from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id
            where c.company_id = $1 and c.status = 'failed' and c.created_at > now() - interval '14 days' order by c.created_at desc limit ${MAX_PER_KIND}`,
          [company.id],
        ).then((r) => r.rows)
      : [],
    sees("studio") ? openStarts(db, [company.id]) : null,
  ]);
  const start = starts?.get(company.id);
  const out = [
    ...leadTasks(leads, new Date()),
    ...broken.slice(0, MAX_PER_KIND).map(sourceTask),
    ...(start ? [startTask(start)] : []),
    ...failed.map(failedAdTask),
    ...(sources ?? []).filter((c) => c.mode !== "manual" && !c.activated_at).slice(0, MAX_PER_KIND).map((c) => setupTask({ id: c.id, name: PROVIDER_LABEL[c.provider_id] ?? c.provider_id })),
  ];
  if (sources && sources.length === 0) out.push(connectTask());
  return out;
}

export interface SlowPart {
  /** null: the numbers did not answer this time. */
  facts: WeekFacts | null;
  tasks: TodayTask[];
}

/** Never throws: a silent source leaves its part out, the rest of the screen still works. */
export async function loadSlow(db: Queryable, getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>, userId: string, company: Company, tabs: TabKey[], cfg: ServerConfig): Promise<SlowPart> {
  const quiet = (what: string) => (err: unknown) => {
    console.error(JSON.stringify({ level: "warn", msg: `today.${what}_failed`, error: redact(String((err as Error)?.message ?? err)) }));
    return null;
  };
  const [week, payments] = await Promise.all([
    loadWeek(db, getWarehouse, userId, company.id, { now: new Date(), cfg, range: resolveRange({ days: 7 }, company.timezone), knownBroken: true }).catch(quiet("numbers")),
    tabs.includes("studio") ? paymentTasks(db, company.id).catch(quiet("payments")) : null,
  ]);
  return { facts: week?.facts ?? null, tasks: [...(payments ?? []), ...(week?.action ? [weekTask(week.action)] : [])] };
}

/** Only accounts whose ads are switched on: a card missing where nothing runs is not urgent. */
async function paymentTasks(db: Queryable, companyId: string): Promise<TodayTask[]> {
  const accounts = (
    await db.query<{ id: string; platform: string; external_id: string }>(
      `select distinct a.id, a.platform, a.external_id from public.studio_accounts a join public.studio_campaigns c on c.account_id = a.id
        where a.company_id = $1 and a.status = 'connected' and c.status = 'active'`,
      [companyId],
    )
  ).rows;
  const all = await Promise.all(
    accounts.map(async (a) => {
      if (!hasPaymentCheck(a.platform)) return null;
      const info: PaymentInfo = await unstable_cache(() => paymentInfo(db, companyId, a.id), ["today-payment", companyId, a.id], { revalidate: PAYMENT_KEEP_S })().catch(() => ({ state: "unknown" }));
      return paymentTask(a.platform, a.external_id, info);
    }),
  );
  return all.filter((x): x is TodayTask => x !== null);
}

/** People waiting for an answer: the number next to the menu item. */
export async function waitingCount(db: Queryable, companyId: string): Promise<number> {
  return Number((await db.query<{ n: string }>(`select count(distinct coalesce(phone_key, id::text)) as n from public.leads where company_id = $1 and status = 'new'`, [companyId])).rows[0]?.n ?? 0);
}
