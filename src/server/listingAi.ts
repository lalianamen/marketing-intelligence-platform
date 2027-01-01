import "server-only";
import type { Queryable } from "./db";
import { getAiKey, listAiKeys } from "./assistant/credentials";
import { anthropicChatForKey, anthropicErrorText } from "./assistant/anthropic";
import { compatErrorText, makeCompatChat, makeOpenAIResponsesChat } from "./assistant/compat";
import type { ChatEvent } from "./assistant/chat";
import { PROVIDERS, type ProviderId } from "@/lib/assistant/providers";
import type { CatalogProduct } from "@/lib/catalog";
import type { PublishChannel } from "@/lib/publish";
import { listingPrompt, parseListingText, type ListingLanguage, type ListingText } from "@/lib/listingAi";

// Writes a listing with the person's own AI (the key they connected in the Assistant): no
// platform-paid AI. The first connected direct AI is used, else an aggregator.

const ORDER: ProviderId[] = ["anthropic", "openai", "gemini", "deepseek", "xai", "qwen", "openrouter", "vercel"];

export async function listingAiProviders(db: Queryable, userId: string): Promise<{ id: ProviderId; label: string }[]> {
  const have = new Set((await listAiKeys(db, userId)).map((k) => k.provider));
  return ORDER.filter((p) => have.has(p) && modelFor(p)).map((p) => ({ id: p, label: PROVIDERS[p].label }));
}

const modelFor = (p: ProviderId) => PROVIDERS[p].defaultModel || PROVIDERS[p].models[0]?.id || "";

/** AIs that can look at a picture (DeepSeek reads text only). */
export const seesPictures = (p: ProviderId) => p !== "deepseek";

/** A question with a JPEG (base64), in the form each AI's API takes. */
export function pictureQuestion(provider: ProviderId, prompt: string, jpeg: string): Record<string, unknown> {
  const url = `data:image/jpeg;base64,${jpeg}`;
  const content =
    provider === "anthropic" ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg } }, { type: "text", text: prompt }]
    : provider === "openai" ? [{ type: "input_image", image_url: url, detail: "auto" }, { type: "input_text", text: prompt }]
    : [{ type: "image_url", image_url: { url } }, { type: "text", text: prompt }];
  return { role: "user", content };
}

/** One plain question to the user's own AI account, with a picture when given; returns the answer text. */
export async function askAi(db: Queryable, encKey: string, userId: string, provider: ProviderId, prompt: string, jpeg?: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const key = await getAiKey(db, encKey, userId, provider);
  const model = modelFor(provider);
  if (!key || !model) return { ok: false, message: "Connect your AI key in the Assistant first (Assistant → Connect)." };
  const chat = provider === "anthropic" ? anthropicChatForKey(key) : provider === "openai" ? makeOpenAIResponsesChat(key) : makeCompatChat(provider, key);
  let text = "";
  let failed = "";
  try {
    await chat({
      model,
      history: jpeg ? [pictureQuestion(provider, prompt, jpeg)] : [],
      userContent: jpeg ? null : prompt,
      depth: "normal",
      deadline: Date.now() + 50_000,
      tools: [],
      runTool: async () => "",
      emit: (ev: ChatEvent) => {
        if (ev.type === "text") text += ev.text;
        if (ev.type === "error") failed = ev.message;
      },
      options: { instructions: "", webSearch: false, webFetch: false, codeExecution: false, connectors: [], container: null },
    });
  } catch (err) {
    return { ok: false, message: provider === "anthropic" ? anthropicErrorText(err) : compatErrorText(PROVIDERS[provider].label, err) };
  }
  if (failed && !text) return { ok: false, message: failed };
  return { ok: true, text };
}

export async function writeListing(
  db: Queryable,
  encKey: string,
  userId: string,
  provider: ProviderId,
  p: CatalogProduct,
  channel: PublishChannel,
  lang: ListingLanguage,
  current: { title?: string; description?: string; tags?: string[] },
): Promise<{ ok: true; text: ListingText } | { ok: false; message: string }> {
  const r = await askAi(db, encKey, userId, provider, listingPrompt(p, channel, lang, current));
  if (!r.ok) return r;
  const out = parseListingText(r.text, channel);
  return out ? { ok: true, text: out } : { ok: false, message: "The AI did not answer in the expected form. Please try again." };
}
