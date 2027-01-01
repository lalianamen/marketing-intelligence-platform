import "server-only";
import { isLocale, makeT, type Locale } from "../../lib/i18n";
import { actionText, nextSend, pushMessage, weekLabel, weekLines } from "../../lib/weekly";
import { AccessDeniedError } from "../auth/authz";
import type { ServerConfig } from "../config";
import type { FetchLike } from "../connectors/google";
import { redact } from "../crypto";
import type { Queryable } from "../db";
import { type EmailMessage, emailConfigured, escapeHtml, sendEmail } from "../email/resend";
import type { PaymentsCache } from "../journey";
import type { Warehouse, WarehouseProvider } from "../warehouse/types";
import { loadWeek, type WeekResults } from "./facts";
import { type PushDevice, pushKeys, sendPush } from "./push";

// Sends the results of the week to the people who asked for them. Called by the database when
// something is due (private.wake_weekly) and by the "Send now" button.

const MAX_ATTEMPTS = 4;
const RETRY = "15 minutes";

export interface WeeklyDeps {
  cfg: ServerConfig;
  getWarehouse: (p: WarehouseProvider) => Promise<Warehouse>;
  now?: () => Date;
  fetchImpl?: FetchLike;
  cache?: PaymentsCache;
}
export type SendResult = "sent" | "phone_gone" | "failed";

interface Sub {
  user_id: string;
  company_id: string;
  by_push: boolean;
  by_email: boolean;
  lang: string;
  attempts: number;
  company: string;
  timezone: string;
}

const SUB = `s.user_id, s.company_id, s.by_push, s.by_email, s.lang, s.attempts, c.name as company, c.timezone`;
const weekUrl = (companyId: string) => `/app/companies/${companyId}/open?to=weekly`;

export function weekEmail(appUrl: string, companyId: string, company: string, w: WeekResults, locale: Locale, phoneGone: boolean): Omit<EmailMessage, "to"> {
  const t = makeT(locale);
  const link = appUrl.replace(/\/+$/, "") + weekUrl(companyId);
  const lines = weekLines(w.facts, t);
  if (!lines.length) lines.push(t("No numbers for this week yet."));
  const a = w.action ? actionText(w.action, t) : null;
  const gone = phoneGone ? t("Your phone no longer takes notifications, so the results came by e-mail. Open them on the phone and press the button again.") : null;
  const subject = `${company}: ${t("results of the week")}, ${weekLabel(w.facts, locale)}`;
  const text = [lines.join("\n"), a && `${t("To do: {what}", { what: a.title })}\n${a.why}`, gone, link].filter(Boolean).join("\n\n");
  const html = `<h2 style="margin:0 0 12px">${escapeHtml(company)}: ${escapeHtml(weekLabel(w.facts, locale))}</h2>
${lines.map((l) => `<p style="margin:0 0 6px;font-size:16px">${escapeHtml(l)}</p>`).join("\n")}
${a ? `<p style="margin:16px 0 4px;font-size:16px"><strong>${escapeHtml(t("To do: {what}", { what: a.title }))}</strong></p><p style="margin:0 0 12px">${escapeHtml(a.why)}</p>` : ""}
${gone ? `<p>${escapeHtml(gone)}</p>` : ""}<p><a href="${escapeHtml(link)}">${escapeHtml(t("Open the results"))}</a></p>`;
  return { subject, text, html };
}

async function deliver(db: Queryable, deps: WeeklyDeps, s: Sub): Promise<SendResult> {
  const { cfg } = deps;
  const locale: Locale = isLocale(s.lang) ? s.lang : "en";
  const w = await loadWeek(db, deps.getWarehouse, s.user_id, s.company_id, { now: deps.now?.() ?? new Date(), encryptionKey: cfg.tokenEncryptionKey, cache: deps.cache });
  let pushed = false;
  let phoneGone = false;
  if (s.by_push && cfg.tokenEncryptionKey) {
    const devices = (await db.query<PushDevice & { id: string }>(`select id, endpoint, p256dh, auth from public.push_devices where user_id = $1`, [s.user_id])).rows;
    const keys = await pushKeys(db, cfg.tokenEncryptionKey);
    const msg = { ...pushMessage(s.company, w.facts, w.action, locale), url: weekUrl(s.company_id), tag: `week-${s.company_id}` };
    const results = await Promise.all(devices.map(async (d) => ({ id: d.id, r: await sendPush(keys, cfg.appUrl, d, msg, deps.fetchImpl) })));
    const ids = (r: string) => results.filter((x) => x.r === r).map((x) => x.id);
    if (ids("sent").length) await db.query(`update public.push_devices set last_ok_at = now() where id = any($1::uuid[])`, [ids("sent")]);
    if (ids("gone").length) await db.query(`delete from public.push_devices where id = any($1::uuid[])`, [ids("gone")]);
    pushed = ids("sent").length > 0;
    phoneGone = !pushed && ids("failed").length === 0;
  }
  let mailed = false;
  // The person asked for the results: when no phone takes them any more, they still arrive.
  if (s.by_email || phoneGone) {
    if (emailConfigured(cfg.email)) {
      const to = (await db.query<{ email: string }>(`select e.email from private.user_emails(array[$1]::uuid[]) e`, [s.user_id])).rows.map((r) => r.email).filter(Boolean);
      const res = await sendEmail(cfg.email, { to, ...weekEmail(cfg.appUrl, s.company_id, s.company, w, locale, phoneGone) }, deps.fetchImpl);
      mailed = res.sent;
      if (!res.sent) console.error(JSON.stringify({ level: "warn", msg: "weekly.email_failed", error: res.error }));
    }
  }
  if (phoneGone && mailed) return "phone_gone";
  return pushed || mailed ? "sent" : "failed";
}

/** "Send now": the last full week at once, so the person sees what will come. Keeps the schedule. */
export async function sendWeekNow(db: Queryable, deps: WeeklyDeps, userId: string, companyId: string): Promise<SendResult> {
  const s = (await db.query<Sub>(`select ${SUB} from public.weekly_subscriptions s join public.companies c on c.id = s.company_id where s.user_id = $1 and s.company_id = $2`, [userId, companyId])).rows[0];
  if (!s) return "failed";
  const r = await deliver(db, deps, s);
  if (r !== "failed") await db.query(`update public.weekly_subscriptions set last_sent_at = now(), last_result = $3, updated_at = now() where user_id = $1 and company_id = $2`, [userId, companyId, r]);
  return r;
}

export async function runWeeklyWork(db: Queryable, deps: WeeklyDeps, opts: { budgetMs: number }): Promise<{ sent: number; failed: number }> {
  const until = Date.now() + opts.budgetMs;
  const out = { sent: 0, failed: 0 };
  while (Date.now() < until) {
    const now = deps.now?.() ?? new Date();
    // Claimed by moving it a quarter of an hour ahead: a worker that dies leaves it for the next try.
    const s = (
      await db.query<Sub>(
        `update public.weekly_subscriptions s set next_at = $1::timestamptz + interval '${RETRY}', attempts = s.attempts + 1
           from public.companies c
          where c.id = s.company_id and (s.user_id, s.company_id) in (
            select user_id, company_id from public.weekly_subscriptions where next_at <= $1 order by next_at limit 1 for update skip locked)
         returning ${SUB}`,
        [now],
      )
    ).rows[0];
    if (!s) break;
    let result: SendResult = "failed";
    try {
      result = await deliver(db, deps, s);
    } catch (err) {
      if (err instanceof AccessDeniedError) {
        await db.query(`delete from public.weekly_subscriptions where user_id = $1 and company_id = $2`, [s.user_id, s.company_id]);
        continue;
      }
      console.error(JSON.stringify({ level: "error", msg: "weekly.failed", company_id: s.company_id, error: redact(String((err as Error)?.message ?? err)) }));
    }
    if (result === "failed") out.failed++;
    else out.sent++;
    if (result === "failed" && s.attempts < MAX_ATTEMPTS) continue;
    await db.query(
      `update public.weekly_subscriptions set next_at = $3, attempts = 0, last_result = $4, last_sent_at = case when $4 = 'failed' then last_sent_at else $5::timestamptz end, updated_at = now()
        where user_id = $1 and company_id = $2`,
      [s.user_id, s.company_id, nextSend(now, s.timezone), result, now],
    );
  }
  return out;
}
