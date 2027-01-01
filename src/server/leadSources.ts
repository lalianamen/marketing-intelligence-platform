import { zonedTimeToUtc } from "@/lib/dates";
import type { LeadKind, LeadSource, LeadStatus } from "@/lib/leads";
import { googleOAuthConfigured, type ServerConfig } from "./config";
import { decryptSecret, redact } from "./crypto";
import type { Queryable } from "./db";
import { callRailGet, parseCallRailId } from "./connectors/callrail";
import { adsFetch, type FetchLike, parseAdsAccountId, postJson, refreshAccessToken } from "./connectors/google";
import { ConnectorError } from "./connectors/types";
import { saveLeads, sendLeadAlerts, type NewLead } from "./leads";
import { metaPageLeads, type MetaLead } from "./studio/metaLeads";
import { StudioError } from "./studio/http";

// Where requests come from by themselves:
//   CallRail               every tracked call, with the caller's number and where the number was seen;
//   Google Local Services  calls, messages and bookings of the ads (Google Ads API, local_services_lead);
//   Facebook / Instagram   forms filled in right inside the ad (Page's lead forms, leads_retrieval).
// Yelp and Google Business Profile give no names or numbers to an ordinary business account.
// Status: checked with fake answers only, never with a real account.

const DAY = 86400_000;
const MINUTES: Record<Exclude<LeadSource, "form" | "manual">, number> = { callrail: 5, meta_form: 10, google_lsa: 30 };
/** How far back the first reading goes. */
const FIRST_DAYS = { callrail: 14, meta_form: 30, google_lsa: 30 } as const;

export interface LeadSourceRow {
  source: "callrail" | "google_lsa" | "meta_form";
  ref: string;
  company_id: string;
  workspace_id: string;
  account_id: string | null;
  account_name: string | null;
  last_at: Date | null;
  error: string | null;
}

// ---------------------------------------------------------------------------
// CallRail
// ---------------------------------------------------------------------------

interface RailCall {
  id?: string | number;
  start_time?: string;
  direction?: string;
  answered?: boolean;
  voicemail?: boolean;
  duration?: number | null;
  customer_name?: string | null;
  customer_phone_number?: string | null;
  customer_city?: string | null;
  customer_state?: string | null;
  source?: string | null;
  source_name?: string | null;
  lead_status?: string | null;
}

export function callRailLeads(calls: RailCall[]): NewLead[] {
  const out: NewLead[] = [];
  for (const c of calls) {
    const at = Date.parse(c.start_time ?? "");
    if (!c.id || !Number.isFinite(at) || (c.direction && c.direction !== "inbound")) continue;
    // A voicemail is a call nobody picked up: the person waits for a call back.
    const missed = !c.answered || Boolean(c.voicemail);
    out.push({
      source: "callrail", externalId: String(c.id), kind: "call", channel: c.source || c.source_name || null, name: c.customer_name ?? null, phone: c.customer_phone_number ?? null,
      city: [c.customer_city, c.customer_state].filter(Boolean).join(", ") || null, missed, seconds: c.duration ?? null, receivedAt: new Date(at).toISOString(),
      status: c.lead_status === "not_a_lead" ? "lost" : missed ? "new" : "talking",
    });
  }
  return out;
}

async function readCallRail(f: FetchLike, key: string, accountId: string, since: Date): Promise<NewLead[]> {
  const id = parseCallRailId(accountId);
  if (!id) throw new ConnectorError("invalid_request", "callrail: unexpected account id");
  const calls: RailCall[] = [];
  let fields = "source,source_name,lead_status";
  for (let page = 1; page <= 20; page++) {
    const q = new URLSearchParams({ start_date: since.toISOString().slice(0, 10), end_date: new Date(Date.now() + DAY).toISOString().slice(0, 10), per_page: "250", page: String(page), ...(fields ? { fields } : {}), ...(id.company ? { company_id: id.company } : {}) });
    let json: { calls?: RailCall[]; total_pages?: number };
    try {
      json = (await callRailGet(f, key, `/a/${encodeURIComponent(id.account)}/calls.json?${q}`)) as typeof json;
    } catch (err) {
      // A plan without one of the extra fields: the ordinary ones are enough.
      if (!fields || page > 1 || !(err instanceof ConnectorError) || err.code !== "invalid_request") throw err;
      fields = "";
      page--;
      continue;
    }
    calls.push(...(json.calls ?? []));
    if (!json.total_pages || page >= json.total_pages) break;
  }
  return callRailLeads(calls);
}

// ---------------------------------------------------------------------------
// Google Local Services Ads
// ---------------------------------------------------------------------------

export const LSA_LEADS_GAQL =
  "SELECT local_services_lead.id, local_services_lead.creation_date_time, local_services_lead.lead_type, local_services_lead.lead_status, local_services_lead.contact_details, customer.time_zone FROM local_services_lead";

interface LsaRow {
  customer?: { timeZone?: string };
  localServicesLead?: { id?: string | number; creationDateTime?: string; leadType?: string; leadStatus?: string; contactDetails?: { phoneNumber?: string; email?: string; consumerName?: string } };
}

const LSA_KIND: Record<string, LeadKind> = { PHONE_CALL: "call", MESSAGE: "message", BOOKING: "booking" };
const LSA_STATUS: Record<string, LeadStatus> = { ACTIVE: "talking", BOOKED: "booked", DECLINED: "lost", CONSUMER_DECLINED: "lost", DISABLED: "lost", EXPIRED: "lost" };

export function lsaLeads(rows: LsaRow[], since: Date): NewLead[] {
  const out: NewLead[] = [];
  for (const r of rows) {
    const l = r.localServicesLead;
    const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/.exec(l?.creationDateTime ?? "");
    if (!l?.id || !m) continue;
    const at = zonedTimeToUtc(m[1]!, m[2]!, r.customer?.timeZone ?? "UTC");
    if (at < since) continue;
    const c = l.contactDetails ?? {};
    out.push({
      source: "google_lsa", externalId: String(l.id), kind: LSA_KIND[l.leadType ?? ""] ?? "form", channel: "Google Local Services", name: c.consumerName ?? null, phone: c.phoneNumber ?? null, email: c.email ?? null,
      receivedAt: at.toISOString(), status: LSA_STATUS[l.leadStatus ?? ""] ?? "new", erased: l.leadStatus === "WIPED_OUT",
    });
  }
  return out;
}

async function readLsa(f: FetchLike, cfg: ServerConfig, refreshToken: string, accountId: string, since: Date): Promise<NewLead[]> {
  const id = parseAdsAccountId(accountId);
  if (!id) throw new ConnectorError("invalid_request", "google_ads: customer id must be 10 digits");
  const g = cfg.google;
  const token = await refreshAccessToken({ clientId: g.clientId!, clientSecret: g.clientSecret!, fetch: f }, refreshToken);
  const login = id.loginCustomerId ?? g.adsLoginCustomerId?.replace(/-/g, "");
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(g.adsDeveloperToken ? { "developer-token": g.adsDeveloperToken } : {}), ...(login ? { "login-customer-id": login } : {}) };
  const { json } = await postJson(adsFetch(f), `https://googleads.googleapis.com/${g.adsApiVersion}/customers/${id.customerId}/googleAds:searchStream`, headers, { query: LSA_LEADS_GAQL }, "google_ads", { attempts: 2 });
  return lsaLeads(((Array.isArray(json) ? json : [json]) as { results?: LsaRow[] }[]).flatMap((b) => b.results ?? []), since);
}

// ---------------------------------------------------------------------------
// Forms inside Facebook and Instagram
// ---------------------------------------------------------------------------

export function metaLeads(list: MetaLead[]): NewLead[] {
  return list.flatMap((l): NewLead[] => {
    const at = Date.parse(l.created);
    if (!l.id || !Number.isFinite(at)) return [];
    const get = (...names: string[]) => names.map((n) => l.answers.find((a) => a.name === n)?.value).find(Boolean) ?? null;
    const known = new Set(["full_name", "first_name", "last_name", "phone_number", "email", "city"]);
    // Our own forms ask one thing ("need"); forms made in Ads Manager can ask anything.
    const rest = l.answers.filter((a) => !known.has(a.name) && a.value).map((a) => (a.name === "need" ? a.value : `${a.name.replace(/_/g, " ")}: ${a.value}`));
    const network = l.platform === "ig" ? "Instagram" : l.platform === "fb" ? "Facebook" : "Facebook / Instagram";
    return [{
      source: "meta_form", externalId: l.id, kind: "form", channel: l.campaign ? `${network} · ${l.campaign}` : network,
      name: get("full_name") ?? ([get("first_name"), get("last_name")].filter(Boolean).join(" ") || null), phone: get("phone_number"), email: get("email"), city: get("city"),
      message: rest.join("\n") || null, receivedAt: new Date(at).toISOString(),
    }];
  });
}

// ---------------------------------------------------------------------------
// Reading the due ones
// ---------------------------------------------------------------------------

async function read(db: Queryable, cfg: ServerConfig, s: LeadSourceRow, since: Date, f: FetchLike): Promise<NewLead[]> {
  const key = cfg.tokenEncryptionKey;
  if (!key) throw new ConnectorError("not_configured", "the server cannot read stored sign-ins");
  const from = s.source === "meta_form" ? `select ciphertext from public.studio_accounts where id = $1` : `select ciphertext from public.connection_secrets where connection_id = $1`;
  const stored = (await db.query<{ ciphertext: string }>(from, [s.ref])).rows[0];
  if (!stored) throw new ConnectorError("auth_expired", "no stored sign-in");
  const secret = decryptSecret(stored.ciphertext, key, s.ref);
  if (s.source === "callrail") return readCallRail(f, secret, s.account_id ?? "", since);
  if (s.source === "google_lsa") {
    if (!googleOAuthConfigured(cfg)) return [];
    return readLsa(f, cfg, secret, s.account_id ?? "", since);
  }
  if (!cfg.meta.appId || !cfg.meta.appSecret) throw new ConnectorError("not_configured", "Meta is not set up on this server");
  const app = { appId: cfg.meta.appId, appSecret: cfg.meta.appSecret, apiVersion: cfg.meta.apiVersion, redirectUri: cfg.meta.redirectUri };
  return metaLeads(await metaPageLeads(f, app, { id: s.account_id ?? "", token: secret }, await ownForms(db, s.company_id), since));
}

/** Forms this platform made, in case Meta does not list them. */
async function ownForms(db: Queryable, companyId: string): Promise<{ id: string; page: string }[]> {
  const r = await db.query<{ id: string; page: string }>(
    `select distinct state ->> 'form_id' as id, state ->> 'form_page' as page from public.studio_campaigns where company_id = $1 and goal = 'leads' and state ? 'form_id' and created_at > now() - interval '180 days'`,
    [companyId],
  );
  return r.rows;
}

/** Reads the sources that are due (or all of one company's, "Check now"), then tells the owners about new people. */
export async function runLeadWork(db: Queryable, cfg: ServerConfig, o: { deadline: number; companyId?: string; fetch?: FetchLike; emailFetch?: FetchLike }): Promise<{ sources: number; added: number; emails: number }> {
  const f = o.fetch ?? fetch;
  const due = await db.query<LeadSourceRow>(
    `select * from private.lead_source_list() where ($1::uuid is not null and company_id = $1) or ($1::uuid is null and next_at <= now()) order by next_at limit 50`,
    [o.companyId ?? null],
  );
  let sources = 0;
  let added = 0;
  for (const s of due.rows) {
    if (Date.now() > o.deadline) break;
    const startedAt = new Date();
    // Taken by pushing the next time ahead: a second run skips it, a crashed one is simply repeated later.
    const mine = await db.query(
      `insert into public.lead_sources as x (company_id, source, ref, next_at) values ($1, $2, $3, now() + make_interval(mins => $4))
       on conflict (company_id, source, ref) do update set next_at = excluded.next_at where x.next_at <= now() or $5 returning 1`,
      [s.company_id, s.source, s.ref, MINUTES[s.source], Boolean(o.companyId)],
    );
    if (!mine.rows.length) continue;
    sources++;
    try {
      // One day of overlap: a call gets its name and answer a little after it starts. Google erases
      // people later, so its 30 days are read whole every time.
      const since = new Date(s.last_at && s.source !== "google_lsa" ? new Date(s.last_at).getTime() - DAY : Date.now() - FIRST_DAYS[s.source] * DAY);
      const list = await read(db, cfg, s, since, f);
      added += await saveLeads(db, { companyId: s.company_id, workspaceId: s.workspace_id }, list);
      // Most Google Ads accounts have no Local Services ads: no need to ask them every half hour.
      if (s.source === "google_lsa" && !list.length) await db.query(`update public.lead_sources set next_at = now() + interval '6 hours' where company_id = $1 and source = $2 and ref = $3`, [s.company_id, s.source, s.ref]);
      await db.query(`update public.lead_sources set last_at = $4, error = null where company_id = $1 and source = $2 and ref = $3`, [s.company_id, s.source, s.ref, startedAt.toISOString()]);
    } catch (err) {
      const message = redact(err instanceof ConnectorError || err instanceof StudioError ? err.message : "the service did not answer").slice(0, 300);
      if (!(err instanceof ConnectorError) && !(err instanceof StudioError)) console.error(JSON.stringify({ level: "error", msg: "leads.source_failed", source: s.source, company_id: s.company_id, error: redact(String((err as Error)?.message ?? err)) }));
      // last_at stays: the next good reading starts where the last good one ended.
      await db.query(`update public.lead_sources set error = $4, next_at = now() + interval '30 minutes' where company_id = $1 and source = $2 and ref = $3`, [s.company_id, s.source, s.ref, message]);
    }
  }
  return { sources, added, emails: await sendLeadAlerts(db, cfg, o.emailFetch, o.companyId ?? null) };
}

/** The company's connected sources with their state, for the screen. */
export async function leadSources(db: Queryable, companyId: string): Promise<LeadSourceRow[]> {
  return (await db.query<LeadSourceRow>(`select * from private.lead_source_list() where company_id = $1 order by source, account_name`, [companyId])).rows;
}
