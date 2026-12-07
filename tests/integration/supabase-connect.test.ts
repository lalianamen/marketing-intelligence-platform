import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import pg from "pg";
import { connectSupabaseProject } from "@/server/oauth/supabaseConnect";
import { encryptSecret } from "@/server/crypto";
import { decodeSecret } from "@/server/connectors/appDatabase";
import { decryptSecret } from "@/server/crypto";
import { cfg, createCompany, createVerifiedUser, pool, type TestUser } from "./helpers";

// "Connect with Supabase": after the user picked a project, the platform runs the setup through
// Supabase's Management API (here: a fake API that runs the SQL in the local database), creates
// the read-only login, connects, and always revokes the Supabase authorization.

const REF = "abcdefghijklmnopqrst";
const oauthCfg = { ...cfg, supabaseOAuth: { clientId: "client-id", clientSecret: "client-secret", redirectUri: "http://127.0.0.1:3000/api/oauth/supabase/callback" } };
const local = new URL(cfg.databaseUrl);
const factory = (s: { password: string }) =>
  new pg.Client({ host: local.hostname, port: Number(local.port), database: "postgres", user: "mi_reader", password: s.password, statement_timeout: 20_000 });

let U: TestUser;
let company: string;
const calls: { url: string; body: unknown }[] = [];
let sqlStatus = 201;

const fakeSupabase = vi.fn(async (url: string, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ url, body });
  if (url.endsWith("/v1/oauth/revoke")) return new Response(null, { status: 204 });
  if (url.endsWith(`/v1/projects/${REF}/config/database/pooler`)) {
    return Response.json([
      { database_type: "PRIMARY", pool_mode: "transaction", connection_string: `postgresql://postgres.${REF}:[YOUR-PASSWORD]@aws-0-us-west-1.pooler.supabase.com:6543/postgres` },
      { database_type: "PRIMARY", pool_mode: "session", connection_string: `postgresql://postgres.${REF}:[YOUR-PASSWORD]@aws-0-us-west-1.pooler.supabase.com:5432/postgres` },
    ]);
  }
  if (url.endsWith(`/v1/projects/${REF}/database/query`)) {
    if (sqlStatus !== 201) return new Response(JSON.stringify({ message: "forbidden" }), { status: sqlStatus });
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer access-1");
    const r = await pool.query(body.query);
    const last = Array.isArray(r) ? r[r.length - 1] : r;
    return Response.json(last?.rows ?? [], { status: 201 });
  }
  return new Response("not found", { status: 404 });
});

async function newGrant(accounts = [{ id: REF, name: "licena-like", group: "us-west-1" }]): Promise<string> {
  const id = (
    await pool.query(
      `insert into public.oauth_pending_grants (user_id, workspace_id, company_id, provider_id, ciphertext, scopes, accounts)
       values ($1, $2, $3, 'app_database', 'pending', '{}', $4) returning id`,
      [U.id, U.workspaceId, company, JSON.stringify(accounts)],
    )
  ).rows[0].id as string;
  await pool.query(`update public.oauth_pending_grants set ciphertext = $2 where id = $1`, [
    id,
    encryptSecret(JSON.stringify({ accessToken: "access-1", refreshToken: "refresh-1" }), cfg.tokenEncryptionKey!, `pending:${id}`),
  ]);
  return id;
}

const revokes = () => calls.filter((c) => c.url.endsWith("/v1/oauth/revoke"));

beforeAll(async () => {
  U = await createVerifiedUser("sbconnect");
  company = await createCompany(U, "Supabase Connect Co");
  await pool.query(`drop schema if exists marketing_intel cascade; drop schema if exists mi_sb_app cascade; drop role if exists mi_reader;`);
});
afterAll(async () => {
  await pool.query(`drop schema if exists marketing_intel cascade; drop schema if exists mi_sb_app cascade; drop role if exists mi_reader;`);
  await pool.end();
});

describe("Connect with Supabase", () => {
  it("a project without the folder: the folder and the read-only login are created, the missing views are named, access is given back", async () => {
    calls.length = 0;
    const grant = await newGrant();
    const out = await connectSupabaseProject(pool, { userId: U.id, grantId: grant, projectRef: REF, cfg: oauthCfg, fetch: fakeSupabase as never, dbFactory: factory });
    expect(out.kind).toBe("missing_views");
    if (out.kind !== "missing_views") return;
    expect(out.missing).toEqual(["events", "page_views", "identities", "people"]);
    expect((await pool.query(`select 1 from pg_namespace where nspname = 'marketing_intel'`)).rows).toHaveLength(1);
    expect((await pool.query(`select rolcanlogin from pg_roles where rolname = 'mi_reader'`)).rows[0].rolcanlogin).toBe(true);
    // The stored secret is the session pooler address (port 5432) and the platform's own password.
    const c = (await pool.query(`select c.status, c.external_account_id, s.ciphertext from public.company_connections c join public.connection_secrets s on s.connection_id = c.id where c.id = $1`, [out.connectionId])).rows[0];
    expect(c.status).toBe("pending_authorization");
    expect(c.external_account_id).toBe(REF);
    const secret = decodeSecret(decryptSecret(c.ciphertext, cfg.tokenEncryptionKey!, out.connectionId));
    expect(secret.target).toEqual({ host: "aws-0-us-west-1.pooler.supabase.com", port: 5432, database: "postgres", projectRef: REF });
    // Supabase access revoked with the refresh token; the waiting grant is gone.
    expect(revokes().map((r) => r.body)).toEqual([{ client_id: "client-id", client_secret: "client-secret", refresh_token: "refresh-1" }]);
    expect((await pool.query(`select 1 from public.oauth_pending_grants where id = $1`, [grant])).rows).toHaveLength(0);
  });

  it("a project with the views: connected at once, the login can only read, funnel steps suggested", async () => {
    await pool.query(`
      create schema mi_sb_app;
      create table mi_sb_app.ev (id bigint, at timestamptz, device text, uid uuid, name text);
      insert into mi_sb_app.ev values (1, now(), 'd1', null, 'account_created'), (2, now(), 'd1', null, 'purchase');
      create view marketing_intel.events as select id, at, device as device_id, uid as person_id, name as event, null::text as src, null::text as ref_host,
        null::numeric as amount, null::text as currency, true as livemode from mi_sb_app.ev;
      create view marketing_intel.page_views as select id, at, device as device_id, uid as person_id, '/'::text as path, null::text as ref_host from mi_sb_app.ev;
      create view marketing_intel.identities as select device as device_id, uid as person_id from mi_sb_app.ev;
      create view marketing_intel.people as select uid as person_id, at as signed_up_at, false as is_tester from mi_sb_app.ev;
    `);
    calls.length = 0;
    const grant = await newGrant();
    const out = await connectSupabaseProject(pool, { userId: U.id, grantId: grant, projectRef: REF, cfg: oauthCfg, fetch: fakeSupabase as never, dbFactory: factory });
    expect(out.kind).toBe("connected");
    if (out.kind !== "connected") return;
    const c = (await pool.query(`select status, settings from public.company_connections where id = $1`, [out.connectionId])).rows[0];
    expect(c.status).toBe("connected");
    expect(c.settings.funnel_stages.length).toBeGreaterThan(0);
    expect(revokes()).toHaveLength(1);
    // The login really is read-only and sees only the folder.
    const r = factory({ password: decodeSecret(decryptSecret((await pool.query(`select ciphertext from public.connection_secrets where connection_id = $1`, [out.connectionId])).rows[0].ciphertext, cfg.tokenEncryptionKey!, out.connectionId)).password });
    await r.connect();
    await expect(r.query(`select * from mi_sb_app.ev`)).rejects.toThrow(/permission denied/);
    expect((await r.query(`select count(*)::int n from marketing_intel.events`)).rows[0].n).toBe(2);
    await expect(r.query(`create table marketing_intel.x (id int)`)).rejects.toThrow();
    await r.end();
  });

  it("only a project from the list, only by the user who signed in, only once", async () => {
    const grant = await newGrant();
    const other = await createVerifiedUser("sbother");
    expect((await connectSupabaseProject(pool, { userId: other.id, grantId: grant, projectRef: REF, cfg: oauthCfg, fetch: fakeSupabase as never })).kind).toBe("error");
    calls.length = 0;
    const out = await connectSupabaseProject(pool, { userId: U.id, grantId: grant, projectRef: "zzzzzzzzzzzzzzzzzzzz", cfg: oauthCfg, fetch: fakeSupabase as never });
    expect(out).toEqual({ kind: "error", message: "Please choose one of the listed projects." });
    expect(calls.filter((c) => c.url.includes("/database/query"))).toHaveLength(0);
    expect(revokes()).toHaveLength(1); // access given back even when nothing was set up
    // The grant was used up.
    expect((await connectSupabaseProject(pool, { userId: U.id, grantId: grant, projectRef: REF, cfg: oauthCfg, fetch: fakeSupabase as never })).kind).toBe("error");
  });

  it("when Supabase refuses the setup, nothing is connected and access is still given back", async () => {
    sqlStatus = 403;
    calls.length = 0;
    const before = Number((await pool.query(`select count(*) n from public.company_connections where company_id = $1`, [company])).rows[0].n);
    const out = await connectSupabaseProject(pool, { userId: U.id, grantId: await newGrant(), projectRef: REF, cfg: oauthCfg, fetch: fakeSupabase as never });
    sqlStatus = 201;
    expect(out).toEqual({ kind: "error", message: "Supabase did not allow the setup. You need to be an owner or administrator of this project." });
    expect(Number((await pool.query(`select count(*) n from public.company_connections where company_id = $1`, [company])).rows[0].n)).toBe(before);
    expect(revokes()).toHaveLength(1);
  });
});
