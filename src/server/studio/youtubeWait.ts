import { randomUUID } from "node:crypto";
import type { Queryable } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { refreshAccessToken } from "../connectors/google";
import type { FetchLike } from "./http";
import { discoverYouTubeChannels } from "./google";
import { saveDiscoveredAccounts } from "./accounts";

// Signed in to Google, but no YouTube channel yet: keep the sign-in for an hour while the person
// creates the channel in another window, then connect it as soon as YouTube shows it.

const aad = (id: string) => `studio-youtube-wait:${id}`;

export async function startYouTubeWait(
  db: Queryable,
  key: string,
  who: { workspaceId: string; companyId: string; userId: string },
  refreshToken: string,
): Promise<string> {
  const id = randomUUID();
  await db.query("delete from public.studio_youtube_waits where expires_at < now() or (user_id = $1 and company_id = $2)", [who.userId, who.companyId]);
  await db.query(
    "insert into public.studio_youtube_waits (id, workspace_id, company_id, user_id, ciphertext) values ($1, $2, $3, $4, $5)",
    [id, who.workspaceId, who.companyId, who.userId, encryptSecret(refreshToken, key, aad(id))],
  );
  return id;
}

export type YouTubeWaitResult = { status: "connected"; count: number; names: string[] } | { status: "waiting" } | { status: "expired" };

/** One look at YouTube: is there a channel on this Google account now? */
export async function checkYouTubeWait(
  db: Queryable,
  key: string,
  google: { clientId: string; clientSecret: string },
  who: { companyId: string; userId: string },
  id: string,
  f: FetchLike = fetch,
): Promise<YouTubeWaitResult> {
  const row = (
    await db.query<{ workspace_id: string; ciphertext: string }>(
      "select workspace_id, ciphertext from public.studio_youtube_waits where id = $1 and user_id = $2 and company_id = $3 and expires_at > now()",
      [id, who.userId, who.companyId],
    )
  ).rows[0];
  if (!row) return { status: "expired" };
  const refresh = decryptSecret(row.ciphertext, key, aad(id));
  let access: string;
  try {
    access = await refreshAccessToken({ ...google, fetch: f }, refresh);
  } catch (e) {
    if ((e as { code?: string }).code !== "auth_expired") throw e;
    await db.query("delete from public.studio_youtube_waits where id = $1", [id]);
    return { status: "expired" };
  }
  const found = await discoverYouTubeChannels(f, access, refresh);
  if (found.length === 0) return { status: "waiting" };
  const count = await saveDiscoveredAccounts(db, key, { workspaceId: row.workspace_id, companyId: who.companyId, userId: who.userId }, found);
  await db.query("delete from public.studio_youtube_waits where id = $1", [id]);
  return { status: "connected", count, names: found.map((c) => c.name) };
}
