"use server";

import { redirect } from "next/navigation";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { AccessDeniedError } from "@/server/auth/authz";
import {
  addConnector,
  AiSettingsError,
  deleteConnector,
  saveAiSettings,
  setCompanyAllowsConnectors,
  setConnectorEnabled,
} from "@/server/assistant/settings";
import { connectorName, connectorUrl, MAX_CONNECTOR_TOKEN_CHARS, MAX_INSTRUCTIONS_CHARS } from "@/lib/assistant/settings";

// The person's own AI settings. Anyone with access to a company, viewers included, can set
// their own; only the company's managers decide whether its data may go to connectors.

const back = (q: Record<string, string>) => `/app/assistant/settings?${new URLSearchParams(q).toString()}`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function userId(): Promise<string> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  return user.id;
}

export async function saveAiSettingsAction(form: FormData): Promise<void> {
  const uid = await userId();
  const instructions = String(form.get("instructions") ?? "").replace(/\r\n/g, "\n").trim();
  if (instructions.length > MAX_INSTRUCTIONS_CHARS) redirect(back({ error: `Instructions can be up to ${MAX_INSTRUCTIONS_CHARS} characters.` }));
  await saveAiSettings(getPool(), uid, {
    instructions,
    webSearch: form.get("web_search") === "on",
    webFetch: form.get("web_fetch") === "on",
    codeExecution: form.get("code_execution") === "on",
  });
  redirect(back({ saved: "1" }));
}

export async function addConnectorAction(form: FormData): Promise<void> {
  const uid = await userId();
  const name = connectorName(String(form.get("name") ?? ""));
  const url = connectorUrl(String(form.get("url") ?? ""));
  const token = String(form.get("token") ?? "").trim();
  if (!name) redirect(back({ error: "Name: use letters, digits and dashes, up to 40 characters." }));
  if (!url) redirect(back({ error: "Address: use the connector's public https:// address." }));
  if (token.length > MAX_CONNECTOR_TOKEN_CHARS) redirect(back({ error: "This access token is too long." }));
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) redirect(back({ error: "The Assistant is not set up on this server yet." }));
  try {
    await addConnector(getPool(), cfg.tokenEncryptionKey, uid, { name, url, token: token || null });
  } catch (err) {
    if (err instanceof AiSettingsError) redirect(back({ error: err.message }));
    throw err;
  }
  redirect(back({ added: name }));
}

export async function toggleConnectorAction(form: FormData): Promise<void> {
  const uid = await userId();
  const id = String(form.get("id") ?? "");
  if (UUID_RE.test(id)) await setConnectorEnabled(getPool(), uid, id, form.get("enabled") === "1");
  redirect(back({}));
}

export async function deleteConnectorAction(form: FormData): Promise<void> {
  const uid = await userId();
  const id = String(form.get("id") ?? "");
  if (UUID_RE.test(id)) await deleteConnector(getPool(), uid, id);
  redirect(back({ removed: "1" }));
}

export async function setCompanyConnectorsAction(form: FormData): Promise<void> {
  const uid = await userId();
  const companyId = String(form.get("company_id") ?? "");
  try {
    await setCompanyAllowsConnectors(getPool(), uid, companyId, form.get("allowed") === "1");
  } catch (err) {
    if (err instanceof AccessDeniedError) redirect(back({ error: "Only people who manage this company can change this." }));
    throw err;
  }
  redirect(back({ saved: "1" }));
}
