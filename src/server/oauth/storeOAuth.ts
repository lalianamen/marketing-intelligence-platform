import "server-only";
import { createHash } from "node:crypto";
import type { Queryable } from "../db";
import { requireCompanyAccess, getCompanyAccess } from "../auth/authz";
import { decryptSecret, encryptSecret, randomToken, sha256Hex } from "../crypto";

// Sign-in buttons of stores (eBay, Etsy): a single-use state bound to the signed-in user and the
// company, valid 10 minutes, with a PKCE verifier (Etsy uses it; eBay does not).

export type StoreOAuthProvider = "ebay" | "etsy";

export async function beginStoreOAuth(
  db: Queryable,
  encKey: string,
  args: { userId: string; companyId: string; provider: StoreOAuthProvider },
): Promise<{ state: string; challenge: string } | { error: string }> {
  let workspaceId: string;
  try {
    ({ workspaceId } = await requireCompanyAccess(db, args.userId, args.companyId, "manage"));
  } catch {
    return { error: "Not found, or you do not have access." };
  }
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 10, 3600) as ok", [`oauth:${args.userId}`]);
  if (!rl.rows[0]?.ok) return { error: "Too many attempts. Please try again later." };
  const state = randomToken(32);
  const verifier = randomToken(48);
  await db.query(
    `insert into public.oauth_states (state_hash, user_id, workspace_id, company_id, provider_id, code_verifier_ciphertext, external_account_id, expires_at)
     values ($1, $2, $3, $4, $5, $6, '', now() + interval '10 minutes')`,
    [sha256Hex(state), args.userId, workspaceId, args.companyId, args.provider, encryptSecret(verifier, encKey, "oauth-verifier")],
  );
  return { state, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** Uses the state once; null when it is unknown, expired, for another provider or the user lost access. */
export async function finishStoreOAuth(
  db: Queryable,
  encKey: string,
  args: { userId: string; state: string; provider: StoreOAuthProvider },
): Promise<{ companyId: string; verifier: string } | null> {
  if (!args.state) return null;
  const st = (
    await db.query<{ company_id: string; provider_id: string; code_verifier_ciphertext: string }>(
      `update public.oauth_states set used_at = now()
        where state_hash = $1 and used_at is null and expires_at > now() and user_id = $2
        returning company_id, provider_id, code_verifier_ciphertext`,
      [sha256Hex(args.state), args.userId],
    )
  ).rows[0];
  if (!st || st.provider_id !== args.provider) return null;
  if ((await getCompanyAccess(db, args.userId, st.company_id)) !== "manage") return null;
  return { companyId: st.company_id, verifier: decryptSecret(st.code_verifier_ciphertext, encKey, "oauth-verifier") };
}
