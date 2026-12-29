import Papa from "papaparse";
import { unzipFirst } from "../unzip";
import { requestJson, StudioError, type FetchLike } from "./http";
import type { DiscoveredStudioAccount } from "./types";

// Microsoft Advertising (search ads on Bing): sign-in, one way to call its REST API v13, the ad
// accounts of a person and the report on campaigns. Used by the search ads and by the connector.
// - Sign-in: Microsoft's own page (OAuth 2, PKCE). An access token lives about an hour; every refresh
//   also gives a new refresh token, and the previous one keeps working, so the Media library and the
//   connector can each keep their own.
// - Every call also carries the platform's developer token and the ids of the account and its owner
//   ("customer"), so an account is stored as "account~customer".
// Status: tested against mocked HTTP; NOT verified live.

export const MS_SCOPES = ["https://ads.microsoft.com/msads.manage"];
const LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0";
const API = {
  campaign: "https://campaign.api.bingads.microsoft.com/CampaignManagement/v13",
  customer: "https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13",
  reporting: "https://reporting.api.bingads.microsoft.com/Reporting/v13",
} as const;

export interface MicrosoftAdsCfg {
  clientId: string;
  clientSecret: string;
  developerToken: string;
  redirectUri: string;
}

type Json = Record<string, unknown>;

export function microsoftDialogUrl(cfg: MicrosoftAdsCfg, state: string, challenge: string): string {
  const u = new URL(`${LOGIN}/authorize`);
  u.search = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code", response_mode: "query", scope: [...MS_SCOPES, "offline_access"].join(" "), prompt: "select_account", state, code_challenge: challenge, code_challenge_method: "S256",
  }).toString();
  return u.toString();
}

export interface MicrosoftSignIn {
  access: string;
  refresh: string;
}

async function signIn(f: FetchLike, cfg: MicrosoftAdsCfg, form: Record<string, string>): Promise<MicrosoftSignIn> {
  const j = await requestJson(
    f, `${LOGIN}/token`,
    { form: { client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, scope: [...MS_SCOPES, "offline_access"].join(" "), ...form }, timeoutMs: 20_000 },
    (status, body) => {
      if (/AADSTS650052/.test(body)) return new StudioError("permission", "microsoft ads: this work account has no access to Microsoft Advertising. Sign in with the account that opens ads.microsoft.com");
      if (/invalid_client|unauthorized_client/.test(body)) return new StudioError("not_configured", "microsoft ads: Microsoft does not accept the platform's app keys; check them in Platform setup");
      if (status === 429 || status >= 500) return new StudioError("unavailable", "microsoft ads: the sign-in service does not answer right now");
      return new StudioError("auth", "microsoft ads: the sign-in expired; connect Microsoft Ads again");
    },
  );
  const access = String(j.access_token ?? "");
  const refresh = String(j.refresh_token ?? form.refresh_token ?? "");
  if (!access || !refresh) throw new StudioError("auth", "microsoft ads: Microsoft did not keep the sign-in; connect Microsoft Ads again");
  return { access, refresh };
}

export const exchangeMicrosoftCode = (f: FetchLike, cfg: MicrosoftAdsCfg, code: string, verifier: string) => signIn(f, cfg, { grant_type: "authorization_code", code, code_verifier: verifier });
export const refreshMicrosoft = (f: FetchLike, cfg: MicrosoftAdsCfg, refresh: string) => signIn(f, cfg, { grant_type: "refresh_token", refresh_token: refresh });

/** "account~customer" → both numbers. */
export function msIds(externalId: string): { account: string; customer: string } {
  const m = /^(\d{1,20})~(\d{1,20})$/.exec(externalId);
  if (!m) throw new StudioError("invalid", "microsoft ads: unexpected account id");
  return { account: m[1]!, customer: m[2]! };
}

export interface MsProblem {
  Code?: number | string;
  ErrorCode?: string;
  Message?: string;
  Index?: number;
  DisapprovedText?: string | null;
  BatchErrors?: MsProblem[] | null;
}

/** Problems of an answer in one flat list, whatever they are wrapped in. */
export function msProblems(j: Json): MsProblem[] {
  const out: MsProblem[] = [];
  for (const k of ["Errors", "OperationErrors", "BatchErrors", "PartialErrors", "NestedPartialErrors"]) {
    for (const e of (Array.isArray(j[k]) ? j[k] : []) as (MsProblem | null)[]) {
      if (!e) continue;
      const inner = (e.BatchErrors ?? []).filter(Boolean);
      out.push(...(inner.length ? inner : [e]));
    }
  }
  return out;
}

export const msProblemText = (e: MsProblem) => `${e.Message || e.ErrorCode || `error ${e.Code}`}${e.DisapprovedText ? ` (“${e.DisapprovedText}”)` : ""}`;

export function microsoftError(status: number, body: string): StudioError {
  let list: MsProblem[] = [];
  try {
    list = msProblems(JSON.parse(body) as Json);
  } catch {
    /* not JSON */
  }
  const has = (...codes: number[]) => list.some((e) => codes.includes(Number(e.Code)));
  const msg = `microsoft ads: ${[...new Set(list.map(msProblemText))].slice(0, 3).join("; ") || `error ${status}`}`;
  if (has(105, 109) || (status === 401 && list.length === 0)) return new StudioError("auth", "microsoft ads: Microsoft did not accept the sign-in or the developer token; connect Microsoft Ads again");
  if (has(106) || status === 403) return new StudioError("permission", msg);
  if (has(117) || status === 429) return new StudioError("rate", "microsoft ads: too many requests; will try again");
  if (list.length === 0 && status >= 500) return new StudioError("unavailable", msg);
  // 0 is Microsoft's own "internal error".
  return new StudioError(has(0) ? "unavailable" : "invalid", msg);
}

/** One call. account: null for questions about the person, not about one ad account. */
export async function msCall(f: FetchLike, cfg: MicrosoftAdsCfg, account: { external_id: string | null; token: string }, api: keyof typeof API, path: string, json: Json, method: "POST" | "PUT" | "DELETE" = "POST"): Promise<Json> {
  const ids = account.external_id ? msIds(account.external_id) : null;
  return requestJson(
    f, `${API[api]}/${path}`,
    { method, json, headers: { authorization: `Bearer ${account.token}`, developertoken: cfg.developerToken, ...(ids ? { customerid: ids.customer, customeraccountid: ids.account } : {}) } },
    microsoftError,
  );
}

const PAGE = 100;

/** Every ad account this person can open. */
export async function discoverMicrosoftAccounts(f: FetchLike, cfg: MicrosoftAdsCfg, s: MicrosoftSignIn): Promise<DiscoveredStudioAccount[]> {
  const me = { external_id: null, token: s.access };
  const user = (await msCall(f, cfg, me, "customer", "User/Query", { UserId: null })).User as { Id?: string | number } | undefined;
  if (!user?.Id) return [];
  const out: DiscoveredStudioAccount[] = [];
  for (let page = 0; page < 10; page++) {
    const j = await msCall(f, cfg, me, "customer", "Accounts/Search", { Predicates: [{ Field: "UserId", Operator: "Equals", Value: String(user.Id) }], PageInfo: { Index: page, Size: PAGE } });
    const list = ((j.Accounts as Json[] | null | undefined) ?? []).filter(Boolean);
    for (const a of list) {
      const id = `${a.Id}~${a.ParentCustomerId}`;
      if (!/^\d{1,20}~\d{1,20}$/.test(id) || a.AccountLifeCycleStatus === "Inactive") continue;
      out.push({
        platform: "microsoft_ads", external_id: id, name: String(a.Name || a.Number || a.Id).slice(0, 150),
        details: { ...(a.CurrencyCode ? { currency: String(a.CurrencyCode) } : {}), ...(a.Number ? { number: String(a.Number) } : {}) }, token: s.refresh,
      });
    }
    if (list.length < PAGE) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reports: asked for, prepared by Microsoft for a while, then downloaded as a zipped table
// ---------------------------------------------------------------------------

export interface ReportAsk {
  from: string;
  to: string;
  daily: boolean;
  columns: string[];
  /** Only this campaign; otherwise the whole account. */
  campaign?: string;
}

const dayParts = (d: string) => ({ Year: Number(d.slice(0, 4)), Month: Number(d.slice(5, 7)), Day: Number(d.slice(8, 10)) });

export async function askReport(f: FetchLike, cfg: MicrosoftAdsCfg, account: { external_id: string; token: string }, x: ReportAsk): Promise<string> {
  const { account: id } = msIds(account.external_id);
  const j = await msCall(f, cfg, account, "reporting", "GenerateReport/Submit", {
    ReportRequest: {
      Type: "CampaignPerformanceReportRequest", ReportName: "Campaigns", Format: "Csv", FormatVersion: "2.0", ExcludeColumnHeaders: false, ExcludeReportHeader: true, ExcludeReportFooter: true, ReturnOnlyCompleteData: false,
      Aggregation: x.daily ? "Daily" : "Summary", Columns: x.columns,
      Scope: x.campaign ? { Campaigns: [{ AccountId: id, CampaignId: x.campaign }] } : { AccountIds: [id] },
      Time: { CustomDateRangeStart: dayParts(x.from), CustomDateRangeEnd: dayParts(x.to) },
    },
  });
  if (!j.ReportRequestId) throw new StudioError("unavailable", "microsoft ads did not start the report");
  return String(j.ReportRequestId);
}

/** Rows of a ready report; null while Microsoft is still preparing it. */
export async function readReport(f: FetchLike, cfg: MicrosoftAdsCfg, account: { external_id: string; token: string }, id: string): Promise<Record<string, string>[] | null> {
  const s = (await msCall(f, cfg, account, "reporting", "GenerateReport/Poll", { ReportRequestId: id })).ReportRequestStatus as { Status?: string; ReportDownloadUrl?: string | null } | undefined;
  if (s?.Status === "Pending") return null;
  if (s?.Status !== "Success") throw new StudioError("unavailable", "microsoft ads could not prepare the report");
  // Success without a file: nothing happened in these days.
  if (!s.ReportDownloadUrl) return [];
  let text: string;
  try {
    const res = await f(s.ReportDownloadUrl, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    text = unzipFirst(Buffer.from(await res.arrayBuffer()));
  } catch (err) {
    throw new StudioError("unavailable", `microsoft ads: the report did not download (${(err as Error).message})`);
  }
  return Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true }).data;
}

export async function waitReport(f: FetchLike, cfg: MicrosoftAdsCfg, account: { external_id: string; token: string }, id: string, ms: number, pause = 1500): Promise<Record<string, string>[] | null> {
  const until = Date.now() + ms;
  for (;;) {
    const rows = await readReport(f, cfg, account, id);
    if (rows || Date.now() + pause > until) return rows;
    await new Promise((r) => setTimeout(r, pause));
  }
}

/** "1,234.5" or "" → a number. */
export const reportNumber = (v: string | undefined): number => Number((v ?? "").replace(/[,%]/g, "")) || 0;
