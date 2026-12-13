import "server-only";
import type { Queryable } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { requireCompanyAccess } from "../auth/authz";
import { type AiSettings, DEFAULT_AI_SETTINGS, MAX_CONNECTORS, MAX_INSTRUCTIONS_CHARS } from "../../lib/assistant/settings";

// AI settings live on the platform, per person, whichever AI provider they use. Connector
// tokens are encrypted and bound to the person and the connector (AAD), like AI keys.

const aad = (userId: string, connectorId: string) => `ai-connector:${userId}:${connectorId}`;

export class AiSettingsError extends Error {}

export async function getAiSettings(db: Queryable, userId: string): Promise<AiSettings> {
  const r = await db.query<{ instructions: string; web_search: boolean; web_fetch: boolean; code_execution: boolean }>(
    `select instructions, web_search, web_fetch, code_execution from public.user_ai_settings where user_id = $1`,
    [userId],
  );
  const row = r.rows[0];
  if (!row) return { ...DEFAULT_AI_SETTINGS };
  return { instructions: row.instructions, webSearch: row.web_search, webFetch: row.web_fetch, codeExecution: row.code_execution };
}

export async function saveAiSettings(db: Queryable, userId: string, s: AiSettings): Promise<void> {
  await db.query(
    `insert into public.user_ai_settings (user_id, instructions, web_search, web_fetch, code_execution)
     values ($1, $2, $3, $4, $5)
     on conflict (user_id) do update set instructions = excluded.instructions, web_search = excluded.web_search,
       web_fetch = excluded.web_fetch, code_execution = excluded.code_execution, updated_at = now()`,
    [userId, s.instructions.slice(0, MAX_INSTRUCTIONS_CHARS), s.webSearch, s.webFetch, s.codeExecution],
  );
}

export interface ConnectorRow {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  hasToken: boolean;
}

export async function listConnectors(db: Queryable, userId: string): Promise<ConnectorRow[]> {
  const r = await db.query<{ id: string; name: string; url: string; enabled: boolean; has_token: boolean }>(
    `select id, name, url, enabled, ciphertext is not null as has_token from public.user_ai_connectors where user_id = $1 order by created_at`,
    [userId],
  );
  return r.rows.map((x) => ({ id: x.id, name: x.name, url: x.url, enabled: x.enabled, hasToken: x.has_token }));
}

/** name and url must already be checked with connectorName / connectorUrl. */
export async function addConnector(db: Queryable, encKey: string, userId: string, c: { name: string; url: string; token: string | null }): Promise<void> {
  const count = await db.query<{ n: string }>(`select count(*)::text as n from public.user_ai_connectors where user_id = $1`, [userId]);
  if (Number(count.rows[0]?.n ?? 0) >= MAX_CONNECTORS) throw new AiSettingsError(`You can add up to ${MAX_CONNECTORS} connectors.`);
  const exists = await db.query(`select 1 from public.user_ai_connectors where user_id = $1 and name = $2`, [userId, c.name]);
  if (exists.rows.length) throw new AiSettingsError("You already have a connector with this name.");
  const ins = await db.query<{ id: string }>(`insert into public.user_ai_connectors (user_id, name, url) values ($1, $2, $3) returning id`, [userId, c.name, c.url]);
  const id = ins.rows[0]!.id;
  if (c.token) {
    await db.query(`update public.user_ai_connectors set ciphertext = $3 where id = $1 and user_id = $2`, [id, userId, encryptSecret(c.token, encKey, aad(userId, id))]);
  }
}

export async function setConnectorEnabled(db: Queryable, userId: string, id: string, enabled: boolean): Promise<void> {
  await db.query(`update public.user_ai_connectors set enabled = $3 where id = $1 and user_id = $2`, [id, userId, enabled]);
}

export async function deleteConnector(db: Queryable, userId: string, id: string): Promise<void> {
  await db.query(`delete from public.user_ai_connectors where id = $1 and user_id = $2`, [id, userId]);
}

/** Turned-on connectors with their tokens, for one AI request. */
export async function connectorsForRun(db: Queryable, encKey: string, userId: string): Promise<{ name: string; url: string; token: string | null }[]> {
  const r = await db.query<{ id: string; name: string; url: string; ciphertext: string | null }>(
    `select id, name, url, ciphertext from public.user_ai_connectors where user_id = $1 and enabled order by created_at`,
    [userId],
  );
  return r.rows.map((x) => ({ name: x.name, url: x.url, token: x.ciphertext ? decryptSecret(x.ciphertext, encKey, aad(userId, x.id)) : null }));
}

export async function companyAllowsConnectors(db: Queryable, companyId: string): Promise<boolean> {
  const r = await db.query<{ connectors_allowed: boolean }>(`select connectors_allowed from public.company_ai_policy where company_id = $1`, [companyId]);
  return r.rows[0]?.connectors_allowed === true;
}

/** Only someone who can manage the company decides whether its data may go to people's own connectors. */
export async function setCompanyAllowsConnectors(db: Queryable, userId: string, companyId: string, allowed: boolean): Promise<void> {
  await requireCompanyAccess(db, userId, companyId, "manage");
  await db.query(
    `insert into public.company_ai_policy (company_id, connectors_allowed, updated_by) values ($1, $2, $3)
     on conflict (company_id) do update set connectors_allowed = excluded.connectors_allowed, updated_by = excluded.updated_by, updated_at = now()`,
    [companyId, allowed, userId],
  );
}
