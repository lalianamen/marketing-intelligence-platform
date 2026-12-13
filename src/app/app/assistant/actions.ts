"use server";

import { redirect } from "next/navigation";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { deleteAiKey, saveAiKey } from "@/server/assistant/credentials";
import { verifyKey } from "@/server/assistant/keys";
import { isProviderId, looksLikeKey, PROVIDERS } from "@/lib/assistant/providers";

// The person's own AI key: checked with the provider, then stored encrypted. Keys belong to the
// person (not to a company), so anyone with access to a company, viewers included, can connect one.

const back = (q: Record<string, string>) => `/app/assistant?${new URLSearchParams(q).toString()}`;

export async function saveAiKeyAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const provider = String(form.get("provider") ?? "");
  const key = String(form.get("key") ?? "").trim();
  if (!isProviderId(provider)) redirect(back({ error: "Unknown AI provider." }));
  const info = PROVIDERS[provider];
  if (!looksLikeKey(provider, key)) redirect(back({ error: `This does not look like your ${info.label} key${!["anthropic", "openai", "openrouter"].includes(provider) ? "" : `. It starts with ${info.keyPlaceholder.replace("…", "")}`}.`, change: "1" }));
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) redirect(back({ error: "The Assistant is not set up on this server yet." }));
  const check = await verifyKey(provider, key);
  if (check === "invalid") redirect(back({ error: `${info.company} did not accept this key. Copy it again, or create a new one.`, change: "1" }));
  if (check === "unreachable") redirect(back({ error: `Could not reach ${info.company} to check the key. Please try again.`, change: "1" }));
  await saveAiKey(getPool(), cfg.tokenEncryptionKey, user.id, provider, key);
  redirect(back({ connected: provider }));
}

export async function deleteAiKeyAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const provider = String(form.get("provider") ?? "");
  if (!isProviderId(provider)) redirect(back({}));
  await deleteAiKey(getPool(), user.id, provider);
  redirect(back({ removed: provider }));
}
