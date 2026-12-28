import { ConnectorError, connectorErrorFromHttp } from "./types";

// Shared Google OAuth + HTTP helpers (server only). Uses the official REST
// endpoints. Tokens are never logged; errors are summarized.

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export const GA4_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
export const GOOGLE_ADS_SCOPE = "https://www.googleapis.com/auth/adwords";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface GoogleClientConfig {
  clientId: string;
  clientSecret: string;
  fetch?: FetchLike;
}

export async function refreshAccessToken(cfg: GoogleClientConfig, refreshToken: string): Promise<string> {
  const f = cfg.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `google oauth: ${(err as Error).name}`);
  }
  const body = await res.text();
  if (!res.ok) {
    // invalid_grant = refresh token expired/revoked (e.g. 7-day expiry for apps in "Testing").
    if (/invalid_grant/.test(body)) throw new ConnectorError("auth_expired", "google oauth: refresh token expired or revoked");
    throw connectorErrorFromHttp(res.status, body, "google oauth");
  }
  const json = JSON.parse(body) as { access_token?: string };
  if (!json.access_token) throw new ConnectorError("auth_expired", "google oauth: no access token returned");
  return json.access_token;
}

export async function exchangeCode(
  cfg: GoogleClientConfig & { redirectUri: string },
  code: string,
  codeVerifier: string,
): Promise<{ refreshToken: string | null; accessToken: string | null; scopes: string[]; signInExpiresAt: string | null }> {
  const f = cfg.fetch ?? fetch;
  const res = await f(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code,
      code_verifier: codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: cfg.redirectUri,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.text();
  if (!res.ok) throw connectorErrorFromHttp(res.status, body, "google oauth");
  const json = JSON.parse(body) as { refresh_token?: string; access_token?: string; scope?: string; refresh_token_expires_in?: number };
  // Google sends refresh_token_expires_in only for a temporary sign-in: 7 days while the OAuth app
  // is in "Testing", or the time the person chose. A lasting sign-in has no such field.
  const ttl = Number(json.refresh_token_expires_in);
  return {
    refreshToken: json.refresh_token ?? null,
    accessToken: json.access_token ?? null,
    scopes: (json.scope ?? "").split(" ").filter(Boolean),
    signInExpiresAt: ttl > 0 ? new Date(Date.now() + ttl * 1000).toISOString() : null,
  };
}

/** POST JSON with bounded retries for 429/5xx (exponential backoff). */
export async function postJson(
  f: FetchLike,
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  provider: string,
  opts: { attempts?: number; baseDelayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ json: unknown; calls: number }> {
  const attempts = opts.attempts ?? 3;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let calls = 0;
  let last: ConnectorError | null = null;
  for (let i = 0; i < attempts; i++) {
    calls++;
    let res: Response;
    try {
      res = await f(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      if (err instanceof ConnectorError) throw err; // already explained (e.g. a Google Ads error in plain words)
      last = new ConnectorError("timeout", `${provider}: request failed (${(err as Error).name})`);
      await sleep((opts.baseDelayMs ?? 500) * 2 ** i);
      continue;
    }
    const body = await res.text();
    if (res.ok) return { json: body ? JSON.parse(body) : {}, calls };
    last = connectorErrorFromHttp(res.status, body, provider);
    if (!last.retryable || last.code === "quota_exceeded") throw last; // daily quota: retry later, not now
    await sleep((opts.baseDelayMs ?? 500) * 2 ** i);
  }
  throw last ?? new ConnectorError("unavailable", `${provider}: failed`);
}

// ---------------------------------------------------------------------------
// Account discovery after consent: which GA4 properties / Google Ads accounts
// the signed-in Google user can read, so the user picks instead of typing IDs.
// ---------------------------------------------------------------------------

export interface DiscoveredAccount {
  /** GA4 property number or 10-digit Google Ads customer id. */
  id: string;
  name: string;
  /** Parent account name (GA4 account) when known. */
  group: string | null;
  /** The ad account's currency (Google Ads). */
  currency?: string;
  /** Set when Google gave only a temporary sign-in: the moment it stops working. */
  signInExpiresAt?: string | null;
}

async function getJson(f: FetchLike, url: string, headers: Record<string, string>, provider: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, { headers, signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    if (err instanceof ConnectorError) throw err;
    throw new ConnectorError("timeout", `${provider}: ${(err as Error).name}`);
  }
  const body = await res.text();
  if (!res.ok) {
    if (/SERVICE_DISABLED|has not been used in project|is disabled/.test(body)) {
      // The project number is not secret and tells the administrator where to enable the API.
      const project = /projects?[ /=]+(\d{6,})/.exec(body)?.[1];
      throw new ConnectorError("not_configured", `${provider}: the API is not enabled in the app's Google Cloud project${project ? ` (project number ${project})` : ""}`);
    }
    throw connectorErrorFromHttp(res.status, body, provider);
  }
  return body ? JSON.parse(body) : {};
}

/** GA4 properties visible to the user (Google Analytics Admin API, accountSummaries). */
export async function listGa4Properties(accessToken: string, fetchImpl?: FetchLike): Promise<DiscoveredAccount[]> {
  const f = fetchImpl ?? fetch;
  const out: DiscoveredAccount[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const url = new URL("https://analyticsadmin.googleapis.com/v1beta/accountSummaries");
    url.searchParams.set("pageSize", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const json = (await getJson(f, url.toString(), { authorization: `Bearer ${accessToken}` }, "ga4 admin")) as {
      accountSummaries?: { displayName?: string; propertySummaries?: { property?: string; displayName?: string }[] }[];
      nextPageToken?: string;
    };
    for (const a of json.accountSummaries ?? []) {
      for (const p of a.propertySummaries ?? []) {
        const id = /^properties\/(\d{1,20})$/.exec(p.property ?? "")?.[1];
        if (id) out.push({ id, name: (p.displayName ?? `Property ${id}`).slice(0, 150), group: a.displayName?.slice(0, 150) ?? null });
      }
    }
    pageToken = json.nextPageToken ?? "";
    if (!pageToken) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Google Ads helpers
// ---------------------------------------------------------------------------

/**
 * A connected Google Ads account id: "1234567890" for an account the user reaches directly, or
 * "1234567890~9876543210" for an account reached through a manager (MCC) account; the part after
 * "~" is sent as login-customer-id (Google requires it for accounts reached through a manager).
 */
export function adsAccountId(customerId: string, managerId?: string | null): string {
  return managerId && managerId !== customerId ? `${customerId}~${managerId}` : customerId;
}

export function parseAdsAccountId(id: string): { customerId: string; loginCustomerId: string | null } | null {
  const m = /^(\d{10})(?:~(\d{10}))?$/.exec(id.replace(/-/g, "").trim());
  if (!m) return null;
  return { customerId: m[1]!, loginCustomerId: m[2] ?? null };
}

/** Google Ads API errors in plain words (the exact sentences are translated in the interface). */
export const ADS_ERRORS = {
  apiOff: "Google Ads API is not switched on in the platform's Google Cloud project yet. The platform owner switches it on in Platform setup → Google Ads.",
  testOnly: "The platform's Google Ads API access still works only with test accounts. The platform owner applies for Explorer access in Platform setup → Google Ads.",
  noAccess: "This Google user has no access to this Google Ads account (or the manager link was removed). Connect again with the Google account that manages the ads.",
  notEnabled: "This Google Ads account is not active: its setup (billing) is not finished, or it was cancelled or suspended. Open Google Ads to finish it.",
  notAdsUser: "This Google account has no Google Ads accounts. Sign in with the Google account that has access to your Google Ads.",
} as const;

/** Map a Google Ads API error body to a plain ConnectorError, or null for the generic handling. */
export function adsErrorFromBody(status: number, body: string): ConnectorError | null {
  if (/SERVICE_DISABLED|has not been used in project|API has not been used|is disabled/.test(body)) return new ConnectorError("not_configured", ADS_ERRORS.apiOff);
  if (/DEVELOPER_TOKEN_NOT_APPROVED|approved for use with test accounts|only test accounts/i.test(body)) return new ConnectorError("permission_denied", ADS_ERRORS.testOnly);
  if (/NOT_ADS_USER/.test(body)) return new ConnectorError("permission_denied", ADS_ERRORS.notAdsUser);
  if (/CUSTOMER_NOT_ENABLED/.test(body)) return new ConnectorError("permission_denied", ADS_ERRORS.notEnabled);
  if (/USER_PERMISSION_DENIED|CUSTOMER_NOT_FOUND/.test(body)) return new ConnectorError("permission_denied", ADS_ERRORS.noAccess);
  void status;
  return null;
}

/** fetch wrapper for Google Ads calls: known Ads errors become plain ConnectorErrors, the rest pass through. */
export function adsFetch(f: FetchLike): FetchLike {
  return async (input, init) => {
    const res = await f(input, init);
    if (res.ok) return res;
    const body = await res.text();
    const known = adsErrorFromBody(res.status, body);
    if (known) throw known;
    return new Response(body, { status: res.status, headers: res.headers });
  };
}

const ADS_CLIENTS_GAQL =
  "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.status, customer_client.level, customer_client.currency_code " +
  "FROM customer_client WHERE customer_client.manager = false AND customer_client.status = 'ENABLED' AND customer_client.level <= 5";

/**
 * Google Ads accounts the user can read: accounts they reach directly (customers:listAccessibleCustomers)
 * plus the active client accounts under any manager (MCC) account they reach, so an agency signs in once
 * and picks its clients. A manager account itself is not listed (it has no campaigns of its own).
 */
export async function listAdsCustomers(
  accessToken: string,
  cfg: { apiVersion: string; developerToken?: string; loginCustomerId?: string; fetch?: FetchLike },
): Promise<DiscoveredAccount[]> {
  if (!/^v\d{1,3}$/.test(cfg.apiVersion)) throw new ConnectorError("not_configured", "google_ads: invalid API version");
  const f = adsFetch(cfg.fetch ?? fetch);
  const headers: Record<string, string> = { authorization: `Bearer ${accessToken}` };
  if (cfg.developerToken) headers["developer-token"] = cfg.developerToken;
  let json: { resourceNames?: string[] };
  try {
    json = (await getJson(f, `https://googleads.googleapis.com/${cfg.apiVersion}/customers:listAccessibleCustomers`, headers, "google_ads")) as typeof json;
  } catch (err) {
    if (err instanceof ConnectorError && err.message === ADS_ERRORS.notAdsUser) return [];
    throw err;
  }
  const ids = (json.resourceNames ?? []).map((r) => /^customers\/(\d{10})$/.exec(r)?.[1]).filter((x): x is string => Boolean(x));
  const search = async (customer: string, login: string, query: string) =>
    (
      (await postJson(f, `https://googleads.googleapis.com/${cfg.apiVersion}/customers/${customer}/googleAds:search`, { ...headers, "login-customer-id": login }, { query }, "google_ads", { attempts: 2 })) as {
        json: { results?: Record<string, unknown>[] };
      }
    ).json.results ?? [];

  const direct: DiscoveredAccount[] = [];
  const managers: { id: string; name: string }[] = [];
  for (const id of ids.slice(0, 50)) {
    let name = `Google Ads ${fmtAdsId(id)}`;
    let manager = false;
    let currency: string | null = null;
    try {
      const c = (await search(id, id, "SELECT customer.descriptive_name, customer.manager, customer.currency_code FROM customer LIMIT 1"))[0]?.customer as { descriptiveName?: string; manager?: boolean; currencyCode?: string } | undefined;
      currency = c?.currencyCode ?? null;
      manager = Boolean(c?.manager);
      if (c?.descriptiveName) name = c.descriptiveName.slice(0, 150);
    } catch (err) {
      // The whole API being off or test-only is worth telling; anything else keeps the account selectable by id.
      if (err instanceof ConnectorError && (err.message === ADS_ERRORS.apiOff || err.message === ADS_ERRORS.testOnly)) throw err;
    }
    if (manager) managers.push({ id, name });
    else direct.push({ id, name, group: null, ...(currency ? { currency } : {}) });
  }

  const seen = new Set(direct.map((a) => a.id));
  const viaManager: DiscoveredAccount[] = [];
  for (const m of managers) {
    let rows: Record<string, unknown>[] = [];
    try {
      rows = await search(m.id, m.id, ADS_CLIENTS_GAQL);
    } catch {
      continue; // one unreadable manager does not hide the other accounts
    }
    for (const r of rows) {
      const c = r.customerClient as { id?: string | number; descriptiveName?: string; manager?: boolean; currencyCode?: string } | undefined;
      const cid = c?.id !== undefined ? String(c.id) : "";
      if (!/^\d{10}$/.test(cid) || c?.manager || seen.has(cid)) continue;
      seen.add(cid);
      viaManager.push({ id: adsAccountId(cid, m.id), name: (c?.descriptiveName || `Google Ads ${fmtAdsId(cid)}`).slice(0, 150), group: m.name, ...(c?.currencyCode ? { currency: c.currencyCode } : {}) });
      if (direct.length + viaManager.length >= 500) break;
    }
  }
  return [...direct, ...viaManager];
}

export function fmtAdsId(id: string): string {
  return id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
}
