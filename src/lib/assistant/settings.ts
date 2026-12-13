// The person's AI settings, the same for every AI they connect (provider-neutral).
// Shared by the settings page and the server, so both check input the same way.

export interface AiSettings {
  instructions: string;
  webSearch: boolean;
  webFetch: boolean;
  codeExecution: boolean;
}

export const DEFAULT_AI_SETTINGS: AiSettings = { instructions: "", webSearch: false, webFetch: false, codeExecution: false };

export const MAX_INSTRUCTIONS_CHARS = 8000;
export const MAX_CONNECTORS = 10;
export const MAX_CONNECTOR_TOKEN_CHARS = 4000;

/** A connector name the AI sees: lower-case letters, digits and dashes. */
export function connectorName(raw: string): string | null {
  const n = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return /^[a-z0-9-]{1,40}$/.test(n) ? n : null;
}

/** Only public https addresses: the AI provider connects to it from the internet. */
export function connectorUrl(raw: string): string | null {
  const s = raw.trim();
  if (s.length > 500) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  return u.toString();
}
