import { ConnectorError, connectorErrorFromHttp } from "./types";
import { type FetchLike, GA4_SCOPE } from "./google";
import { GA4_EDIT_SCOPE, GA4_MANAGE_USERS_SCOPE } from "./ga4Admin";
import { GSC_SCOPE } from "./searchConsole";

// Google API calls that CREATE a company's Google services from its connector:
// - Google Analytics (Admin API): account (via a terms-of-service ticket), property, web stream, access.
// - Search Console: verify the site (Site Verification API), add it to Search Console, add an owner.
// Every call uses the access token of the Google account the person chose on Google's screen.

const ADMIN = "https://analyticsadmin.googleapis.com";
const VERIFY = "https://www.googleapis.com/siteVerification/v1";
const WEBMASTERS = "https://www.googleapis.com/webmasters/v3";

export const GSC_MANAGE_SCOPE = "https://www.googleapis.com/auth/webmasters";
export const SITE_VERIFICATION_SCOPE = "https://www.googleapis.com/auth/siteverification";

/** What creating needs: read (for the daily data) + make the property / verify and add the site. */
export function createScopes(provider: "ga4" | "google_search_console", share: boolean): string[] {
  if (provider === "ga4") return [GA4_SCOPE, GA4_EDIT_SCOPE, ...(share ? [GA4_MANAGE_USERS_SCOPE] : [])];
  return [GSC_SCOPE, GSC_MANAGE_SCOPE, SITE_VERIFICATION_SCOPE];
}

/** Plain sentences (translated in the interface). */
export const CREATE_ERRORS = {
  adminApiOff: "The Google Analytics Admin API is not switched on in the platform's Google Cloud project. The platform owner switches it on in Google Cloud (APIs & Services → Library).",
  verifyApiOff: "The Google Site Verification API is not switched on in the platform's Google Cloud project. The platform owner switches it on in Google Cloud (APIs & Services → Library → Site Verification API).",
  gscApiOff: "The Google Search Console API is not switched on in the platform's Google Cloud project.",
  badSite: "Please enter the website address, for example https://example.com",
  shareFailed: "The service was created, but Google did not accept the extra email for access. Check that it is a Google account, then add it in Google yourself.",
} as const;

async function call(f: FetchLike, method: "GET" | "POST" | "PUT", url: string, token: string, body: unknown, offMessage: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ConnectorError("timeout", `google create: ${(err as Error).name}`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (/SERVICE_DISABLED|has not been used in project|is disabled/.test(text)) throw new ConnectorError("not_configured", offMessage);
    throw connectorErrorFromHttp(res.status, text, "google create");
  }
  return text ? JSON.parse(text) : {};
}

/**
 * "example.com", "https://www.example.com/page" → "https://www.example.com/" (Search Console
 * URL-prefix form and the GA4 stream address). Null when it is not a public web address.
 */
export function normalizeSite(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || host.length > 200 || u.username || u.password || u.port) return null;
  return `${u.protocol.toLowerCase()}//${host}/`;
}

// ---------------------------------------------------------------------------
// Google Analytics
// ---------------------------------------------------------------------------

export interface GaAccount {
  id: string;
  name: string;
}

export async function listGaAccounts(f: FetchLike, token: string): Promise<GaAccount[]> {
  const out: GaAccount[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const url = new URL(`${ADMIN}/v1beta/accountSummaries`);
    url.searchParams.set("pageSize", "200");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const json = (await call(f, "GET", url.toString(), token, undefined, CREATE_ERRORS.adminApiOff)) as {
      accountSummaries?: { account?: string; displayName?: string }[];
      nextPageToken?: string;
    };
    for (const a of json.accountSummaries ?? []) {
      const id = /^accounts\/(\d{1,20})$/.exec(a.account ?? "")?.[1];
      if (id) out.push({ id, name: a.displayName ?? "" });
    }
    pageToken = json.nextPageToken ?? "";
    if (!pageToken) break;
  }
  return out;
}

/** Finds the account named like the company (case and spaces ignored). */
export function findAccountByName(accounts: GaAccount[], name: string): GaAccount | null {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  return accounts.find((a) => norm(a.name) === norm(name)) ?? null;
}

/**
 * Asks Google for a terms-of-service ticket for a new Analytics account. The account appears
 * once the person accepts Google's terms on the returned page (Google allows nothing else).
 */
export async function provisionAccountTicket(f: FetchLike, token: string, args: { name: string; regionCode: string; redirectUri: string }): Promise<{ ticketId: string; tosUrl: string }> {
  const json = (await call(f, "POST", `${ADMIN}/v1beta/accounts:provisionAccountTicket`, token, {
    account: { displayName: args.name.slice(0, 100), regionCode: /^[A-Z]{2}$/.test(args.regionCode) ? args.regionCode : "US" },
    redirectUri: args.redirectUri,
  }, CREATE_ERRORS.adminApiOff)) as { accountTicketId?: string };
  if (!json.accountTicketId) throw new ConnectorError("unavailable", "google create: no account ticket returned");
  return { ticketId: json.accountTicketId, tosUrl: gaTermsUrl(json.accountTicketId) };
}

export function gaTermsUrl(ticketId: string): string {
  return `https://analytics.google.com/analytics/web/?provisioningSignup=false#/termsofservice/${encodeURIComponent(ticketId)}`;
}

/** Creates a GA4 property with a web stream for the site. Returns the property id and the measurement id (G-…). */
export async function createGaProperty(
  f: FetchLike,
  token: string,
  args: { accountId: string; name: string; site: string; timeZone: string; currencyCode?: string },
): Promise<{ propertyId: string; measurementId: string | null }> {
  if (!/^\d{1,20}$/.test(args.accountId)) throw new ConnectorError("invalid_request", "google create: bad account id");
  const prop = (await call(f, "POST", `${ADMIN}/v1beta/properties`, token, {
    parent: `accounts/${args.accountId}`,
    displayName: args.name.slice(0, 100),
    timeZone: args.timeZone || "America/Los_Angeles",
    currencyCode: args.currencyCode ?? "USD",
  }, CREATE_ERRORS.adminApiOff)) as { name?: string };
  const propertyId = /^properties\/(\d{1,20})$/.exec(prop.name ?? "")?.[1];
  if (!propertyId) throw new ConnectorError("unavailable", "google create: property was not created");
  const stream = (await call(f, "POST", `${ADMIN}/v1beta/properties/${propertyId}/dataStreams`, token, {
    type: "WEB_DATA_STREAM",
    displayName: new URL(args.site).hostname,
    webStreamData: { defaultUri: args.site.replace(/\/$/, "") },
  }, CREATE_ERRORS.adminApiOff)) as { webStreamData?: { measurementId?: string } };
  const mid = stream.webStreamData?.measurementId ?? null;
  return { propertyId, measurementId: mid && /^G-[A-Z0-9]{4,20}$/.test(mid) ? mid : null };
}

/** Gives `email` the Administrator role on the whole Analytics account (needs analytics.manage.users). */
export async function shareGaAccount(f: FetchLike, token: string, accountId: string, email: string): Promise<void> {
  if (!/^\d{1,20}$/.test(accountId)) throw new ConnectorError("invalid_request", "google create: bad account id");
  await call(f, "POST", `${ADMIN}/v1alpha/accounts/${accountId}/accessBindings`, token, { user: email, roles: ["predefinedRoles/admin"] }, CREATE_ERRORS.adminApiOff);
}

/** The tag to paste into the site's <head>. */
export function gaSnippet(measurementId: string): string {
  return [
    `<script async src="https://www.googletagmanager.com/gtag/js?id=${measurementId}"></script>`,
    "<script>",
    "  window.dataLayer = window.dataLayer || [];",
    "  function gtag(){dataLayer.push(arguments);}",
    "  gtag('js', new Date());",
    `  gtag('config', '${measurementId}');`,
    "</script>",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Search Console
// ---------------------------------------------------------------------------

export type VerifyMethod = "ANALYTICS" | "TAG_MANAGER" | "META";

/**
 * Tries to verify the site with one method. True = verified (the signed-in Google account is now
 * a verified owner). False = Google did not find the proof yet. Other problems throw.
 */
export async function tryVerify(f: FetchLike, token: string, site: string, method: VerifyMethod): Promise<{ ok: true; id: string } | { ok: false }> {
  try {
    const json = (await call(f, "POST", `${VERIFY}/webResource?verificationMethod=${method}`, token, { site: { identifier: site, type: "SITE" } }, CREATE_ERRORS.verifyApiOff)) as { id?: string };
    return { ok: true, id: json.id ?? encodeURIComponent(site) };
  } catch (err) {
    // 400 = "the verification token could not be found on your site" (or no tag / no access for this method).
    if (err instanceof ConnectorError && (err.code === "invalid_request")) return { ok: false };
    if (err instanceof ConnectorError && err.code === "permission_denied" && !/insufficient|scope/i.test(err.message)) return { ok: false };
    throw err;
  }
}

/** The <meta name="google-site-verification" …> tag for the site. */
export async function getMetaTag(f: FetchLike, token: string, site: string): Promise<string> {
  const json = (await call(f, "POST", `${VERIFY}/token`, token, { site: { identifier: site, type: "SITE" }, verificationMethod: "META" }, CREATE_ERRORS.verifyApiOff)) as { token?: string };
  const tag = json.token ?? "";
  if (!/^<meta name="google-site-verification" content="[A-Za-z0-9_-]{10,100}"\s*\/?>$/.test(tag.trim())) throw new ConnectorError("unavailable", "google create: unexpected verification tag");
  return tag.trim();
}

/** Adds `email` as a verified owner of the site (Search Console has no API for users; owners do). */
export async function addSiteOwner(f: FetchLike, token: string, resourceId: string, email: string): Promise<void> {
  const id = encodeURIComponent(decodeURIComponent(resourceId));
  const cur = (await call(f, "GET", `${VERIFY}/webResource/${id}`, token, undefined, CREATE_ERRORS.verifyApiOff)) as { owners?: string[]; site?: unknown };
  const owners = cur.owners ?? [];
  if (owners.some((o) => o.toLowerCase() === email.toLowerCase())) return;
  await call(f, "PUT", `${VERIFY}/webResource/${id}`, token, { ...cur, owners: [...owners, email] }, CREATE_ERRORS.verifyApiOff);
}

/** Adds the verified site to the person's Search Console (sites.add). */
export async function addSearchConsoleSite(f: FetchLike, token: string, site: string): Promise<void> {
  await call(f, "PUT", `${WEBMASTERS}/sites/${encodeURIComponent(site)}`, token, undefined, CREATE_ERRORS.gscApiOff);
}
