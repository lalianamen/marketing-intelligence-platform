import { redact } from "../crypto";

// Small HTTP helpers for Ad Studio's platform calls. Every error carries a plain sentence for
// the person and whether trying again later can help; tokens never reach messages or logs.

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type StudioErrorKind = "auth" | "permission" | "rate" | "invalid" | "unavailable" | "not_configured";

export class StudioError extends Error {
  constructor(
    readonly kind: StudioErrorKind,
    message: string,
    /** What to keep of a half-built campaign instead of the last saved step ({}: start anew). */
    readonly state?: Record<string, unknown>,
  ) {
    super(redact(message).slice(0, 480));
    this.name = "StudioError";
  }
  /** Worth another try later (rate limits, outages, timeouts). */
  get retryable(): boolean {
    return this.kind === "rate" || this.kind === "unavailable";
  }
}

export interface HttpOptions {
  method?: string;
  headers?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  body?: BodyInit;
  timeoutMs?: number;
}

/**
 * One request, answer parsed as JSON. `toError` turns a platform's error answer into a
 * StudioError (each platform words its errors differently).
 */
export async function requestJson(
  f: FetchLike,
  url: string,
  opts: HttpOptions,
  toError: (status: number, body: string) => StudioError,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body: BodyInit | undefined = opts.body;
  if (opts.json !== undefined) {
    headers["content-type"] = "application/json; charset=UTF-8";
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(opts.form).toString();
  }
  let res: Response;
  try {
    res = await f(url, { method: opts.method ?? (body ? "POST" : "GET"), headers, body, signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000) });
  } catch (err) {
    throw new StudioError("unavailable", `could not reach the platform (${(err as Error).name})`);
  }
  const text = await res.text();
  if (!res.ok) throw toError(res.status, text);
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new StudioError("unavailable", `unexpected answer (${res.status}, not JSON)`);
  }
}

/** Generic mapping by HTTP status, used when the platform's own error code says nothing more. */
export function errorFromStatus(status: number, message: string): StudioError {
  if (status === 401) return new StudioError("auth", message || "the sign-in expired; connect the account again");
  if (status === 403) return new StudioError("permission", message || "the platform did not allow this");
  if (status === 429) return new StudioError("rate", message || "too many requests; will try again");
  if (status >= 500) return new StudioError("unavailable", message || `the platform is unavailable (${status})`);
  return new StudioError("invalid", message || `the platform rejected the request (${status})`);
}

/** Pulls a readable message out of a JSON error answer, whatever its shape. */
export function errorMessage(body: string): string {
  try {
    const j = JSON.parse(body) as Record<string, unknown>;
    const e = (j.error ?? j) as Record<string, unknown> | string;
    if (typeof e === "string") return e.slice(0, 300);
    const parts = [e.error_user_title, e.error_user_msg, e.message, e.error_description, e.description, j.message]
      .filter((x): x is string => typeof x === "string" && x.length > 0);
    return [...new Set(parts)].join(" — ").slice(0, 300);
  } catch {
    return body.slice(0, 200);
  }
}
