import type { FetchLike } from "./google";
import { ConnectorError, connectorErrorFromHttp } from "./types";
import { type AppDbTarget, parseSupabaseConnection, readerScript } from "./appDatabase";

// "Connect with Supabase": Supabase's official OAuth for integrations + the Management API.
// Docs: https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration
// The OAuth app is registered once in the platform owner's Supabase organization
// (Organization → OAuth Apps) with the scopes Projects: Read, Database: Read + Write
// (scopes are set on the app, not per request). The grant is used ONCE to set up
// read-only access (role mi_reader on the schema marketing_intel) and is then revoked:
// the platform never keeps admin access to the customer's projects.

export const SUPABASE_API = "https://api.supabase.com";
export const SUPABASE_AUTHORIZE_URL = `${SUPABASE_API}/v1/oauth/authorize`;
const TOKEN_URL = `${SUPABASE_API}/v1/oauth/token`;
const REVOKE_URL = `${SUPABASE_API}/v1/oauth/revoke`;
const REF = /^[a-z0-9]{20}$/;

export interface SupabaseOAuthClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface SupabaseTokens {
  accessToken: string;
  refreshToken: string | null;
}

export interface SupabaseProject {
  ref: string;
  name: string;
  region: string | null;
  status: string | null;
}

async function call(f: FetchLike, url: string, init: RequestInit, what: string): Promise<{ status: number; body: string }> {
  let res: Response;
  try {
    res = await f(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new ConnectorError("timeout", `supabase: ${what}: ${(err as Error).name}`);
  }
  return { status: res.status, body: await res.text() };
}

function json<T>(body: string, what: string): T {
  try {
    return (body ? JSON.parse(body) : {}) as T;
  } catch {
    throw new ConnectorError("invalid_request", `supabase: ${what}: unexpected answer`);
  }
}

function basic(client: SupabaseOAuthClient): string {
  return "Basic " + Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64");
}

/** Authorization code (+ PKCE verifier) → tokens. */
export async function exchangeSupabaseCode(f: FetchLike, client: SupabaseOAuthClient, code: string, codeVerifier: string): Promise<SupabaseTokens> {
  const r = await call(
    f,
    TOKEN_URL,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", authorization: basic(client) },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: client.redirectUri, code_verifier: codeVerifier }).toString(),
    },
    "token",
  );
  if (r.status === 400 || r.status === 401) throw new ConnectorError("auth_expired", "supabase: the sign-in was not accepted; try again");
  if (r.status < 200 || r.status >= 300) throw connectorErrorFromHttp(r.status, r.body, "supabase");
  const t = json<{ access_token?: string; refresh_token?: string }>(r.body, "token");
  if (!t.access_token) throw new ConnectorError("auth_expired", "supabase: no access token returned");
  return { accessToken: t.access_token, refreshToken: t.refresh_token ?? null };
}

/** Ends the platform's authorization in the customer's organization (and its tokens). Best effort. */
export async function revokeSupabaseGrant(f: FetchLike, client: SupabaseOAuthClient, refreshToken: string | null): Promise<boolean> {
  if (!refreshToken) return false;
  try {
    const r = await call(
      f,
      REVOKE_URL,
      {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ client_id: client.clientId, client_secret: client.clientSecret, refresh_token: refreshToken }),
      },
      "revoke",
    );
    return r.status >= 200 && r.status < 300;
  } catch {
    return false;
  }
}

async function api<T>(f: FetchLike, token: string, method: "GET" | "POST", path: string, body: unknown, what: string): Promise<T> {
  const r = await call(
    f,
    `${SUPABASE_API}${path}`,
    {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    what,
  );
  if (r.status === 401) throw new ConnectorError("auth_expired", "supabase: the sign-in expired; connect again");
  if (r.status === 403) throw new ConnectorError("permission_denied", `supabase: ${what}: not allowed (check that you are an owner or admin of the project)`);
  if (r.status < 200 || r.status >= 300) {
    // Postgres errors from the SQL endpoint come back as 400 with a message.
    const m = json<{ message?: string }>(r.body, what).message;
    if (r.status === 400 && m) throw new ConnectorError("invalid_request", `supabase: ${what}: ${m.slice(0, 200)}`);
    throw connectorErrorFromHttp(r.status, r.body, "supabase");
  }
  return json<T>(r.body, what);
}

export async function listSupabaseProjects(f: FetchLike, token: string): Promise<SupabaseProject[]> {
  const rows = await api<{ ref?: string; id?: string; name?: string; region?: string; status?: string }[]>(f, token, "GET", "/v1/projects", undefined, "projects");
  return (Array.isArray(rows) ? rows : [])
    .map((p) => ({ ref: String(p.ref ?? p.id ?? ""), name: String(p.name ?? p.ref ?? ""), region: p.region ?? null, status: p.status ?? null }))
    .filter((p) => REF.test(p.ref))
    .slice(0, 200);
}

/** Runs SQL in the project's database (Management API, scope database:write). Returns the rows. */
export async function runSupabaseSql<T = Record<string, unknown>>(f: FetchLike, token: string, ref: string, query: string): Promise<T[]> {
  if (!REF.test(ref)) throw new ConnectorError("invalid_request", "supabase: unexpected project id");
  const out = await api<unknown>(f, token, "POST", `/v1/projects/${ref}/database/query`, { query }, "sql");
  return (Array.isArray(out) ? out : []) as T[];
}

/** Session pooler address of the project (host, port 5432, database). */
export async function supabasePoolerTarget(f: FetchLike, token: string, ref: string): Promise<AppDbTarget> {
  if (!REF.test(ref)) throw new ConnectorError("invalid_request", "supabase: unexpected project id");
  const rows = await api<{ database_type?: string; pool_mode?: string; connection_string?: string; db_host?: string; db_port?: number; db_name?: string; db_user?: string }[]>(
    f,
    token,
    "GET",
    `/v1/projects/${ref}/config/database/pooler`,
    undefined,
    "pooler",
  );
  const list = (Array.isArray(rows) ? rows : []).filter((p) => (p.database_type ?? "PRIMARY") === "PRIMARY");
  const pick = list.find((p) => p.pool_mode === "session") ?? list[0];
  if (!pick) throw new ConnectorError("invalid_request", "supabase: the project has no connection pooler");
  // Prefer the ready-made string; otherwise build one from the parts (the password part is never used).
  const raw =
    pick.connection_string ??
    `postgresql://${pick.db_user ?? `postgres.${ref}`}:x@${pick.db_host ?? ""}:${pick.db_port ?? 5432}/${pick.db_name ?? "postgres"}`;
  const t = parseSupabaseConnection(raw);
  if (typeof t === "string") throw new ConnectorError("invalid_request", `supabase: unexpected pooler address (${t})`);
  if (t.projectRef !== ref) return { ...t, projectRef: ref };
  return t;
}

/** What the setup finds in the project: is marketing_intel there, with the four views the Funnel needs? */
export interface SupabaseSetupResult {
  missingViews: string[];
}

/**
 * One-time setup with the customer's permission: creates (or resets) the read-only login mi_reader
 * on marketing_intel with the platform's own password, then reports which required views are missing.
 */
export async function setupReadOnlyAccess(f: FetchLike, token: string, ref: string, password: string): Promise<SupabaseSetupResult> {
  await runSupabaseSql(f, token, ref, readerScript(password));
  const rows = await runSupabaseSql<{ v: string }>(
    f,
    token,
    ref,
    `select v from unnest(array['events','page_views','identities','people']) v
      where not exists (select 1 from information_schema.tables t where t.table_schema = 'marketing_intel' and t.table_name = v)`,
  );
  return { missingViews: rows.map((r) => String(r.v)) };
}
