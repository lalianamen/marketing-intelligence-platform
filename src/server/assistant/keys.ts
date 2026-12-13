import "server-only";
import { verifyAnthropicKey } from "./anthropic";
import { COMPAT_BASE_URL, type CompatProvider } from "./compat";
import { type ModelOption, PROVIDERS, type ProviderId } from "../../lib/assistant/providers";

// Checking a person's key with its provider (a free call) and listing the models that key can use.

type Fetch = typeof fetch;
const authHeaders = (key: string) => ({ authorization: `Bearer ${key}` });

export async function verifyKey(provider: ProviderId, key: string, fetchImpl: Fetch = fetch): Promise<"ok" | "invalid" | "unreachable"> {
  if (provider === "anthropic") return verifyAnthropicKey(key);
  // OpenRouter's model list is public, so its key is checked on the key endpoint.
  const url = provider === "openrouter" ? `${COMPAT_BASE_URL.openrouter}/key` : `${COMPAT_BASE_URL[provider]}/models`;
  try {
    let res = await fetchImpl(url, { headers: authHeaders(key), signal: AbortSignal.timeout(15_000) });
    if (res.status === 404 && provider !== "openrouter") {
      // No model list at this provider: a one-word answer from its cheapest model checks the key instead.
      res = await fetchImpl(`${COMPAT_BASE_URL[provider]}/chat/completions`, {
        method: "POST",
        headers: { ...authHeaders(key), "content-type": "application/json" },
        body: JSON.stringify({ model: PROVIDERS[provider].models.at(-1)?.id, messages: [{ role: "user", content: "Hi" }], max_tokens: 1, ...(provider === "qwen" ? { enable_thinking: false } : {}) }),
        signal: AbortSignal.timeout(20_000),
      });
      // Only a refused key counts here; a model or balance problem still means the key itself is good.
      if (res.status === 401 || res.status === 403) return "invalid";
      return res.status >= 500 ? "unreachable" : "ok";
    }
    if (res.ok) return "ok";
    if (res.status === 400 || res.status === 401 || res.status === 403) return "invalid";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/;
const OPENAI_NOT_CHAT = /(audio|realtime|transcribe|tts|image|embedding|search|moderation|instruct|codex|dall-e|whisper)/;

/** Models this key can use for the Assistant (they must be able to call tools), suggested ones first. */
export async function listModels(provider: ProviderId, key: string, fetchImpl: Fetch = fetch): Promise<ModelOption[]> {
  const suggested = PROVIDERS[provider].models;
  if (provider === "anthropic") return suggested;
  const p = provider as CompatProvider;
  const res = await fetchImpl(`${COMPAT_BASE_URL[p]}/models`, { headers: authHeaders(key), signal: AbortSignal.timeout(15_000) });
  if (res.status === 404 && suggested.length) return suggested;
  if (!res.ok) throw new Error(`models ${res.status}`);
  const j = (await res.json()) as { data?: Record<string, unknown>[] };
  const found: ModelOption[] = [];
  for (const m of j.data ?? []) {
    let id = String(m.id ?? "");
    if (p === "gemini") id = id.replace(/^models\//, "");
    if (!id) continue;
    if (p === "openai" && (!OPENAI_CHAT.test(id) || OPENAI_NOT_CHAT.test(id))) continue;
    if (p === "gemini" && (!id.startsWith("gemini-") || /(embedding|image|tts|audio|live|veo|imagen)/.test(id))) continue;
    if (p === "xai" && (!id.startsWith("grok-") || /(image|imagine|video|vision)/.test(id))) continue;
    if (p === "qwen" && (!id.startsWith("qwen") || /(vl|audio|tts|asr|omni|embedding|image|mt-|rerank)/.test(id))) continue;
    if (p === "openrouter") {
      const sp = m.supported_parameters;
      if (Array.isArray(sp) && !sp.includes("tools")) continue;
    }
    if (p === "vercel") {
      const type = m.type;
      if (typeof type === "string" && type !== "language") continue;
      const tags = m.tags;
      if (Array.isArray(tags) && tags.length && !tags.includes("tool-use")) continue;
    }
    const name = typeof m.name === "string" && m.name ? m.name : id;
    found.push({ id, label: name, note: "" });
  }
  const ids = new Set(found.map((f) => f.id));
  if (found.length === 0) return suggested;
  const first = suggested.filter((s) => ids.has(s.id));
  const rest = found.filter((f) => !first.some((s) => s.id === f.id)).sort((a, b) => a.id.localeCompare(b.id));
  return [...first, ...rest];
}

/** A sensible default for an aggregator's long list: a strong Claude, then GPT, then Gemini. */
export function pickDefaultModel(provider: ProviderId, models: ModelOption[]): string {
  if (PROVIDERS[provider].defaultModel && models.some((m) => m.id === PROVIDERS[provider].defaultModel)) return PROVIDERS[provider].defaultModel;
  for (const re of [/^anthropic\/claude-opus/, /^anthropic\/claude-sonnet/, /^openai\/gpt-6/, /^google\/gemini/]) {
    const hit = models.filter((m) => re.test(m.id)).sort((a, b) => b.id.localeCompare(a.id))[0];
    if (hit) return hit.id;
  }
  return models[0]?.id ?? "";
}
