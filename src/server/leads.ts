import { randomInt } from "node:crypto";
import { phoneKey, showPhone, type FormPlace, FORM_PLACES, type LeadKind, type LeadSource, type LeadStatus, LEAD_STATUSES } from "@/lib/leads";
import { isLocale, makeT, type Locale, INTL_TAG } from "@/lib/i18n";
import type { ServerConfig } from "./config";
import type { Queryable } from "./db";
import { emailConfigured, escapeHtml, sendEmail } from "./email/resend";
import type { FetchLike } from "./connectors/google";

// Requests and calls in one list. Rows come from the public request page, by hand and from the
// connected sources (leadSources.ts). Names and phones live only in public.leads: never in logs.
// No "server-only": the background run and the tests import this too.

export interface Lead {
  id: string;
  source: LeadSource;
  kind: LeadKind;
  channel: string | null;
  name: string | null;
  phone: string | null;
  phoneKey: string | null;
  email: string | null;
  message: string | null;
  city: string | null;
  missed: boolean;
  seconds: number | null;
  receivedAt: string;
  status: LeadStatus;
  amount: number | null;
  note: string | null;
  /** How many times this person has contacted the business, this time included. */
  times: number;
}

export interface NewLead {
  source: LeadSource;
  externalId: string;
  kind: LeadKind;
  channel?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  message?: string | null;
  city?: string | null;
  missed?: boolean;
  seconds?: number | null;
  receivedAt: string;
  status?: LeadStatus;
  /** The source erased this person: ours goes too. */
  erased?: boolean;
}

const cut = (v: string | null | undefined, n: number) => {
  const s = (v ?? "").trim();
  return s ? s.slice(0, n) : null;
};

/** Adds new rows and completes known ones. What the person chose (status, money, note) is never touched. */
export async function saveLeads(db: Queryable, who: { companyId: string; workspaceId: string }, list: NewLead[]): Promise<number> {
  const seen = new Map(list.filter((l) => l.externalId).map((l) => [`${l.source}|${l.externalId}`, l]));
  const rows = [...seen.values()].filter((l) => !l.erased).map((l) => ({
    source: l.source, external_id: l.externalId.slice(0, 200), kind: l.kind, channel: cut(l.channel, 160), name: cut(l.name, 200), phone: cut(l.phone, 40),
    phone_key: phoneKey(l.phone), email: cut(l.email, 200), message: cut(l.message, 4000), city: cut(l.city, 120), missed: Boolean(l.missed),
    seconds: l.seconds == null ? null : Math.max(0, Math.round(l.seconds)), received_at: l.receivedAt, status: l.status ?? "new",
  }));
  let added = 0;
  if (rows.length) {
    const r = await db.query<{ added: boolean }>(
      `insert into public.leads as l (company_id, workspace_id, source, external_id, kind, channel, name, phone, phone_key, email, message, city, missed, seconds, received_at, status)
       select $1, $2, x.source, x.external_id, x.kind, x.channel, x.name, x.phone, x.phone_key, x.email, x.message, x.city, x.missed, x.seconds, x.received_at, x.status
         from jsonb_to_recordset($3::jsonb) as x(source text, external_id text, kind text, channel text, name text, phone text, phone_key text, email text, message text, city text, missed boolean, seconds integer, received_at timestamptz, status text)
       on conflict (company_id, source, external_id) do update
         set channel = coalesce(excluded.channel, l.channel), name = coalesce(l.name, excluded.name), phone = coalesce(l.phone, excluded.phone), phone_key = coalesce(l.phone_key, excluded.phone_key),
             email = coalesce(l.email, excluded.email), message = coalesce(excluded.message, l.message), city = coalesce(l.city, excluded.city),
             missed = excluded.missed, seconds = coalesce(excluded.seconds, l.seconds), updated_at = now()
         where l.status <> 'deleted'
       returning (xmax = 0) as added`,
      [who.companyId, who.workspaceId, JSON.stringify(rows)],
    );
    added = r.rows.filter((x) => x.added).length;
  }
  for (const l of seen.values()) if (l.erased) await eraseLead(db, who.companyId, { source: l.source, externalId: l.externalId });
  // Somebody missed the call, then talked to the same person: nobody is waiting any more.
  await db.query(
    `update public.leads m set status = 'talking', updated_at = now()
      where m.company_id = $1 and m.status = 'new' and m.missed and m.phone_key is not null
        and exists (select 1 from public.leads a where a.company_id = m.company_id and a.phone_key = m.phone_key and a.kind = 'call' and not a.missed and a.status <> 'deleted' and a.received_at > m.received_at)`,
    [who.companyId],
  );
  return added;
}

/** Removes the person's data and keeps an empty mark, so the next load does not bring them back. */
export async function eraseLead(db: Queryable, companyId: string, which: { id: string } | { source: LeadSource; externalId: string }): Promise<void> {
  const [where, args] = "id" in which
    // Asked by a person: every call and request from the same number goes too.
    ? ["(id = $2 or phone_key = (select phone_key from public.leads where id = $2 and company_id = $1))", [which.id]]
    : ["source = $2 and external_id = $3", [which.source, which.externalId]];
  await db.query(
    `update public.leads set status = 'deleted', name = null, phone = null, phone_key = null, email = null, message = null, city = null, note = null, channel = null, amount = null, alerted_at = now(), updated_at = now()
      where company_id = $1 and ${where}`,
    [companyId, ...args],
  );
}

export async function updateLead(db: Queryable, companyId: string, id: string, x: { status: LeadStatus; amount: number | null; note: string | null }): Promise<boolean> {
  const r = await db.query<{ phone_key: string | null }>(
    `update public.leads set status = $3, amount = $4, note = $5, updated_at = now() where id = $2 and company_id = $1 and status <> 'deleted' returning phone_key`,
    [companyId, id, x.status, x.status === "won" ? x.amount : null, cut(x.note, 1000)],
  );
  const key = r.rows[0]?.phone_key;
  // The list shows one line for a person who called several times; answering them answers every try.
  if (key && x.status !== "new") await db.query(`update public.leads set status = $3, updated_at = now() where company_id = $1 and phone_key = $2 and status = 'new'`, [companyId, key, x.status]);
  return Boolean(r.rowCount);
}

/** One tap "already answered": only a waiting request changes, the note and the money stay. */
export async function markAnswered(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(
    `update public.leads set status = 'talking', updated_at = now()
      where company_id = $1 and status = 'new' and (id = $2 or phone_key = (select phone_key from public.leads where id = $2 and company_id = $1))`,
    [companyId, id],
  );
}

type Row = {
  id: string; source: LeadSource; kind: LeadKind; channel: string | null; name: string | null; phone: string | null; phone_key: string | null; email: string | null; message: string | null;
  city: string | null; missed: boolean; seconds: number | null; received_at: Date | string; status: LeadStatus; amount: string | null; note: string | null; times: string | number;
};
const toLead = (r: Row): Lead => ({
  id: r.id, source: r.source, kind: r.kind, channel: r.channel, name: r.name, phone: r.phone, phoneKey: r.phone_key, email: r.email, message: r.message, city: r.city, missed: r.missed,
  seconds: r.seconds, receivedAt: new Date(r.received_at).toISOString(), status: r.status, amount: r.amount == null ? null : Number(r.amount), note: r.note, times: Number(r.times),
});

export type LeadView = LeadStatus | "all";
export const LIST_MAX = 200;

/** Newest first. A person who tried several times is one line (the latest try); every paid job keeps its own. */
export async function listLeads(db: Queryable, companyId: string, view: LeadView): Promise<Lead[]> {
  const r = await db.query<Row>(
    `select * from (
       select l.*, count(*) over (partition by coalesce(l.phone_key, l.id::text)) as times,
              row_number() over (partition by coalesce(l.phone_key, l.id::text), l.status order by l.received_at desc) as n
         from public.leads l where l.company_id = $1 and l.status <> 'deleted'
     ) x
     where ($2 = 'all' or x.status = $2) and (x.n = 1 or x.amount is not null)
     order by x.received_at desc limit ${LIST_MAX}`,
    [companyId, view],
  );
  return r.rows.map(toLead);
}

export async function anyLeads(db: Queryable, companyId: string): Promise<boolean> {
  return Boolean((await db.query(`select 1 from public.leads where company_id = $1 limit 1`, [companyId])).rows.length);
}

export interface LeadSummary {
  /** People waiting, whenever they came. */
  waiting: number;
  counts: Record<LeadStatus, number>;
  /** The last 30 days, by where people came from. */
  channels: { source: LeadSource; channel: string | null; leads: number; missed: number; won: number; money: number }[];
}

export async function leadSummary(db: Queryable, companyId: string): Promise<LeadSummary> {
  const [st, ch] = await Promise.all([
    db.query<{ status: LeadStatus; n: string }>(
      `select status, count(distinct coalesce(phone_key, id::text)) as n from public.leads where company_id = $1 and status <> 'deleted' group by status`,
      [companyId],
    ),
    db.query<{ source: LeadSource; channel: string | null; leads: string; missed: string; won: string; money: string }>(
      `select source, channel, count(distinct coalesce(phone_key, id::text)) as leads, count(*) filter (where missed) as missed, count(distinct coalesce(phone_key, id::text)) filter (where status = 'won') as won, coalesce(sum(amount) filter (where status = 'won'), 0) as money
         from public.leads where company_id = $1 and status <> 'deleted' and received_at > now() - interval '30 days' group by source, channel order by 3 desc, 6 desc limit 50`,
      [companyId],
    ),
  ]);
  const counts = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>;
  for (const x of st.rows) counts[x.status] = Number(x.n);
  return { waiting: counts.new, counts, channels: ch.rows.map((x) => ({ source: x.source, channel: x.channel, leads: Number(x.leads), missed: Number(x.missed), won: Number(x.won), money: Number(x.money) })) };
}

// ---------------------------------------------------------------------------
// Settings and the public request page
// ---------------------------------------------------------------------------

export interface LeadSettings {
  token: string;
  formOn: boolean;
  alerts: boolean;
}

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const newToken = () => Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** The company's settings; made on the first visit. */
export async function leadSettings(db: Queryable, who: { companyId: string; workspaceId: string }, lang: Locale = "en"): Promise<LeadSettings> {
  const read = async () => (await db.query<{ form_token: string; form_on: boolean; alerts: boolean }>(`select form_token, form_on, alerts from public.lead_settings where company_id = $1`, [who.companyId])).rows[0];
  let s = await read();
  if (!s) {
    await db.query(`insert into public.lead_settings (company_id, workspace_id, form_token, lang) values ($1, $2, $3, $4) on conflict (company_id) do nothing`, [who.companyId, who.workspaceId, newToken(), lang]);
    s = (await read())!;
  }
  return { token: s.form_token, formOn: s.form_on, alerts: s.alerts };
}

export async function saveLeadSettings(db: Queryable, companyId: string, x: { formOn?: boolean; alerts?: boolean }, lang: Locale): Promise<void> {
  await db.query(`update public.lead_settings set form_on = coalesce($2, form_on), alerts = coalesce($3, alerts), lang = $4, updated_at = now() where company_id = $1`, [companyId, x.formOn ?? null, x.alerts ?? null, lang]);
}

export const formUrl = (appUrl: string, token: string, place?: FormPlace) => `${appUrl.replace(/\/+$/, "")}/f/${token}${place ? `?from=${place}` : ""}`;
export const formPrivacyUrl = (appUrl: string, token: string) => `${appUrl.replace(/\/+$/, "")}/f/${token}/privacy`;

export interface PublicForm {
  companyId: string;
  workspaceId: string;
  company: string;
  on: boolean;
}

export async function publicForm(db: Queryable, token: string): Promise<PublicForm | null> {
  if (!/^[a-z0-9]{12,40}$/.test(token)) return null;
  const r = (await db.query<{ company_id: string; workspace_id: string; name: string; form_on: boolean }>(
    `select s.company_id, s.workspace_id, c.name, s.form_on from public.lead_settings s join public.companies c on c.id = s.company_id where s.form_token = $1 and c.status = 'active'`,
    [token],
  )).rows[0];
  return r ? { companyId: r.company_id, workspaceId: r.workspace_id, company: r.name, on: r.form_on } : null;
}

// ---------------------------------------------------------------------------
// E-mail about a new request
// ---------------------------------------------------------------------------

const PER_EMAIL = 20;

export function leadEmail(appUrl: string, company: string, tz: string, lang: Locale, leads: Lead[]): { subject: string; text: string; html: string } {
  const t = makeT(lang);
  const link = `${appUrl.replace(/\/+$/, "")}/app/leads`;
  const one = leads[0]!;
  const what = (l: Lead) => (l.missed ? t("Missed call") : t({ call: "Phone call", form: "Request", message: "Message", booking: "Booking" }[l.kind]));
  const who = (l: Lead) => [l.name, showPhone(l.phoneKey, l.phone), l.email].filter(Boolean).join(", ") || t("No contact details");
  const where = (l: Lead) => (l.channel ? (Object.values(FORM_PLACES).includes(l.channel as never) ? t(l.channel) : l.channel) : "");
  const when = (l: Lead) => new Date(l.receivedAt).toLocaleString(INTL_TAG[lang], { dateStyle: "medium", timeStyle: "short", timeZone: tz });
  // A line break in a name must not break the subject.
  const subject = `${company}: ${leads.length === 1 ? `${what(one)}, ${who(one)}` : t("New requests: {n}", { n: leads.length })}`.replace(/\s+/g, " ").slice(0, 200);
  const hurry = t("Answer quickly: people usually go with whoever answers first.");
  const text = [
    ...leads.map((l) => [`${what(l)} · ${when(l)}${where(l) ? ` · ${where(l)}` : ""}`, who(l), l.message].filter(Boolean).join("\n")),
    hurry,
    link,
  ].join("\n\n");
  const html = `${leads.map((l) => `<p><strong>${escapeHtml(what(l))}</strong> · ${escapeHtml(when(l))}${where(l) ? ` · ${escapeHtml(where(l))}` : ""}<br/>${escapeHtml([l.name, l.email].filter(Boolean).join(", "))}${
    l.phoneKey ? ` <a href="tel:${escapeHtml(l.phoneKey)}">${escapeHtml(showPhone(l.phoneKey, l.phone))}</a>` : escapeHtml(l.phone ?? "")}${l.message ? `<br/>${escapeHtml(l.message).replace(/\n/g, "<br/>")}` : ""}</p>`).join("\n")}
<p>${escapeHtml(hurry)}</p><p><a href="${escapeHtml(link)}">${escapeHtml(t("Open the list"))}</a></p>`;
  return { subject, text, html };
}

/** E-mails the workspace owners about requests nobody has been told about yet; one letter per company. */
export async function sendLeadAlerts(db: Queryable, cfg: ServerConfig, f?: FetchLike, companyId: string | null = null): Promise<number> {
  const due = await db.query<{ company_id: string; workspace_id: string; name: string; timezone: string; lang: string }>(
    `select distinct l.company_id, c.workspace_id, c.name, c.timezone, coalesce(s.lang, 'en') as lang
       from public.leads l join public.companies c on c.id = l.company_id left join public.lead_settings s on s.company_id = l.company_id
      where l.alerted_at is null and l.status = 'new' and l.received_at > now() - interval '1 day' and coalesce(s.alerts, true) and c.status = 'active' and ($1::uuid is null or l.company_id = $1)
      limit 50`,
    [companyId],
  );
  let sent = 0;
  for (const c of due.rows) {
    // Taken first, so two runs never send the same letter.
    const taken = await db.query<Row>(
      `update public.leads set alerted_at = now() where id in (
         select id from public.leads where company_id = $1 and alerted_at is null and status = 'new' and received_at > now() - interval '1 day' order by received_at limit ${PER_EMAIL} for update skip locked)
       returning *, 1 as times`,
      [c.company_id],
    );
    if (!taken.rows.length || !emailConfigured(cfg.email)) continue;
    const to = (await db.query<{ email: string }>(`select e.email from private.user_emails(array(select user_id from public.workspace_members where workspace_id = $1 and role = 'owner')) e`, [c.workspace_id])).rows.map((x) => x.email).filter(Boolean);
    if (!to.length) continue;
    const leads = taken.rows.map(toLead).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const res = await sendEmail(cfg.email, { to, ...leadEmail(cfg.appUrl, c.name, c.timezone, isLocale(c.lang) ? c.lang : "en", leads) }, f);
    if (res.sent) sent++;
    else {
      await db.query(`update public.leads set alerted_at = null where id = any($1::uuid[])`, [taken.rows.map((x) => x.id)]);
      console.error(JSON.stringify({ level: "warn", msg: "leads.email_failed", company_id: c.company_id, error: res.error }));
    }
  }
  return sent;
}
