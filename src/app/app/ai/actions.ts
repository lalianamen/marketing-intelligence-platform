"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { deleteAiKey, saveAiKey } from "@/server/assistant/credentials";
import { verifyKey } from "@/server/assistant/keys";
import { isProviderId, looksLikeKey, PROVIDERS } from "@/lib/assistant/providers";
import { tk } from "@/lib/i18n";

// The person's own AI key: checked with the provider, then stored encrypted. Keys belong to the
// person (not to a company), so anyone who can sign in, viewers included, can connect one.

export type ConnectAiResult = { ok: true } | { ok: false; error: string; vars?: Record<string, string> };

/** Connects an AI from any page (see ConnectAi.tsx). The page stays open and learns about the new AI. */
export async function connectAiAction(provider: string, rawKey: string): Promise<ConnectAiResult> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const key = String(rawKey ?? "").trim();
  if (!isProviderId(provider)) return { ok: false, error: tk("Something went wrong. Please try again.") };
  const info = PROVIDERS[provider];
  if (!looksLikeKey(provider, key)) return { ok: false, error: tk("This does not look like a {name} key. Copy the whole key from its site and paste it again."), vars: { name: info.label } };
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) return { ok: false, error: tk("The Assistant is not set up on this server yet.") };
  const check = await verifyKey(provider, key);
  if (check === "invalid") return { ok: false, error: tk("{company} did not accept this key. Copy it again, or create a new one."), vars: { company: info.company } };
  if (check === "unreachable") return { ok: false, error: tk("Could not reach {company} to check the key. Please try again."), vars: { company: info.company } };
  await saveAiKey(getPool(), cfg.tokenEncryptionKey, user.id, provider, key);
  revalidatePath("/app", "layout");
  return { ok: true };
}

export async function deleteAiKeyAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const provider = String(form.get("provider") ?? "");
  if (!isProviderId(provider)) redirect("/app/ai");
  await deleteAiKey(getPool(), user.id, provider);
  redirect("/app/ai?removed=1");
}
