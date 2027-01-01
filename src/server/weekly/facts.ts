import "server-only";
import { moneyTable } from "../../lib/channelMoney";
import { localDate } from "../../lib/dates";
import type { Block } from "../../lib/boards";
import { type AdLine, chooseAction, lastWeek, type Pair, type WeekAction, type WeekFacts } from "../../lib/weekly";
import { loadBoardData } from "../analytics/engine";
import { AccessDeniedError, getCompanyAccess, getCompanyTabs } from "../auth/authz";
import { PROVIDER_LABEL } from "../companyStatus";
import type { Queryable } from "../db";
import { loadJourney, type PaymentsCache } from "../journey";
import type { Warehouse, WarehouseProvider } from "../warehouse/types";

// The numbers of the last full week, taken from the same places as the dashboard ("Spent on ads →
// money back" and "Which ads sell"), so the phone never says something else than the screen.

const METRICS = { spend: "x.ad_spend", revenue: "x.revenue", sales: "x.sales", leads: "x.leads", visits: "ga4.sessions" } as const;
type MetricKey = keyof typeof METRICS;

export interface WeekResults {
  facts: WeekFacts;
  /** null for people who only look at the company: there is nothing they could do about it. */
  action: WeekAction | null;
}

export async function loadWeek(
  db: Queryable,
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>,
  userId: string,
  companyId: string,
  opts: { now: Date; encryptionKey?: string | null; cache?: PaymentsCache },
): Promise<WeekResults> {
  const [access, tabs] = await Promise.all([getCompanyAccess(db, userId, companyId), getCompanyTabs(db, userId, companyId)]);
  if (!access || !tabs.includes("dashboard")) throw new AccessDeniedError();
  const company = (await db.query<{ timezone: string; business_type: string }>(`select timezone, business_type from public.companies where id = $1`, [companyId])).rows[0];
  if (!company) throw new AccessDeniedError();
  const range = lastWeek(localDate(opts.now, company.timezone));

  const keys = Object.keys(METRICS) as MetricKey[];
  const blocks = keys.map((k): Block => ({ id: k, type: "metric", title: k, series: [{ expr: METRICS[k] }], chart: "number", grain: "day", compare: true, width: "quarter" }));
  const [board, journey, broken] = await Promise.all([
    loadBoardData(db, getWarehouse, userId, companyId, range, blocks),
    loadJourney(db, getWarehouse, userId, companyId, range, { encryptionKey: opts.encryptionKey, cache: opts.cache }),
    db.query<{ id: string; provider_id: string }>(
      `select c.id, c.provider_id from public.company_connections c left join public.connection_checks k on k.connection_id = c.id
        where c.company_id = $1 and c.mode = 'live' and c.activated_at is not null
          and (c.status in ('expired', 'error') or (c.status = 'connected' and k.status = 'problem' and k.escalated))
        order by c.created_at`,
      [companyId],
    ),
  ]);

  const series = (k: MetricKey) => board.blocks.find((b) => b.block.id === k)?.series[0];
  const pair = (k: MetricKey): Pair => ({ now: series(k)?.total ?? null, before: series(k)?.previousTotal ?? null });

  const paymentsReady = journey.payments?.status === "ready";
  const canTell = journey.status === "ready" && (paymentsReady || Boolean(journey.ga4?.hasData));
  const table = canTell ? moneyTable(journey, paymentsReady ? "payments" : "last") : null;
  const seesVisits = Boolean(journey.ga4?.hasData);
  const ads: AdLine[] | null = table
    ? table.ads.map((r) => ({ channel: r.channel, spend: r.spend, visits: seesVisits ? r.visits : null, actions: r.actions, buyers: r.buyers, revenue: r.revenue, profit: r.profit }))
    : null;
  const best = [...(table?.free ?? [])].sort((a, b) => b.visits - a.visits)[0];

  const facts: WeekFacts = {
    ...range,
    businessType: company.business_type,
    spend: pair("spend"),
    spendCurrency: series("spend")?.currency ?? journey.spendCurrency,
    revenue: pair("revenue"),
    currency: table?.currency ?? series("revenue")?.currency ?? null,
    sales: pair("sales"),
    leads: pair("leads"),
    visits: pair("visits"),
    ads,
    bestFree: best && best.visits > 0 ? { channel: best.channel, visits: best.visits } : null,
    broken: broken.rows.map((c) => ({ id: c.id, name: PROVIDER_LABEL[c.provider_id] ?? c.provider_id })),
    paymentsFailed: journey.payments?.status === "failed",
    sample: keys.some((k) => series(k)?.notes.includes("Sample data.")),
  };
  const action = chooseAction(facts);
  return { facts, action: access === "manage" && tabs.includes(action.tab) ? action : null };
}
