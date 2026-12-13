import "server-only";
import type { Queryable } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { keyHint, type ProviderId } from "../../lib/assistant/providers";

// A person's own AI keys. The key is bound to the person and the provider (AAD), so a
// ciphertext copied to another row does not decrypt.

const aad = (userId: string, provider: ProviderId) => `ai:${userId}:${provider}`;

export async function saveAiKey(db: Queryable, encKey: string, userId: string, provider: ProviderId, key: string): Promise<void> {
  const ciphertext = encryptSecret(key, encKey, aad(userId, provider));
  await db.query(
    `insert into public.user_ai_credentials (user_id, provider, ciphertext, key_hint)
     values ($1, $2, $3, $4)
     on conflict (user_id, provider) do update set ciphertext = excluded.ciphertext, key_hint = excluded.key_hint, updated_at = now()`,
    [userId, provider, ciphertext, keyHint(key)],
  );
}

export async function getAiKey(db: Queryable, encKey: string, userId: string, provider: ProviderId): Promise<string | null> {
  const r = await db.query<{ ciphertext: string }>(`select ciphertext from public.user_ai_credentials where user_id = $1 and provider = $2`, [userId, provider]);
  const row = r.rows[0];
  return row ? decryptSecret(row.ciphertext, encKey, aad(userId, provider)) : null;
}

export async function listAiKeys(db: Queryable, userId: string): Promise<{ provider: ProviderId; hint: string; updatedAt: string }[]> {
  const r = await db.query<{ provider: ProviderId; key_hint: string; updated_at: Date }>(
    `select provider, key_hint, updated_at from public.user_ai_credentials where user_id = $1 order by provider`,
    [userId],
  );
  return r.rows.map((x) => ({ provider: x.provider, hint: x.key_hint, updatedAt: new Date(x.updated_at).toISOString() }));
}

export async function deleteAiKey(db: Queryable, userId: string, provider: ProviderId): Promise<void> {
  await db.query(`delete from public.user_ai_credentials where user_id = $1 and provider = $2`, [userId, provider]);
}
