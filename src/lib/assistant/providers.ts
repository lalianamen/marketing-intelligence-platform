// AI providers a person can connect to the Assistant with their own account key, all used in
// the same window. Two kinds:
//   direct      - one company's AI (Claude, ChatGPT, Gemini), all its own features.
//   aggregator  - one key, many AIs from many companies (OpenRouter, Vercel AI Gateway); simpler
//                 to pay, small markup, and some special features of each AI are not available.
// The page, the key storage, the settings and the data tools are the same for all of them.

import { tk } from "../i18n";

export type ProviderId = "anthropic" | "openai" | "gemini" | "deepseek" | "xai" | "qwen" | "openrouter" | "vercel";

export interface ModelOption {
  id: string;
  label: string;
  note: string;
  /** US dollars per million tokens read and written, from the provider's price page (see AI_PRICES_CHECKED). */
  price?: [input: number, output: number];
}

/** The day the AI prices were read on the providers' own pages. */
export const AI_PRICES_CHECKED = "2026-12-22";

/** A usual question here: the AI reads about 20,000 tokens (your numbers and the talk) and writes about 1,000. A rough estimate. */
export function questionCost([input, output]: [number, number]): number {
  return (20_000 * input + 1_000 * output) / 1_000_000;
}

export interface ProviderInfo {
  id: ProviderId;
  /** Name people know ("Claude"). */
  label: string;
  company: string;
  kind: "direct" | "aggregator";
  /** One line for the connect card. */
  blurb: string;
  /** Where the person creates a key (opens in a new tab). */
  keyUrl: string;
  keyPlaceholder: string;
  /** Short steps to get the key. */
  steps: string[];
  /** Who should pick it, in one line. */
  why: string;
  /** How it is paid, beyond the price of each question. */
  cost: string;
  /** The provider's own price page. */
  priceUrl: string;
  /** Suggested models, shown first; the full list comes from the provider with the person's key. */
  models: ModelOption[];
  defaultModel: string;
  /** What works with this provider beyond the platform data and the person's instructions. */
  extras: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: {
    id: "anthropic",
    label: "Claude",
    company: "Anthropic",
    kind: "direct",
    blurb: "Claude directly. Every feature: web search, code, charts and files, your connectors.",
    why: tk("The fullest choice here: it also searches the internet and makes charts and files."),
    cost: tk("No monthly fee: you add money in the Claude Console and pay for what you use."),
    priceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyPlaceholder: "sk-ant-…",
    steps: ["Sign in to the Claude Console.", "Add a payment method under Billing if it asks.", "Create key → Copy."],
    models: [
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Smartest. Best for questions across several sources.", price: [4, 20] },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Fast and about half the price of Opus.", price: [2, 10] },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Cheapest. Good for simple questions.", price: [0.1, 0.5] },
    ],
    defaultModel: "claude-opus-5-5",
    extras: "All AI settings work: web search, reading pages, code with charts and files, your connectors.",
  },
  openai: {
    id: "openai",
    label: "ChatGPT",
    company: "OpenAI",
    kind: "direct",
    blurb: "OpenAI's GPT models directly, billed by OpenAI.",
    why: tk("Choose it if you already know and like ChatGPT."),
    cost: tk("No monthly fee: you add money on the OpenAI Platform and pay for what you use. A ChatGPT Plus subscription does not cover it."),
    priceUrl: "https://developers.openai.com/api/docs/pricing",
    keyUrl: "https://platform.openai.com/api-keys",
    keyPlaceholder: "sk-…",
    steps: ["Sign in to the OpenAI Platform (separate from a ChatGPT Plus subscription).", "Add credit under Billing.", "Create new secret key → Copy."],
    models: [
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", note: "OpenAI's smartest.", price: [8, 40] },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", note: "Fast, about a quarter of the price.", price: [2, 10] },
      { id: "gpt-6-luna", label: "GPT-6 Luna", note: "Cheapest. Simple questions.", price: [0.1, 0.5] },
    ],
    defaultModel: "gpt-6.2-astra",
    extras: "Platform data and your instructions. Web search, code and connectors: not yet (use Claude for those).",
  },
  gemini: {
    id: "gemini",
    label: "Gemini",
    company: "Google",
    kind: "direct",
    blurb: "Google's Gemini directly. Has a free tier with limits.",
    why: tk("A good first choice: you can try it without paying."),
    cost: tk("Has a free tier with limits. After that you pay for what you use."),
    priceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    keyUrl: "https://aistudio.google.com/apikey",
    keyPlaceholder: "AQ.… or AIza…",
    steps: ["Sign in to Google AI Studio with your Google account.", "Get API key → Create API key.", "Copy it."],
    models: [
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", note: "Fast and smart.", price: [1.5, 7.5] },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", note: "Cheapest.", price: [0.3, 2.5] },
    ],
    defaultModel: "gemini-3.8-flash",
    extras: "Platform data and your instructions. Web search, code and connectors: not yet (use Claude for those).",
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    company: "DeepSeek",
    kind: "direct",
    blurb: "DeepSeek directly. Strong step-by-step reasoning for little money.",
    why: tk("For simple questions at a low price."),
    cost: tk("No monthly fee: you top up the balance and pay for what you use. Outside peak hours it costs half as much."),
    priceUrl: "https://api-docs.deepseek.com/quick_start/pricing",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyPlaceholder: "sk-…",
    steps: ["Sign in to the DeepSeek Platform.", "Top up your balance.", "Create new API key → Copy."],
    models: [
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", note: "DeepSeek's smartest.", price: [1.32, 3.96] },
      { id: "deepseek-flash", label: "DeepSeek Flash", note: "Fast and very cheap.", price: [0.3, 1.2] },
    ],
    defaultModel: "deepseek-v4-pro",
    extras: "Platform data and your instructions. Web search, code and connectors: not yet (use Claude for those).",
  },
  xai: {
    id: "xai",
    label: "Grok",
    company: "xAI",
    kind: "direct",
    blurb: "xAI's Grok directly, billed by xAI.",
    why: tk("Choose it if you already use Grok."),
    cost: tk("No monthly fee: you add money in the xAI Console and pay for what you use."),
    priceUrl: "https://docs.x.ai/docs/models",
    keyUrl: "https://console.x.ai/team/default/api-keys",
    keyPlaceholder: "xai-…",
    steps: ["Sign in to the xAI Console.", "Add credits under Billing.", "API Keys → Create API key → Copy."],
    models: [
      { id: "grok-4.7", label: "Grok 4.7", note: "xAI's smartest.", price: [2, 6] },
      { id: "grok-4.1-fast", label: "Grok 4.1 Fast", note: "Cheapest." },
    ],
    defaultModel: "grok-4.7",
    extras: "Platform data and your instructions. Web search, code and connectors: not yet (use Claude for those).",
  },
  qwen: {
    id: "qwen",
    label: "Qwen",
    company: "Alibaba Cloud",
    kind: "direct",
    blurb: "Alibaba's Qwen directly (Model Studio, international).",
    why: tk("An inexpensive option; signing up is longer than with the others."),
    cost: tk("New accounts get 1 million free tokens per model for 90 days. After that you pay for what you use."),
    priceUrl: "https://www.alibabacloud.com/help/en/model-studio/model-pricing",
    keyUrl: "https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key",
    keyPlaceholder: "sk-…",
    steps: ["Sign in to Alibaba Cloud Model Studio and accept its terms.", "Pick the Singapore (international) region.", "API Key → Create API key → Copy."],
    models: [
      { id: "qwen3.8-max", label: "Qwen 3.8 Max", note: "Qwen's smartest.", price: [2, 6] },
      { id: "qwen3.7-plus", label: "Qwen 3.7 Plus", note: "Good balance of quality and price.", price: [0.4, 1.6] },
      { id: "qwen3.8-flash", label: "Qwen 3.8 Flash", note: "Fast and cheap.", price: [0.15, 0.47] },
    ],
    defaultModel: "qwen3.8-max",
    extras: "Platform data and your instructions. Web search, code and connectors: not yet (use Claude for those).",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    company: "OpenRouter",
    kind: "aggregator",
    blurb: "One key for hundreds of AIs: Claude, GPT, Gemini, Llama, DeepSeek and more. One bill.",
    why: tk("The easiest way to try different AIs without several accounts."),
    cost: tk("Free: 25+ simpler models, up to 50 requests a day. Paid models: the AI company's own price plus 5.5% when you add money."),
    priceUrl: "https://openrouter.ai/pricing",
    keyUrl: "https://openrouter.ai/keys",
    keyPlaceholder: "sk-or-…",
    steps: ["Sign in to OpenRouter.", "Add credits.", "Create Key → Copy."],
    models: [],
    defaultModel: "",
    extras: "Platform data, your instructions and web search. Code, files and connectors: only with a direct Claude key.",
  },
  vercel: {
    id: "vercel",
    label: "Vercel AI Gateway",
    company: "Vercel",
    kind: "aggregator",
    blurb: "One key for the main AIs: Claude, GPT, Gemini, Grok and others. One bill, provider prices.",
    why: tk("One key for several AIs without a markup."),
    cost: tk("Free: $5 of credit each month for some models. After that: the AI company's own price, no markup."),
    priceUrl: "https://vercel.com/docs/ai-gateway/pricing",
    keyUrl: "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys",
    keyPlaceholder: "Your AI Gateway API key",
    steps: ["Sign in to Vercel.", "Open AI Gateway → API Keys.", "Create key → Copy."],
    models: [],
    defaultModel: "",
    extras: "Platform data and your instructions. Web search, code and connectors: only with a direct Claude key.",
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

/** In which order to offer AIs to connect: the one that is free to begin first, then the best known. */
export const AI_CONNECT_ORDER: ProviderId[] = ["gemini", "anthropic", "openai", "openrouter", "vercel", "deepseek", "xai", "qwen"];

export function isProviderId(v: unknown): v is ProviderId {
  return typeof v === "string" && (PROVIDER_IDS as string[]).includes(v);
}

/** A model id as providers write them ("claude-opus-5-5", "openai/gpt-6.2-sol", "google/gemini-3.8-flash:online"). */
export function isModelId(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9][\w.:/@+-]{0,199}$/.test(v);
}

/** Cheap format check before the key is tried against the provider. */
export function looksLikeKey(provider: ProviderId, key: string): boolean {
  if (/\s/.test(key)) return false;
  if (provider === "anthropic") return /^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(key);
  if (provider === "openrouter") return /^sk-or-[A-Za-z0-9_-]{20,300}$/.test(key);
  if (provider === "openai") return /^sk-[A-Za-z0-9_-]{20,300}$/.test(key) && !key.startsWith("sk-ant-") && !key.startsWith("sk-or-");
  // Google AI Studio now gives "AQ." keys; older ones start with "AIza". Google itself checks the key.
  return /^[A-Za-z0-9_.-]{20,300}$/.test(key);
}

export function keyHint(key: string): string {
  return key.slice(-4);
}
