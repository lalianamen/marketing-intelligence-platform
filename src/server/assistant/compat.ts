import "server-only";
import type { ToolDef } from "./tools";
import { ASSISTANT_SYSTEM_PROMPT, type ChatEvent, NO_OPTIONS, type ProviderChat } from "./chat";
import type { ProviderId } from "../../lib/assistant/providers";

// ChatGPT, Gemini, OpenRouter and Vercel AI Gateway all speak the same "chat completions"
// format, so one adapter serves them all, called with the person's OWN key. The conversation
// is kept exactly as each AI returned it (including any reasoning or signature fields the
// provider adds), so models that need their earlier reasoning back get it.

export type CompatProvider = Exclude<ProviderId, "anthropic">;

export const COMPAT_BASE_URL: Record<CompatProvider, string> = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  openrouter: "https://openrouter.ai/api/v1",
  vercel: "https://ai-gateway.vercel.sh/v1",
  deepseek: "https://api.deepseek.com",
  xai: "https://api.x.ai/v1",
  // Singapore (international) region; Model Studio keys work only in their own region.
  qwen: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
};

const MAX_ROUNDS = 60;
type Effort = "medium" | "high" | "xhigh" | "max";
const EFFORT: Record<CompatProvider, Record<"normal" | "deep" | "max", Effort>> = {
  openai: { normal: "medium", deep: "high", max: "xhigh" },
  gemini: { normal: "medium", deep: "high", max: "high" },
  openrouter: { normal: "medium", deep: "high", max: "high" },
  vercel: { normal: "medium", deep: "high", max: "high" },
  deepseek: { normal: "high", deep: "high", max: "max" },
  xai: { normal: "medium", deep: "high", max: "xhigh" },
  qwen: { normal: "medium", deep: "high", max: "high" },
};

type Json = Record<string, unknown>;
interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  [k: string]: unknown;
}
interface AssistantMsg {
  role: "assistant";
  content: string | null;
  tool_calls?: ToolCall[];
  [k: string]: unknown;
}

export class CompatError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "CompatError";
  }
}

export function compatTools(tools: ToolDef[]) {
  return tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.input_schema } }));
}

/** Plain-language reason for a failure (never the key itself). */
export function compatErrorText(label: string, err: unknown): string {
  if (err instanceof CompatError) {
    if (err.status === 401) return `${label} did not accept your key. Connect a new key on this page.`;
    if (err.status === 402) return `${label} says your balance is empty or a spending limit was reached. Add credit in your ${label} account.`;
    if (err.status === 403) return `Your ${label} key is not allowed to use this model. Pick another model or check your account.`;
    if (err.status === 404) return `${label} does not have this model (or it was renamed). Pick another model.`;
    if (err.status === 429 && /quota|billing|credit|balance|insufficient/i.test(err.message)) {
      return `${label}: your account has no credit left or reached its spending limit. Add credit or raise the limit in your ${label} account (billing page), then ask again.`;
    }
    if (err.status === 429) return `${label} says too many requests right now. Wait a minute and ask again. (On a free plan the daily limit may be used up.)`;
    if (err.status === 400) return `${label} could not take this request: ${err.message.slice(0, 300)}`;
    return `${label} returned an error (${err.status}). Please try again.`;
  }
  if (err instanceof Error && err.name === "AbortError") return "Stopped.";
  return `Could not reach ${label}. Please try again.`;
}

/** Merges one streamed delta into the message, keeping every field the provider sends. */
export function mergeDelta(msg: AssistantMsg, delta: Json): { text: string; thinking: boolean; thinkingText: string } {
  let text = "";
  let thinking = false;
  let thinkingText = "";
  for (const [k, v] of Object.entries(delta)) {
    if (v === null || v === undefined || k === "role") continue;
    if (k === "content" && typeof v === "string") {
      msg.content = (msg.content ?? "") + v;
      text += v;
    } else if (k === "tool_calls" && Array.isArray(v)) {
      msg.tool_calls ??= [];
      for (const raw of v as Json[]) {
        const idx = typeof raw.index === "number" ? raw.index : raw.id ? msg.tool_calls.findIndex((c) => c.id === raw.id) : msg.tool_calls.length - 1;
        let call = idx >= 0 ? msg.tool_calls[idx] : undefined;
        if (!call) {
          call = { id: "", type: "function", function: { name: "", arguments: "" } };
          if (typeof raw.index === "number") msg.tool_calls[raw.index] = call;
          else msg.tool_calls.push(call);
        }
        for (const [ck, cv] of Object.entries(raw)) {
          if (ck === "index" || cv === null || cv === undefined) continue;
          if (ck === "function" && typeof cv === "object") {
            const f = cv as { name?: string; arguments?: string };
            if (f.name) call.function.name += f.name;
            if (f.arguments) call.function.arguments += f.arguments;
          } else if (ck === "id" && typeof cv === "string") call.id = cv;
          else if (ck !== "type") call[ck] = cv;
        }
      }
    } else if (typeof v === "string") {
      // reasoning text and similar provider fields
      msg[k] = ((msg[k] as string | undefined) ?? "") + v;
      if (/reason|think/i.test(k)) {
        thinking = true;
        thinkingText += v;
      }
    } else if (Array.isArray(v)) {
      msg[k] = mergeItems((msg[k] as Json[] | undefined) ?? [], v as Json[]);
      if (/reason|think/i.test(k)) {
        thinking = true;
        // Reasoning that some providers send both as text and as details is shown once (from the text).
        if (typeof delta.reasoning !== "string") for (const it of v as Json[]) if (typeof it.text === "string") thinkingText += it.text;
      }
    } else msg[k] = v;
  }
  return { text, thinking, thinkingText };
}

/** Streamed list items (e.g. OpenRouter reasoning_details) come in pieces with an index: join them. */
function mergeItems(list: Json[], items: Json[]): Json[] {
  const out = [...list];
  for (const it of items) {
    const idx = typeof it.index === "number" ? out.findIndex((x) => x.index === it.index) : -1;
    if (idx < 0) {
      out.push({ ...it });
      continue;
    }
    const cur = { ...out[idx]! };
    for (const [k, v] of Object.entries(it)) {
      if (v === null || v === undefined) continue;
      cur[k] = (k === "text" || k === "summary" || k === "data") && typeof v === "string" && typeof cur[k] === "string" ? (cur[k] as string) + v : v;
    }
    out[idx] = cur;
  }
  return out;
}

/** Reads a server-sent-events body into JSON chunks. */
async function* sseChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Json> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue; // comments / keep-alives
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        yield JSON.parse(data) as Json;
      } catch {
        // ignore a broken line
      }
    }
  }
}

export function makeCompatChat(provider: CompatProvider, apiKey: string, fetchImpl: typeof fetch = fetch): ProviderChat {
  const base = COMPAT_BASE_URL[provider];
  return async ({ model, history, userContent, depth, deadline, tools, runTool, emit, signal, options }) => {
    const o = options ?? NO_OPTIONS;
    const messages: Json[] = [...(history as Json[])];
    const appended: Json[] = [];
    if (userContent !== null) {
      messages.push({ role: "user", content: userContent });
      appended.push(messages[messages.length - 1]!);
    } else if (!["tool", "user"].includes(String((messages[messages.length - 1] as { role?: string } | undefined)?.role))) {
      return { appended, more: false };
    }
    let system = o.instructions.trim() ? `${ASSISTANT_SYSTEM_PROMPT}\n\nThe person's own instructions:\n${o.instructions.trim()}` : ASSISTANT_SYSTEM_PROMPT;
    if (o.skills) system += `\n\n${o.skills}`;
    if (o.discussion) system += `\n\n${o.discussion}`;
    const extra: Json = {};
    const effort = EFFORT[provider][depth];
    if (provider === "openai") Object.assign(extra, { reasoning_effort: effort, max_completion_tokens: 32000 });
    if (provider === "gemini" || provider === "xai") extra.reasoning_effort = effort;
    if (provider === "deepseek") Object.assign(extra, { thinking: { type: "enabled" }, reasoning_effort: effort });
    if (provider === "qwen") extra.enable_thinking = true;
    if (provider === "openrouter") {
      extra.reasoning = { effort };
      if (o.webSearch) extra.plugins = [{ id: "web" }];
    }
    let reasoningAllowed = true;

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (round > 0 && Date.now() > deadline) {
        emit({ type: "status", text: "Continuing the analysis" });
        return { appended, more: true };
      }
      const send = async (withReasoning: boolean) => {
        const body: Json = { model, stream: true, messages: [{ role: "system", content: system }, ...messages], tools: compatTools(tools), ...extra };
        if (!withReasoning) {
          delete body.reasoning_effort;
          delete body.reasoning;
          delete body.thinking;
          delete body.enable_thinking;
        }
        const res = await fetchImpl(`${base}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
            ...(provider === "openrouter" ? { "x-title": "Marketing Intelligence Platform" } : {}),
          },
          body: JSON.stringify(body),
          signal,
        });
        if (!res.ok || !res.body) {
          const j = (await res.json().catch(() => null)) as { error?: { message?: string } | string } | null;
          const m = typeof j?.error === "string" ? j.error : (j?.error?.message ?? res.statusText);
          throw new CompatError(res.status, String(m || "error"));
        }
        return res.body;
      };
      let body: ReadableStream<Uint8Array>;
      try {
        body = await send(reasoningAllowed);
      } catch (err) {
        // Some models do not take a thinking-depth setting: ask again without it.
        if (reasoningAllowed && err instanceof CompatError && err.status === 400 && /reason|effort|think/i.test(err.message)) {
          reasoningAllowed = false;
          body = await send(false);
        } else throw err;
      }

      const msg: AssistantMsg = { role: "assistant", content: null };
      let finish = "";
      let saidThinking = false;
      for await (const chunk of sseChunks(body)) {
        if (chunk.error) throw new CompatError(502, String((chunk.error as { message?: string }).message ?? "error"));
        const choice = (chunk.choices as Json[] | undefined)?.[0];
        if (!choice) continue;
        if (choice.delta) {
          const { text, thinking, thinkingText } = mergeDelta(msg, choice.delta as Json);
          if (text) emit({ type: "text", text });
          if (thinkingText) emit({ type: "thinking", text: thinkingText });
          if (thinking && !saidThinking) {
            saidThinking = true;
            emit({ type: "status", text: "Thinking" });
          }
        }
        if (typeof choice.finish_reason === "string") finish = choice.finish_reason;
      }
      if (msg.tool_calls) msg.tool_calls = msg.tool_calls.filter(Boolean);
      if (msg.tool_calls?.length === 0) delete msg.tool_calls;
      messages.push(msg);
      appended.push(msg);

      if (finish === "content_filter") {
        emit({ type: "text", text: "\n\nThe AI declined to answer this. Try asking it differently." });
        break;
      }
      if (finish === "length") {
        emit({ type: "text", text: "\n\n(This part of the answer reached its length limit. Ask \"continue\" to get the rest.)" });
        break;
      }
      const calls = msg.tool_calls ?? [];
      if (calls.length === 0) break;

      const results = await Promise.all(
        calls.map(async (c): Promise<Json> => {
          const def = tools.find((t) => t.name === c.function.name);
          emit({ type: "status", text: def?.status ?? "Working" });
          let input: unknown = {};
          try {
            input = c.function.arguments ? JSON.parse(c.function.arguments) : {};
          } catch {
            return { role: "tool", tool_call_id: c.id, content: JSON.stringify({ error: "The tool input was not valid JSON. Try again." }) };
          }
          try {
            return { role: "tool", tool_call_id: c.id, content: await runTool(c.function.name, input) };
          } catch {
            return { role: "tool", tool_call_id: c.id, content: JSON.stringify({ error: "The platform could not read this data right now." }) };
          }
        }),
      );
      for (const r of results) {
        messages.push(r);
        appended.push(r);
      }
      if (round === MAX_ROUNDS - 1) return { appended, more: true };
    }
    return { appended, more: false };
  };
}

/**
 * ChatGPT through OpenAI's Responses API: its newest models take tools together with a thinking
 * depth only there. Stateless: every item OpenAI returns (reasoning included, encrypted) goes
 * back as is, so the model keeps its earlier reasoning within a turn.
 */
export function makeOpenAIResponsesChat(apiKey: string, fetchImpl: typeof fetch = fetch): ProviderChat {
  return async ({ model, history, userContent, depth, deadline, tools, runTool, emit, signal, options }) => {
    const o = options ?? NO_OPTIONS;
    const input: Json[] = [...(history as Json[])];
    const appended: Json[] = [];
    if (userContent !== null) {
      input.push({ role: "user", content: userContent });
      appended.push(input[input.length - 1]!);
    } else {
      const last = input[input.length - 1] as { role?: string; type?: string } | undefined;
      if (!last || !(last.role === "user" || last.type === "function_call_output")) return { appended, more: false };
    }
    let instructions = o.instructions.trim() ? `${ASSISTANT_SYSTEM_PROMPT}\n\nThe person's own instructions:\n${o.instructions.trim()}` : ASSISTANT_SYSTEM_PROMPT;
    if (o.skills) instructions += `\n\n${o.skills}`;
    if (o.discussion) instructions += `\n\n${o.discussion}`;
    const toolDefs = tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.input_schema, strict: false }));
    // Dropped one by one if a model refuses them.
    let reasoning: Json | null = { effort: EFFORT.openai[depth], summary: "auto" };

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (round > 0 && Date.now() > deadline) {
        emit({ type: "status", text: "Continuing the analysis" });
        return { appended, more: true };
      }
      const send = async () => {
        const body: Json = { model, instructions, input, tools: toolDefs, stream: true, store: false, include: ["reasoning.encrypted_content"], max_output_tokens: 32000 };
        if (reasoning) body.reasoning = reasoning;
        const res = await fetchImpl(`${COMPAT_BASE_URL.openai}/responses`, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify(body),
          signal,
        });
        if (!res.ok || !res.body) {
          const j = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
          throw new CompatError(res.status, `${j?.error?.message ?? res.statusText}${j?.error?.code ? ` (${j.error.code})` : ""}`);
        }
        return res.body;
      };
      let body: ReadableStream<Uint8Array> | null = null;
      for (let attempt = 0; !body; attempt++) {
        try {
          body = await send();
        } catch (err) {
          if (attempt < 2 && reasoning && err instanceof CompatError && err.status === 400 && /summary|reasoning|effort/i.test(err.message)) {
            reasoning = reasoning.summary ? { effort: reasoning.effort } : null;
          } else throw err;
        }
      }

      let response: Json | null = null;
      let saidThinking = false;
      for await (const ev of sseChunks(body)) {
        const type = String(ev.type ?? "");
        if (type === "response.output_text.delta" && typeof ev.delta === "string") emit({ type: "text", text: ev.delta });
        else if (/reasoning.*\.delta$/.test(type) && typeof ev.delta === "string") {
          if (!saidThinking) {
            saidThinking = true;
            emit({ type: "status", text: "Thinking" });
          }
          emit({ type: "thinking", text: ev.delta });
        } else if (type === "response.completed" || type === "response.incomplete" || type === "response.failed") response = ev.response as Json;
        else if (type === "error") throw new CompatError(502, String(ev.message ?? (ev.error as Json | undefined)?.message ?? "error"));
      }
      if (!response) throw new CompatError(502, "The answer was cut off.");
      if (response.status === "failed") throw new CompatError(502, String((response.error as Json | undefined)?.message ?? "failed"));
      const output = (response.output as Json[] | undefined) ?? [];
      for (const item of output) {
        input.push(item);
        appended.push(item);
      }
      if (response.status === "incomplete") {
        const reason = String((response.incomplete_details as Json | undefined)?.reason ?? "");
        emit({ type: "text", text: reason === "content_filter" ? "\n\nThe AI declined to answer this. Try asking it differently." : "\n\n(This part of the answer reached its length limit. Ask \"continue\" to get the rest.)" });
        break;
      }
      const calls = output.filter((i) => i.type === "function_call") as { call_id: string; name: string; arguments?: string }[];
      if (calls.length === 0) break;
      const results = await Promise.all(
        calls.map(async (c): Promise<Json> => {
          const def = tools.find((t) => t.name === c.name);
          emit({ type: "status", text: def?.status ?? "Working" });
          let args: unknown = {};
          try {
            args = c.arguments ? JSON.parse(c.arguments) : {};
          } catch {
            return { type: "function_call_output", call_id: c.call_id, output: JSON.stringify({ error: "The tool input was not valid JSON. Try again." }) };
          }
          try {
            return { type: "function_call_output", call_id: c.call_id, output: await runTool(c.name, args) };
          } catch {
            return { type: "function_call_output", call_id: c.call_id, output: JSON.stringify({ error: "The platform could not read this data right now." }) };
          }
        }),
      );
      for (const r of results) {
        input.push(r);
        appended.push(r);
      }
      if (round === MAX_ROUNDS - 1) return { appended, more: true };
    }
    return { appended, more: false };
  };
}

export type { ChatEvent };
