import { describe, expect, it, vi } from "vitest";
import { exchangeSupabaseCode, listSupabaseProjects, revokeSupabaseGrant, runSupabaseSql, supabasePoolerTarget } from "@/server/connectors/supabaseMgmt";

const client = { clientId: "cid", clientSecret: "csecret", redirectUri: "https://app.example/api/oauth/supabase/callback" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Supabase OAuth + Management API", () => {
  it("exchanges the code with the PKCE verifier and the client in a Basic header", async () => {
    const f = vi.fn().mockResolvedValue(json(201, { access_token: "a1", refresh_token: "r1", expires_in: 3600 }));
    expect(await exchangeSupabaseCode(f, client, "code-1", "verifier-1")).toEqual({ accessToken: "a1", refreshToken: "r1" });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://api.supabase.com/v1/oauth/token");
    expect((init as RequestInit).headers).toMatchObject({ authorization: "Basic " + Buffer.from("cid:csecret").toString("base64") });
    expect(Object.fromEntries(new URLSearchParams(String((init as RequestInit).body)))).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      redirect_uri: client.redirectUri,
      code_verifier: "verifier-1",
    });
  });

  it("a rejected sign-in is reported as expired, not as a crash", async () => {
    await expect(exchangeSupabaseCode(vi.fn().mockResolvedValue(json(400, { error: "invalid_grant" })), client, "c", "v")).rejects.toMatchObject({ code: "auth_expired" });
  });

  it("lists only real project refs", async () => {
    const f = vi.fn().mockResolvedValue(json(200, [{ ref: "abcdefghijklmnopqrst", name: "licena", region: "us-west-1", status: "ACTIVE_HEALTHY" }, { ref: "bad", name: "x" }]));
    expect(await listSupabaseProjects(f, "tok")).toEqual([{ ref: "abcdefghijklmnopqrst", name: "licena", region: "us-west-1", status: "ACTIVE_HEALTHY" }]);
    expect((f.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ authorization: "Bearer tok" });
  });

  it("uses the session pooler (port 5432) and never needs the database password", async () => {
    const f = vi.fn().mockResolvedValue(
      json(200, [
        { database_type: "READ_REPLICA", pool_mode: "session", connection_string: "postgresql://postgres.abcdefghijklmnopqrst:[YOUR-PASSWORD]@aws-0-eu.pooler.supabase.com:5432/postgres" },
        { database_type: "PRIMARY", pool_mode: "transaction", db_user: "postgres.abcdefghijklmnopqrst", db_host: "aws-0-us-west-1.pooler.supabase.com", db_port: 6543, db_name: "postgres" },
      ]),
    );
    expect(await supabasePoolerTarget(f, "tok", "abcdefghijklmnopqrst")).toEqual({ host: "aws-0-us-west-1.pooler.supabase.com", port: 5432, database: "postgres", projectRef: "abcdefghijklmnopqrst" });
  });

  it("SQL errors and missing rights are plain errors; a bad project id is refused before any call", async () => {
    await expect(runSupabaseSql(vi.fn().mockResolvedValue(json(400, { message: "syntax error at or near x" })), "t", "abcdefghijklmnopqrst", "x")).rejects.toMatchObject({ code: "invalid_request" });
    await expect(runSupabaseSql(vi.fn().mockResolvedValue(json(403, {})), "t", "abcdefghijklmnopqrst", "select 1")).rejects.toMatchObject({ code: "permission_denied" });
    const f = vi.fn();
    await expect(runSupabaseSql(f, "t", "../../v1/projects", "select 1")).rejects.toMatchObject({ code: "invalid_request" });
    expect(f).not.toHaveBeenCalled();
  });

  it("revokes with the refresh token; never throws", async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    expect(await revokeSupabaseGrant(f, client, "r1")).toBe(true);
    expect(JSON.parse(String((f.mock.calls[0]![1] as RequestInit).body))).toEqual({ client_id: "cid", client_secret: "csecret", refresh_token: "r1" });
    expect(await revokeSupabaseGrant(vi.fn().mockRejectedValue(new Error("down")), client, "r1")).toBe(false);
    expect(await revokeSupabaseGrant(f, client, null)).toBe(false);
  });
});
