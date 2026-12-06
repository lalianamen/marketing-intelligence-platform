import type { FetchLike } from "../connectors/google";

// Outgoing e-mail through Resend (https://resend.com/docs/api-reference/emails/send-email).
// Configured with RESEND_API_KEY and EMAIL_FROM on the server only; without them nothing is sent.

export interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

export interface EmailConfig {
  resendApiKey: string | undefined;
  from: string | undefined;
}

export function emailConfigured(cfg: EmailConfig): boolean {
  return Boolean(cfg.resendApiKey && cfg.from);
}

export async function sendEmail(cfg: EmailConfig, msg: EmailMessage, fetchImpl?: FetchLike): Promise<{ sent: boolean; error?: string }> {
  if (!emailConfigured(cfg)) return { sent: false, error: "not_configured" };
  if (msg.to.length === 0) return { sent: false, error: "no_recipients" };
  const f = fetchImpl ?? fetch;
  try {
    const res = await f("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.resendApiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: cfg.from, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { sent: false, error: `resend ${res.status}` };
    return { sent: true };
  } catch (err) {
    return { sent: false, error: (err as Error).name };
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
