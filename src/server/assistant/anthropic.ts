import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { ToolDef } from "./tools";
import { ASSISTANT_SYSTEM_PROMPT, type ChatEvent, type ProviderChat } from "./chat";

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

export function makeAnthropicChat(client: Pick<Anthropic, "beta">): ProviderChat {
  return async ({ model, history, userContent, depth, deadline, tools, runTool, emit, signal }) => {
    const messages: Msg[] = [...(history as Msg[])];
    const appended: Msg[] = [];
    if (userContent !== null) {
      messages.push({ role: "user", content: userContent });
      appended.push(messages[messages.length - 1]!);
    } else if (messages[messages.length - 1]?.role !== "user") {
      return { appended, more: false }; // nothing to continue
    }
    // Server-side fallback when a safety classifier declines (Opus / Sonnet only).
    const fallback = model === "claude-haiku-5-5" ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (round > 0 && Date.now() > deadline) {
        emit({ type: "status", text: "Continuing the analysis" });
        return { appended, more: true };
      }
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: MAX_TOKENS,
          system: ASSISTANT_SYSTEM_PROMPT,
          tools: anthropicTools(tools),
          messages,
          output_config: { effort: EFFORT[depth] },
          cache_control: { type: "ephemeral" },
          ...fallback,
        },
        { signal },
      );
      stream.on("text", (delta) => emit({ type: "text", text: delta }));
      stream.on("streamEvent", (ev) => {
        if (ev.type === "content_block_start" && ev.content_block.type === "thinking") emit({ type: "status", text: "Thinking" });
      });
      const message = await stream.finalMessage();
      const assistant: Msg = { role: "assistant", content: message.content as Anthropic.Beta.BetaContentBlockParam[] };
      messages.push(assistant);
      appended.push(assistant);

      if (message.stop_reason === "refusal") {
        emit({ type: "text", text: "\n\nClaude declined to answer this. Try asking it differently." });
        break;
      }
      if (message.stop_reason === "max_tokens") {
        emit({ type: "text", text: "\n\n(This part of the answer reached its length limit. Ask \"continue\" to get the rest.)" });
        break;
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
      if (round === MAX_ROUNDS - 1) return { appended, more: true };
    }
    return { appended, more: false };
  };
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
