// AI providers a person can connect to the Assistant with their own account key, all used in
// the same window. Two kinds:
//   direct      - one company's AI (Claude, ChatGPT, Gemini), all its own features.
//   aggregator  - one key, many AIs from many companies (OpenRouter, Vercel AI Gateway); simpler
//                 to pay, small markup, and some special features of each AI are not available.
// The page, the key storage, the settings and the data tools are the same for all of them.

export type ProviderId = "anthropic" | "openai" | "gemini" | "deepseek" | "xai" | "qwen" | "openrouter" | "vercel";

export interface ModelOption {
  id: string;
  label: string;
  note: string;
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
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyPlaceholder: "sk-ant-…",
    steps: ["Sign in to the Claude Console.", "Add a payment method under Billing if it asks.", "Create key → Copy."],
    models: [
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Smartest. Best for questions across several sources." },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Fast and about half the price of Opus." },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Cheapest. Good for simple questions." },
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
    keyUrl: "https://platform.openai.com/api-keys",
    keyPlaceholder: "sk-…",
    steps: ["Sign in to the OpenAI Platform (separate from a ChatGPT Plus subscription).", "Add credit under Billing.", "Create new secret key → Copy."],
    models: [
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", note: "OpenAI's smartest." },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", note: "Fast, about a quarter of the price." },
      { id: "gpt-6-luna", label: "GPT-6 Luna", note: "Cheapest. Simple questions." },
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
    keyUrl: "https://aistudio.google.com/apikey",
    keyPlaceholder: "AQ.… or AIza…",
    steps: ["Sign in to Google AI Studio with your Google account.", "Get API key → Create API key.", "Copy it."],
    models: [
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", note: "Fast and smart." },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", note: "Cheapest." },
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
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyPlaceholder: "sk-…",
    steps: ["Sign in to the DeepSeek Platform.", "Top up your balance.", "Create new API key → Copy."],
    models: [
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", note: "DeepSeek's smartest." },
      { id: "deepseek-flash", label: "DeepSeek Flash", note: "Fast and very cheap." },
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
    keyUrl: "https://console.x.ai/team/default/api-keys",
    keyPlaceholder: "xai-…",
    steps: ["Sign in to the xAI Console.", "Add credits under Billing.", "API Keys → Create API key → Copy."],
    models: [
      { id: "grok-4.7", label: "Grok 4.7", note: "xAI's smartest." },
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
    keyUrl: "https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key",
    keyPlaceholder: "sk-…",
    steps: ["Sign in to Alibaba Cloud Model Studio and accept its terms.", "Pick the Singapore (international) region.", "API Key → Create API key → Copy."],
    models: [
      { id: "qwen3.8-max", label: "Qwen 3.8 Max", note: "Qwen's smartest." },
      { id: "qwen3.7-plus", label: "Qwen 3.7 Plus", note: "Good balance of quality and price." },
      { id: "qwen3.8-flash", label: "Qwen 3.8 Flash", note: "Fast and cheap." },
    ],
    defaultModel: "qwen3.8-max",
    extras: "Platform data and your instructions. Web search, code and connectors: not yet (use Claude for those).",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    company: "OpenRouter",
    kind: "aggregator",
    blurb: "One key for hundreds of AIs: Claude, GPT, Gemini, Llama, DeepSeek and more. One bill, about 5% markup.",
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
    keyUrl: "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys",
    keyPlaceholder: "Your AI Gateway API key",
    steps: ["Sign in to Vercel.", "Open AI Gateway → API Keys.", "Create key → Copy."],
    models: [],
    defaultModel: "",
    extras: "Platform data and your instructions. Web search, code and connectors: only with a direct Claude key.",
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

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
