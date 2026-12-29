import type { FetchLike } from "./studio/http";

// Live checks for the Platform setup page: ask each platform whether the pasted app keys are real,
// without any user sign-in. Answers are plain sentences for the owner; secrets never appear in them.

export interface CheckResult {
  ok: boolean;
  message: string;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const net = (e: unknown): CheckResult => ({ ok: false, message: `Could not reach the platform (${e instanceof Error ? e.message.slice(0, 80) : "network error"}). Try again in a minute.` });

/** Meta: an app access token is issued only for a correct App ID + App Secret pair. */
export async function checkMetaKeys(appId: string, appSecret: string, apiVersion: string, f: FetchLike = fetch): Promise<CheckResult> {
  if (!/^\d{5,20}$/.test(appId)) return { ok: false, message: "The App ID is a number of 15–16 digits (App settings → Basic)." };
  try {
    const u = new URL(`https://graph.facebook.com/${apiVersion}/oauth/access_token`);
    u.search = new URLSearchParams({ client_id: appId, client_secret: appSecret, grant_type: "client_credentials" }).toString();
    const res = await f(u.toString(), { signal: AbortSignal.timeout(15_000) });
    const j = await readJson(res);
    const token = typeof j.access_token === "string" ? j.access_token : null;
    if (!token) {
      const err = (j.error ?? {}) as { message?: string };
      return { ok: false, message: `Meta did not accept these keys: ${err.message ?? `error ${res.status}`}. Copy App ID and App Secret again from App settings → Basic.` };
    }
    const info = await f(`https://graph.facebook.com/${apiVersion}/${appId}?fields=name&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15_000) });
    const name = (await readJson(info)).name;
    return { ok: true, message: `Meta accepted the keys${typeof name === "string" ? ` of the app “${name}”` : ""}.` };
  } catch (e) {
    return net(e);
  }
}

/** TikTok (Login Kit): a client token is issued only for a correct Client key + Client secret. */
export async function checkTikTokKeys(clientKey: string, clientSecret: string, f: FetchLike = fetch): Promise<CheckResult> {
  try {
    const res = await f("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, grant_type: "client_credentials" }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const j = await readJson(res);
    if (typeof j.access_token === "string") return { ok: true, message: "TikTok accepted the Client key and Client secret." };
    const why = typeof j.error_description === "string" ? j.error_description : typeof j.error === "string" ? j.error : `error ${res.status}`;
    return { ok: false, message: `TikTok did not accept these keys: ${why}. Copy them again from your app's page (App details → Credentials).` };
  } catch (e) {
    return net(e);
  }
}

/** X: a made-up code is refused either way, but a known app gets "bad code" and an unknown one "invalid client". */
export async function checkXKeys(clientId: string, clientSecret: string, redirectUri: string, f: FetchLike = fetch): Promise<CheckResult> {
  try {
    const res = await f("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString("base64")}` },
      body: new URLSearchParams({ grant_type: "authorization_code", code: "platform-setup-check", redirect_uri: redirectUri, code_verifier: "platform-setup-check" }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const j = await readJson(res);
    if (res.status >= 500 || res.status === 429) return { ok: false, message: "X does not answer right now. Try again in a minute." };
    if (res.status === 401 || res.status === 403 || j.error === "invalid_client" || j.error === "unauthorized_client") {
      return { ok: false, message: "X did not accept these keys. Copy the OAuth 2.0 Client ID and Client Secret again: they are not the API Key and the Access Token." };
    }
    return { ok: true, message: "X knows this app. The first sign-in checks the rest." };
  } catch (e) {
    return net(e);
  }
}

/**
 * Microsoft Ads: a made-up code is refused either way, but a wrong app gets "invalid client". The
 * developer token is checked by Microsoft only together with a person's sign-in.
 */
export async function checkMicrosoftAdsKeys(clientId: string, clientSecret: string, developerToken: string, redirectUri: string, f: FetchLike = fetch): Promise<CheckResult> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientId)) return { ok: false, message: "The Application (client) ID looks like 00001111-aaaa-2222-bbbb-3333cccc4444. Copy it from the Overview page of your app." };
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientSecret)) return { ok: false, message: "This is the Secret ID. Copy the other column of the same table: Value." };
  if (developerToken.length < 8) return { ok: false, message: "The developer token looks too short. Copy it again from the developer settings of Microsoft Advertising." };
  try {
    const res = await f("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "authorization_code", code: "platform-setup-check", redirect_uri: redirectUri, scope: "https://ads.microsoft.com/msads.manage offline_access" }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const j = await readJson(res);
    if (res.status >= 500 || res.status === 429) return { ok: false, message: "Microsoft does not answer right now. Try again in a minute." };
    if (j.error === "invalid_client" || j.error === "unauthorized_client" || /AADSTS(700016|7000215|7000222|50194)/.test(String(j.error_description ?? ""))) {
      return { ok: false, message: "Microsoft did not accept these keys. Copy the Application (client) ID and the Value of the client secret again, and check that the app is open to any account." };
    }
    return { ok: true, message: "Saved. Microsoft checks the developer token when the first person presses Connect Microsoft Ads." };
  } catch (e) {
    return net(e);
  }
}

/** TikTok ads: the Business API has no sign-in-free check, so only the shape is checked here. */
export function checkTikTokAdsKeys(appId: string, secret: string): CheckResult {
  if (!/^\d{6,25}$/.test(appId)) return { ok: false, message: "The App ID of a TikTok for Business app is a long number (My Apps → your app)." };
  if (secret.length < 16) return { ok: false, message: "The Secret looks too short. Copy it again from My Apps → your app." };
  return { ok: true, message: "Saved. TikTok checks these keys the first time someone presses Connect TikTok ads." };
}

/**
 * Google: ask the token endpoint to swap a made-up code. A known client answers "invalid_grant";
 * a wrong ID or secret answers "invalid_client".
 */
export async function checkGoogleClient(clientId: string, clientSecret: string, redirectUri: string, f: FetchLike = fetch): Promise<CheckResult> {
  try {
    const res = await f("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code: "platform-setup-check", client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const j = await readJson(res);
    if (j.error === "invalid_grant") return { ok: true, message: "Google knows this sign-in client." };
    if (j.error === "redirect_uri_mismatch") return { ok: false, message: "The return address is missing in Google Cloud: add it under Clients → Authorized redirect URIs." };
    return { ok: false, message: `Google did not accept the sign-in client: ${String(j.error_description ?? j.error ?? `error ${res.status}`)}.` };
  } catch (e) {
    return net(e);
  }
}

/** DataForSEO: the account data call works only with a correct API login + password; it also tells the balance. */
export async function checkDataForSeoKeys(login: string, password: string, f: FetchLike = fetch): Promise<CheckResult> {
  const { dfsBalance, DfsError } = await import("./rank/dataforseo");
  try {
    const balance = await dfsBalance({ login, password }, f);
    return { ok: true, message: `DataForSEO accepted the login. Balance: $${balance.toFixed(2)}.` };
  } catch (e) {
    if (e instanceof DfsError) return { ok: false, message: e.auth ? "DataForSEO did not accept this API login and password. Copy them from API Access (not the site password)." : e.message };
    return net(e);
  }
}
