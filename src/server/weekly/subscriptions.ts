import "server-only";
import type { Locale } from "../../lib/i18n";
import { nextSend } from "../../lib/weekly";
import { requireCompanyAccess, requireTab } from "../auth/authz";
import type { Queryable } from "../db";
import type { PushDevice } from "./push";

// Who gets the results of the week, and how.

export interface WeeklyState {
  byPush: boolean;
  byEmail: boolean;
  nextAt: Date | null;
  lastResult: "sent" | "phone_gone" | "failed" | null;
  /** Push addresses of this person's own devices (to know whether the one in hand is among them). */
  devices: string[];
}

export async function weeklyState(db: Queryable, userId: string, companyId: string): Promise<WeeklyState> {
  const [sub, dev] = await Promise.all([
    db.query<{ by_push: boolean; by_email: boolean; next_at: Date; last_result: WeeklyState["lastResult"] }>(`select by_push, by_email, next_at, last_result from public.weekly_subscriptions where user_id = $1 and company_id = $2`, [userId, companyId]),
    db.query<{ endpoint: string }>(`select endpoint from public.push_devices where user_id = $1`, [userId]),
  ]);
  const s = sub.rows[0];
  return { byPush: s?.by_push ?? false, byEmail: s?.by_email ?? false, nextAt: s?.next_at ?? null, lastResult: s?.last_result ?? null, devices: dev.rows.map((d) => d.endpoint) };
}

/** One address belongs to one person: whoever signed in on this phone last. */
export async function saveDevice(db: Queryable, userId: string, d: PushDevice): Promise<void> {
  await db.query(
    `insert into public.push_devices (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)
     on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    [userId, d.endpoint, d.p256dh, d.auth],
  );
  // A person has a few devices, not hundreds: the oldest ones go.
  await db.query(`delete from public.push_devices where id in (select id from public.push_devices where user_id = $1 order by coalesce(last_ok_at, created_at) desc offset 10)`, [userId]);
}

export async function setWeekly(db: Queryable, userId: string, companyId: string, want: { push?: boolean; email?: boolean }, lang: Locale, now = new Date()): Promise<void> {
  await requireCompanyAccess(db, userId, companyId, "read");
  await requireTab(db, userId, companyId, ["dashboard"]);
  const cur = await weeklyState(db, userId, companyId);
  const push = want.push ?? cur.byPush;
  const email = want.email ?? cur.byEmail;
  if (!push && !email) {
    await db.query(`delete from public.weekly_subscriptions where user_id = $1 and company_id = $2`, [userId, companyId]);
    return;
  }
  const tz = (await db.query<{ timezone: string }>(`select timezone from public.companies where id = $1`, [companyId])).rows[0]!.timezone;
  await db.query(
    `insert into public.weekly_subscriptions (user_id, company_id, by_push, by_email, lang, next_at) values ($1, $2, $3, $4, $5, $6)
     on conflict (user_id, company_id) do update set by_push = excluded.by_push, by_email = excluded.by_email, lang = excluded.lang,
       next_at = excluded.next_at, attempts = 0, last_result = null, updated_at = now()`,
    [userId, companyId, push, email, lang, nextSend(now, tz)],
  );
}
