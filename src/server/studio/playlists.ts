import type { Queryable } from "../db";
import { loadConfigWithKeys } from "../platformKeys";
import { usableAccount } from "./accounts";
import { listPlaylists } from "./youtubeManage";

/** Each YouTube channel's playlists for the Place form (empty when YouTube does not answer in time). */
export async function youtubePlaylists(db: Queryable, companyId: string, accountIds: string[]): Promise<Map<string, { id: string; title: string }[]>> {
  const out = new Map<string, { id: string; title: string }[]>();
  if (accountIds.length === 0) return out;
  const cfg = await loadConfigWithKeys(db);
  await Promise.all(
    accountIds.map(async (id) => {
      try {
        const account = await usableAccount(db, cfg, companyId, id);
        const lists = await Promise.race([listPlaylists(fetch, account.token), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000))]);
        out.set(id, lists.map((p) => ({ id: p.id, title: p.title })));
      } catch {
        out.set(id, []);
      }
    }),
  );
  return out;
}
