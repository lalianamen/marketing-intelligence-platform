// AI providers a person can connect to the Assistant with their own account key.
// Claude comes first; OpenAI, Gemini and others are added here later (and in the server's
// provider adapters), so the page, the key storage and the data tools stay the same.

export type ProviderId = "anthropic";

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
  /** Where the person creates a key (opens in a new tab). */
  keyUrl: string;
  keyPlaceholder: string;
  models: ModelOption[];
  defaultModel: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: {
    id: "anthropic",
    label: "Claude",
    company: "Anthropic",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyPlaceholder: "sk-ant-…",
    models: [
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Smartest. Best for questions across several sources." },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Fast and about half the price of Opus." },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Cheapest. Good for simple questions." },
    ],
    defaultModel: "claude-opus-5-5",
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

export function isProviderId(v: unknown): v is ProviderId {
  return typeof v === "string" && (PROVIDER_IDS as string[]).includes(v);
}

/** The provider a model belongs to, or null for an unknown model id. */
export function providerOfModel(model: string): ProviderId | null {
  for (const p of PROVIDER_IDS) if (PROVIDERS[p].models.some((m) => m.id === model)) return p;
  return null;
}

/** Cheap format check before the key is tried against the provider. */
export function looksLikeKey(provider: ProviderId, key: string): boolean {
  if (provider === "anthropic") return /^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(key);
  return false;
}

export function keyHint(key: string): string {
  return key.slice(-4);
}
