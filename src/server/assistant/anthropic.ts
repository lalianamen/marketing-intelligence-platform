import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { ToolDef } from "./tools";
import { ASSISTANT_SYSTEM_PROMPT, type AssistantOptions, type ChatEvent, NO_OPTIONS, type ProviderChat } from "./chat";

// Claude, called with the person's OWN key (billed to their Anthropic account).
// The conversation is append-only: every assistant turn goes back exactly as Claude returned it
// (thinking blocks included), and the system prompt and tool list never change, so Claude keeps
// its earlier reasoning and the prompt cache stays warm.

// No cap on how much analysis a question gets: each request works until its time budget, then
// the page continues it. MAX_ROUNDS is only a runaway guard per request.
const MAX_ROUNDS = 60;
const MAX_TOKENS = 32000;
const EFFORT = { normal: "medium", deep: "high", max: "max" } as const;

type Msg = Anthropic.Beta.BetaMessageParam;

export function anthropicTools(tools: ToolDef[]): Anthropic.Beta.BetaTool[] {
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
}

/** Plain-language reason for an API failure (never the key itself). */
export function anthropicErrorText(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "Claude did not accept your key. Connect a new key on this page.";
  if (err instanceof Anthropic.PermissionDeniedError) return "Your Claude key is not allowed to use this model. Pick another model or check your Anthropic account.";
  if (err instanceof Anthropic.RateLimitError) return "Claude says too many requests right now. Wait a minute and ask again.";
  if (err instanceof Anthropic.BadRequestError) return `Claude could not take this request: ${err.message.slice(0, 300)}`;
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach Claude. Please try again.";
  if (err instanceof Anthropic.APIError) return `Claude returned an error (${err.status ?? "unknown"}). Please try again.`;
  return "Something went wrong while asking Claude. Please try again.";
}

const SERVER_TOOL_STATUS: Record<string, string> = {
  web_search: "Searching the web",
  web_fetch: "Reading a web page",
  code_execution: "Running code",
  bash_code_execution: "Running code",
  text_editor_code_execution: "Working on files",
};

/** Request parts that come from the person's own settings (tools, instructions, connectors). */
export function anthropicExtras(model: string, tools: ToolDef[], o: AssistantOptions) {
  const list: Anthropic.Beta.BetaToolUnion[] = anthropicTools(tools);
  if (o.webSearch) list.push({ type: "web_search_20260318", name: "web_search" });
  if (o.webFetch) list.push({ type: "web_fetch_20260318", name: "web_fetch" });
  if (o.codeExecution) list.push({ type: "code_execution_20260521", name: "code_execution" });
  for (const c of o.connectors) list.push({ type: "mcp_toolset", mcp_server_name: c.name });
  const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: "text", text: ASSISTANT_SYSTEM_PROMPT }];
  if (o.instructions.trim()) system.push({ type: "text", text: `The person's own instructions:\n${o.instructions.trim()}` });
  if (o.skills) system.push({ type: "text", text: o.skills });
  if (o.discussion) system.push({ type: "text", text: o.discussion });
  const betas: string[] = [];
  const preserved = model !== "claude-haiku-5-5";
  // Server-side fallback when a safety classifier declines (Opus / Sonnet only).
  if (preserved) betas.push("server-side-fallback-2026-07-01");
  // Settings may change between questions; then earlier thinking is dropped instead of failing.
  if (preserved) betas.push("thinking-binding-controls-2026-08-01");
  if (o.connectors.length) betas.push("mcp-client-2025-11-20");
  return {
    system,
    tools: list,
    ...(betas.length ? { betas } : {}),
    ...(preserved
      ? { fallbacks: "default" as const, thinking: { type: "adaptive" as const, display: "summarized" as const, block_binding: { prefix_mismatch_behavior: "drop_block" as const } } }
      : {}),
    ...(o.connectors.length
      ? { mcp_servers: o.connectors.map((c) => ({ type: "url" as const, name: c.name, url: c.url, ...(c.token ? { authorization_token: c.token } : {}) })) }
      : {}),
  };
}

/** File ids that code execution produced in one assistant message. */
export function outputFileIds(content: unknown): string[] {
  const ids: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.file_id === "string" && typeof o.type === "string" && o.type.endsWith("_output")) ids.push(o.file_id);
      for (const k of Object.keys(o)) if (k !== "file_id") walk(o[k]);
    }
  };
  walk(content);
  return [...new Set(ids)];
}

/** A request can go on after tool results, or after an answer paused while a server tool ran. */
function canContinue(last: Msg | undefined): boolean {
  if (!last) return false;
  if (last.role === "user") return true;
  const blocks = Array.isArray(last.content) ? last.content : [];
  const tail = blocks[blocks.length - 1] as { type?: string } | undefined;
  return tail?.type === "server_tool_use" || tail?.type === "mcp_tool_use";
}

type ClientLike = Pick<Anthropic, "beta"> & { files?: Pick<Anthropic["files"], "retrieveMetadata"> };

export function makeAnthropicChat(client: ClientLike): ProviderChat {
  return async ({ model, history, userContent, depth, deadline, tools, runTool, emit, signal, options }) => {
    const o = options ?? NO_OPTIONS;
    const messages: Msg[] = [...(history as Msg[])];
    const appended: Msg[] = [];
    if (userContent !== null) {
      messages.push({ role: "user", content: userContent });
      appended.push(messages[messages.length - 1]!);
    } else if (!canContinue(messages[messages.length - 1])) {
      return { appended, more: false }; // nothing to continue
    }
    const extras = anthropicExtras(model, tools, o);
    let container = o.container;

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (round > 0 && Date.now() > deadline) {
        emit({ type: "status", text: "Continuing the analysis" });
        return { appended, more: true, container };
      }
      const params = {
        model,
        max_tokens: MAX_TOKENS,
        messages,
        output_config: { effort: EFFORT[depth] },
        cache_control: { type: "ephemeral" as const },
        ...extras,
      };
      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await streamOnce(client, container ? { ...params, container } : params, emit, signal);
      } catch (err) {
        // A workspace from an earlier answer may have expired: go on in a new one.
        if (container && err instanceof Anthropic.BadRequestError && /container/i.test(err.message)) {
          container = null;
          message = await streamOnce(client, params, emit, signal);
        } else throw err;
      }
      if (message.container?.id) container = message.container.id;
      const assistant: Msg = { role: "assistant", content: message.content as Anthropic.Beta.BetaContentBlockParam[] };
      messages.push(assistant);
      appended.push(assistant);
      for (const id of outputFileIds(message.content)) await announceFile(client, id, emit);

      if (message.stop_reason === "refusal") {
        emit({ type: "text", text: "\n\nClaude declined to answer this. Try asking it differently." });
        break;
      }
      if (message.stop_reason === "max_tokens") {
        emit({ type: "text", text: "\n\n(This part of the answer reached its length limit. Ask \"continue\" to get the rest.)" });
        break;
      }
      // Web search, code and connectors run at Anthropic; a long run pauses and goes on as is.
      if (message.stop_reason === "pause_turn") {
        if (round === MAX_ROUNDS - 1) return { appended, more: true, container };
        continue;
      }
      if (message.stop_reason !== "tool_use") break;

      const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      const results = await Promise.all(
        calls.map(async (c): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          const def = tools.find((t) => t.name === c.name);
          emit({ type: "status", text: def?.status ?? "Working" });
          try {
            return { type: "tool_result", tool_use_id: c.id, content: await runTool(c.name, c.input) };
          } catch {
            return { type: "tool_result", tool_use_id: c.id, content: "The platform could not read this data right now.", is_error: true };
          }
        }),
      );
      const toolMsg: Msg = { role: "user", content: results };
      messages.push(toolMsg);
      appended.push(toolMsg);
      if (round === MAX_ROUNDS - 1) return { appended, more: true, container };
    }
    return { appended, more: false, container };
  };
}

async function streamOnce(
  client: ClientLike,
  params: Parameters<ClientLike["beta"]["messages"]["stream"]>[0],
  emit: (ev: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<Anthropic.Beta.BetaMessage> {
  const stream = client.beta.messages.stream(params, { signal });
  stream.on("text", (delta) => emit({ type: "text", text: delta }));
  stream.on("streamEvent", (ev) => {
    if (ev.type === "content_block_delta") {
      const d = ev.delta as { type: string; thinking?: string };
      if (d.type === "thinking_delta" && d.thinking) emit({ type: "thinking", text: d.thinking });
      return;
    }
    if (ev.type !== "content_block_start") return;
    const b = ev.content_block as { type: string; name?: string; server_name?: string };
    if (b.type === "thinking") emit({ type: "status", text: "Thinking" });
    else if (b.type === "server_tool_use") emit({ type: "status", text: SERVER_TOOL_STATUS[b.name ?? ""] ?? "Working" });
    else if (b.type === "mcp_tool_use") emit({ type: "status", text: `Using ${b.server_name ?? "a connector"}` });
  });
  return stream.finalMessage();
}

async function announceFile(client: ClientLike, fileId: string, emit: (ev: ChatEvent) => void) {
  let name = "file";
  let mime = "";
  try {
    const meta = await client.files?.retrieveMetadata(fileId);
    if (meta) {
      name = meta.filename || name;
      mime = meta.mime_type || "";
    }
  } catch {
    // The link still works; only the name is unknown.
  }
  emit({ type: "file", fileId, name, image: /^image\/(png|jpeg|gif|webp)$/.test(mime) });
}

export function anthropicChatForKey(apiKey: string): ProviderChat {
  return makeAnthropicChat(new Anthropic({ apiKey, maxRetries: 2 }));
}

/** Checks a key with a free call (lists one model). */
export async function verifyAnthropicKey(apiKey: string): Promise<"ok" | "invalid" | "unreachable"> {
  try {
    await new Anthropic({ apiKey, maxRetries: 1, timeout: 15_000 }).models.list({ limit: 1 });
    return "ok";
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return "invalid";
    return "unreachable";
  }
}

export type { ChatEvent };
