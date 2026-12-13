import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isModelId, looksLikeKey, PROVIDERS } from "@/lib/assistant/providers";
import { compatErrorText, CompatError, makeCompatChat, makeOpenAIResponsesChat, mergeDelta } from "@/server/assistant/compat";
import { listModels, pickDefaultModel, verifyKey } from "@/server/assistant/keys";
import { discussionPrompt, parseTranscript, transcriptMessages } from "@/server/assistant/transcript";
import { makeAnthropicChat, outputFileIds } from "@/server/assistant/anthropic";
import { ASSISTANT_SYSTEM_PROMPT, firstUserContent, NO_OPTIONS, type ChatEvent } from "@/server/assistant/chat";
import { connectorName, connectorUrl } from "@/lib/assistant/settings";
import { runTool, TOOLS } from "@/server/assistant/tools";
import type { Queryable } from "@/server/db";

const USER = "11111111-1111-4111-8111-111111111111";
const COMPANY = "22222222-2222-4222-8222-222222222222";

describe("Assistant providers", () => {
  it("model ids are checked by shape; every provider has its key page and steps", () => {
    expect(isModelId("claude-opus-5-5")).toBe(true);
    expect(isModelId("openai/gpt-6.2-sol")).toBe(true);
    expect(isModelId("google/gemini-3.8-flash:online")).toBe(true);
    expect(isModelId("../etc")).toBe(false);
    expect(isModelId("a b")).toBe(false);
    for (const p of Object.values(PROVIDERS)) {
      expect(p.keyUrl.startsWith("https://")).toBe(true);
      expect(p.steps.length).toBeGreaterThan(0);
      if (p.defaultModel) expect(p.models.map((m) => m.id)).toContain(p.defaultModel);
    }
  });

  it("checks the key format before asking Anthropic", () => {
    expect(looksLikeKey("anthropic", "sk-ant-" + "x".repeat(40))).toBe(true);
    expect(looksLikeKey("anthropic", "sk-proj-abc")).toBe(false);
    expect(looksLikeKey("anthropic", "sk-ant-short")).toBe(false);
    expect(looksLikeKey("anthropic", "sk-ant-" + "x".repeat(40) + " ")).toBe(false);
    expect(looksLikeKey("openai", "sk-proj-" + "x".repeat(40))).toBe(true);
    expect(looksLikeKey("openai", "sk-ant-" + "x".repeat(40))).toBe(false);
    expect(looksLikeKey("openrouter", "sk-or-v1-" + "x".repeat(40))).toBe(true);
    expect(looksLikeKey("openrouter", "sk-proj-" + "x".repeat(40))).toBe(false);
    expect(looksLikeKey("gemini", "AIza" + "x".repeat(35))).toBe(true);
    expect(looksLikeKey("gemini", "AQ.Ab8RN6" + "x".repeat(40))).toBe(true);
    expect(looksLikeKey("gemini", "short")).toBe(false);
    expect(looksLikeKey("gemini", "AQ.Ab8 RN6" + "x".repeat(40))).toBe(false);
    expect(looksLikeKey("deepseek", "sk-" + "a1".repeat(16))).toBe(true);
    expect(looksLikeKey("xai", "xai-" + "x".repeat(60))).toBe(true);
    expect(looksLikeKey("qwen", "sk-" + "e".repeat(32))).toBe(true);
    expect(looksLikeKey("vercel", "x".repeat(30))).toBe(true);
  });
});

describe("First message", () => {
  it("puts the company facts and today's date before the question (not in the system prompt)", () => {
    const text = firstUserContent({ name: "LICENA", website: "licena.us", timezone: "America/Los_Angeles", business_type: "digital_product" }, "2026-12-13", "How are sales?");
    expect(text).toContain("Company: LICENA");
    expect(text).toContain("Today: 2026-12-13");
    expect(text.endsWith("Question: How are sales?")).toBe(true);
    expect(ASSISTANT_SYSTEM_PROMPT).not.toContain("2026");
  });
});

/** A fake Anthropic client: each call to stream() returns the next scripted message. */
function fakeClient(script: { content: unknown[]; stop_reason: string }[]) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        stream: (params: Record<string, unknown>) => {
          calls.push(JSON.parse(JSON.stringify(params)));
          const msg = script.shift()!;
          const handlers: Record<string, ((x: unknown) => void)[]> = {};
          return {
            on(ev: string, fn: (x: unknown) => void) {
              (handlers[ev] ??= []).push(fn);
              return this;
            },
            async finalMessage() {
              for (const b of msg.content as { type: string; text?: string }[]) if (b.type === "text") for (const fn of handlers.text ?? []) fn(b.text);
              return msg;
            },
          };
        },
      },
    },
  };
  return { client: client as never, calls };
}

describe("Claude chat loop", () => {
  it("runs the data tools Claude asks for, sends results back in one message, and returns the turn append-only", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig-1" };
    const { client, calls } = fakeClient([
      {
        stop_reason: "tool_use",
        content: [thinking, { type: "tool_use", id: "t1", name: "list_metrics", input: {} }, { type: "tool_use", id: "t2", name: "get_data_status", input: {} }],
      },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Visits went up 10%." }] },
    ]);
    const events: ChatEvent[] = [];
    const runToolFn = vi.fn(async (name: string) => JSON.stringify({ tool: name }));
    const earlier = [
      { role: "user", content: "Q1" },
      { role: "assistant", content: [{ type: "text", text: "A1" }] },
    ];
    const { appended } = await makeAnthropicChat(client)({
      model: "claude-opus-5-5",
      history: earlier,
      userContent: "Q2",
      tools: TOOLS, depth: "normal", deadline: Date.now() + 60_000,
      runTool: runToolFn,
      emit: (e) => events.push(e),
    });

    expect(runToolFn).toHaveBeenCalledTimes(2);
    expect(appended).toHaveLength(4);
    expect(appended[0]).toEqual({ role: "user", content: "Q2" });
    // The assistant turn goes back exactly as returned, thinking block included.
    expect((appended[1] as { content: unknown[] }).content[0]).toEqual(thinking);
    const toolResults = (appended[2] as { content: { type: string; tool_use_id: string }[] }).content;
    expect(toolResults.map((r) => [r.type, r.tool_use_id])).toEqual([["tool_result", "t1"], ["tool_result", "t2"]]);
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("")).toBe("Visits went up 10%.");

    // Same system prompt and tools on every request; earlier history is a byte-identical prefix.
    expect(calls).toHaveLength(2);
    expect(calls[0]!.system).toEqual([{ type: "text", text: ASSISTANT_SYSTEM_PROMPT }]);
    expect(JSON.stringify(calls[1]!.tools)).toBe(JSON.stringify(calls[0]!.tools));
    const second = calls[1]!.messages as unknown[];
    expect(second.slice(0, 2)).toEqual(earlier);
    expect(second.slice(2)).toEqual(JSON.parse(JSON.stringify(appended.slice(0, 3))));
    expect(calls[0]!.fallbacks).toBe("default");
  });

  it("no refusal fallback on Haiku; a refusal stops the turn with a plain note", async () => {
    const { client, calls } = fakeClient([{ stop_reason: "refusal", content: [] }]);
    const events: ChatEvent[] = [];
    await makeAnthropicChat(client)({ model: "claude-haiku-5-5", history: [], userContent: "Q", tools: TOOLS, depth: "normal", deadline: Date.now() + 60_000, runTool: vi.fn(), emit: (e) => events.push(e) });
    expect(calls[0]!.fallbacks).toBeUndefined();
    expect(JSON.stringify(events)).toContain("declined");
  });

  it("a failing tool comes back to Claude as an error result instead of breaking the answer", async () => {
    const { client } = fakeClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "get_metrics", input: { metrics: ["ga4.sessions"] } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Could not read." }] },
    ]);
    const { appended } = await makeAnthropicChat(client)({
      model: "claude-sonnet-5-5",
      history: [],
      userContent: "Q",
      tools: TOOLS, depth: "normal", deadline: Date.now() + 60_000,
      runTool: async () => {
        throw new Error("warehouse down");
      },
      emit: () => {},
    });
    const result = (appended[2] as { content: { is_error?: boolean; content: string }[] }).content[0]!;
    expect(result.is_error).toBe(true);
    expect(result.content).not.toContain("warehouse down");
  });
});

describe("Long analyses", () => {
  it("stops between steps when its time is up, says more: true, and a continue request goes on from there", async () => {
    const { client, calls } = fakeClient([
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "list_metrics", input: {} }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Full plan." }] },
    ]);
    const chat = makeAnthropicChat(client);
    const runToolFn = async () => "{}";
    // Time already up: the first step runs, then the request hands over.
    const first = await chat({ model: "claude-opus-5-5", history: [], userContent: "Analyze everything", depth: "deep", deadline: Date.now() - 1, tools: TOOLS, runTool: runToolFn, emit: () => {} });
    expect(first.more).toBe(true);
    expect(first.appended).toHaveLength(3); // question, assistant tool call, tool results
    expect((calls[0]!.output_config as { effort: string }).effort).toBe("high");
    // Continue: no new question, the history ends with the tool results.
    const second = await chat({ model: "claude-opus-5-5", history: first.appended, userContent: null, depth: "deep", deadline: Date.now() + 60_000, tools: TOOLS, runTool: runToolFn, emit: () => {} });
    expect(second.more).toBe(false);
    expect(second.appended).toEqual([{ role: "assistant", content: [{ type: "text", text: "Full plan." }] }]);
    expect(calls[1]!.messages).toEqual(JSON.parse(JSON.stringify(first.appended)));
  });

  it("continue with nothing pending does nothing; 'max' depth asks for maximum effort", async () => {
    const { client, calls } = fakeClient([{ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }]);
    const chat = makeAnthropicChat(client);
    const none = await chat({ model: "claude-opus-5-5", history: [{ role: "user", content: "Q" }, { role: "assistant", content: [{ type: "text", text: "A" }] }], userContent: null, depth: "normal", deadline: Date.now() + 1000, tools: TOOLS, runTool: async () => "{}", emit: () => {} });
    expect(none).toMatchObject({ appended: [], more: false });
    await chat({ model: "claude-opus-5-5", history: [], userContent: "Q", depth: "max", deadline: Date.now() + 1000, tools: TOOLS, runTool: async () => "{}", emit: () => {} });
    expect((calls[0]!.output_config as { effort: string }).effort).toBe("max");
  });
});

/** Database stand-in for the access check only. */
function accessDb(role: "owner" | null): Queryable {
  return {
    query: (async (sql: string) => {
      if (sql.includes("ws_role")) return { rows: role ? [{ status: "active", ws_role: role, c_role: null }] : [] };
      if (sql.includes("select workspace_id")) return { rows: [{ workspace_id: "ws" }] };
      throw new Error("unexpected query: " + sql);
    }) as never,
  } as unknown as Queryable;
}

describe("Assistant data tools", () => {
  const ctx = (role: "owner" | null) => ({
    db: accessDb(role),
    getWarehouse: async () => {
      throw new Error("not used");
    },
    userId: USER,
    company: { id: COMPANY, name: "Test", timezone: "America/Los_Angeles", website: null },
  });

  it("every tool has a strict object schema and a status line", () => {
    for (const t of TOOLS) {
      expect(t.input_schema.type).toBe("object");
      expect(t.input_schema.additionalProperties).toBe(false);
      expect(t.status.length).toBeGreaterThan(3);
    }
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });

  it("checks access to the company on every call", async () => {
    await expect(runTool(ctx(null), "list_metrics", {})).rejects.toThrow();
  });

  it("returns fixable mistakes to the AI as { error } (bad formula, too many metrics, unknown tool)", async () => {
    expect(JSON.parse(await runTool(ctx("owner"), "get_metrics", { metrics: ["ga4.sessions +* 2"] })).error).toMatch(/not a metric id/);
    expect(JSON.parse(await runTool(ctx("owner"), "get_metrics", { metrics: [] })).error).toMatch(/1 to 12/);
    expect(JSON.parse(await runTool(ctx("owner"), "get_metrics", { metrics: "abcdefghijklm".split("") })).error).toMatch(/At most/);
    expect(JSON.parse(await runTool(ctx("owner"), "drop_tables", {})).error).toMatch(/Unknown tool/);
  });
});

import { defaultVoiceLanguage, joinDictation, VOICE_LANGUAGES } from "@/lib/assistant/voice";

describe("Voice input", () => {
  it("offers Russian, English and Armenian; picks the browser's language when it is one of them", () => {
    expect(VOICE_LANGUAGES.map((l) => l.code)).toEqual(["ru-RU", "en-US", "hy-AM"]);
    expect(defaultVoiceLanguage(["hy", "en-US"])).toBe("hy-AM");
    expect(defaultVoiceLanguage(["ru-RU"])).toBe("ru-RU");
    expect(defaultVoiceLanguage(["de-DE", "en-GB"])).toBe("en-US");
    expect(defaultVoiceLanguage(["fr-FR"])).toBe("en-US");
  });

  it("adds what was said after what was typed", () => {
    expect(joinDictation("Compare ", " sales in November", " and Oct")).toBe("Compare sales in November and Oct");
    expect(joinDictation("", "Сколько продаж", "")).toBe("Сколько продаж");
  });
});

describe("AI settings (kept on the platform)", () => {
  const base = { history: [], userContent: "Q", tools: TOOLS, depth: "normal" as const, runTool: vi.fn(), emit: () => {} };

  it("turns the person's settings into Claude tools, instructions and connectors", async () => {
    const { client, calls } = fakeClient([{ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }]);
    await makeAnthropicChat(client)({
      ...base,
      model: "claude-opus-5-5",
      deadline: Date.now() + 60_000,
      options: {
        instructions: "Answer in Russian.",
        webSearch: true,
        webFetch: true,
        codeExecution: true,
        connectors: [{ name: "my-crm", url: "https://crm.example.com/mcp", token: "tok-1" }, { name: "open", url: "https://open.example.com/mcp", token: null }],
        container: null,
      },
    });
    const c = calls[0]!;
    const types = (c.tools as { type?: string; name?: string; mcp_server_name?: string }[]).map((t) => t.type ?? t.name);
    expect(types).toEqual(expect.arrayContaining(["web_search_20260318", "web_fetch_20260318", "code_execution_20260521", "mcp_toolset"]));
    expect((c.tools as { mcp_server_name?: string }[]).filter((t) => t.mcp_server_name).map((t) => t.mcp_server_name)).toEqual(["my-crm", "open"]);
    expect(c.mcp_servers).toEqual([
      { type: "url", name: "my-crm", url: "https://crm.example.com/mcp", authorization_token: "tok-1" },
      { type: "url", name: "open", url: "https://open.example.com/mcp" },
    ]);
    expect(c.betas).toEqual(expect.arrayContaining(["mcp-client-2025-11-20", "thinking-binding-controls-2026-08-01", "server-side-fallback-2026-07-01"]));
    expect(c.system).toEqual([{ type: "text", text: ASSISTANT_SYSTEM_PROMPT }, { type: "text", text: "The person's own instructions:\nAnswer in Russian." }]);
    expect(c.thinking).toEqual({ type: "adaptive", display: "summarized", block_binding: { prefix_mismatch_behavior: "drop_block" } });
  });

  it("with nothing turned on, sends only the platform tools and no connector beta", async () => {
    const { client, calls } = fakeClient([{ stop_reason: "end_turn", content: [] }]);
    await makeAnthropicChat(client)({ ...base, model: "claude-haiku-5-5", deadline: Date.now() + 60_000, options: NO_OPTIONS });
    expect((calls[0]!.tools as unknown[]).length).toBe(TOOLS.length);
    expect(calls[0]!.mcp_servers).toBeUndefined();
    expect(calls[0]!.betas).toBeUndefined();
    expect(calls[0]!.thinking).toBeUndefined();
  });

  it("a paused turn (web search / code running long) goes on without an extra user message, in the same code workspace", async () => {
    const paused = { stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: { query: "x" } }], container: { id: "cont_1" } };
    const { client, calls } = fakeClient([paused as never, { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] }]);
    const r = await makeAnthropicChat(client)({ ...base, model: "claude-sonnet-5-5", deadline: Date.now() + 60_000, options: { ...NO_OPTIONS, webSearch: true } });
    expect(calls).toHaveLength(2);
    const second = calls[1]!.messages as { role: string }[];
    expect(second[second.length - 1]!.role).toBe("assistant");
    expect(calls[1]!.container).toBe("cont_1");
    expect(r.container).toBe("cont_1");
    expect(r.more).toBe(false);
  });

  it("continuing after a pause picks up from the paused answer", async () => {
    const { client, calls } = fakeClient([{ stop_reason: "end_turn", content: [{ type: "text", text: "Rest." }] }]);
    const history = [{ role: "user", content: "Q" }, { role: "assistant", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: {} }] }];
    const r = await makeAnthropicChat(client)({ ...base, history, userContent: null, model: "claude-opus-5-5", deadline: Date.now() + 60_000, options: { ...NO_OPTIONS, container: "cont_9" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.messages).toEqual(history);
    expect(calls[0]!.container).toBe("cont_9");
    expect(r.appended).toHaveLength(1);
  });

  it("announces charts and files made by code, with their names", async () => {
    const content = [
      { type: "text", text: "Here is the chart." },
      { type: "bash_code_execution_tool_result", tool_use_id: "s1", content: { type: "bash_code_execution_result", stdout: "", stderr: "", return_code: 0, content: [{ type: "bash_code_execution_output", file_id: "file_abc" }] } },
    ];
    expect(outputFileIds(content)).toEqual(["file_abc"]);
    const { client } = fakeClient([{ stop_reason: "end_turn", content }]);
    const withFiles = Object.assign(client as object, { files: { retrieveMetadata: async () => ({ filename: "sales.png", mime_type: "image/png" }) } });
    const events: ChatEvent[] = [];
    await makeAnthropicChat(withFiles as never)({ ...base, model: "claude-opus-5-5", deadline: Date.now() + 60_000, emit: (e) => events.push(e), options: { ...NO_OPTIONS, codeExecution: true } });
    expect(events).toContainEqual({ type: "file", fileId: "file_abc", name: "sales.png", image: true });
  });

  it("checks connector names and addresses", () => {
    expect(connectorName("My CRM")).toBe("my-crm");
    expect(connectorName("bad/name")).toBeNull();
    expect(connectorUrl("https://mcp.example.com/sse")).toBe("https://mcp.example.com/sse");
    expect(connectorUrl("http://mcp.example.com")).toBeNull();
    expect(connectorUrl("https://localhost/mcp")).toBeNull();
    expect(connectorUrl("https://10.0.0.1/mcp")).toBeNull();
    expect(connectorUrl("https://user:pw@mcp.example.com")).toBeNull();
    expect(connectorUrl("not a url")).toBeNull();
  });
});

/** A fake chat-completions server: each request gets the next scripted list of SSE chunks. */
function fakeFetch(script: (Record<string, unknown>[] | { status: number; error: string })[]) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const next = script.shift()!;
    if (!Array.isArray(next)) return new Response(JSON.stringify({ error: { message: next.error } }), { status: next.status });
    const text = ": keep-alive\n\n" + next.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason: finish }] });

describe("ChatGPT / Gemini / OpenRouter / Vercel AI Gateway chat loop", () => {
  const base = { history: [], tools: TOOLS, depth: "normal" as const, emit: () => {} };

  it("DeepSeek, Grok and Qwen: own addresses and thinking fields; DeepSeek reasoning_content goes back with its tool call", async () => {
    const run = async (provider: "deepseek" | "xai" | "qwen", depth: "normal" | "max", script: Parameters<typeof fakeFetch>[0]) => {
      const { fn, calls } = fakeFetch(script);
      const r = await makeCompatChat(provider, "k", fn)({ ...base, depth, model: "m", userContent: "Q", deadline: Date.now() + 60_000, runTool: vi.fn(async () => "{}"), options: NO_OPTIONS });
      return { calls, r };
    };
    const ds = await run("deepseek", "max", [
      [chunk({ role: "assistant", reasoning_content: "Check data." }), chunk({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "list_metrics", arguments: "{}" } }] }, "tool_calls")],
      [chunk({ content: "Done." }, "stop")],
    ]);
    expect(ds.calls[0]!.url).toBe("https://api.deepseek.com/chat/completions");
    expect(ds.calls[0]!.body.thinking).toEqual({ type: "enabled" });
    expect(ds.calls[0]!.body.reasoning_effort).toBe("max");
    expect((ds.calls[1]!.body.messages as { reasoning_content?: string }[])[2]!.reasoning_content).toBe("Check data.");
    const x = await run("xai", "max", [[chunk({ content: "ok" }, "stop")]]);
    expect(x.calls[0]!.url).toBe("https://api.x.ai/v1/chat/completions");
    expect(x.calls[0]!.body.reasoning_effort).toBe("xhigh");
    const q = await run("qwen", "normal", [{ status: 400, error: "enable_thinking is not supported by this model" }, [chunk({ content: "ok" }, "stop")]]);
    expect(q.calls[0]!.url).toBe("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions");
    expect(q.calls[0]!.body.enable_thinking).toBe(true);
    expect(q.calls[1]!.body.enable_thinking).toBeUndefined();
  });

  it("joins streamed tool calls, keeps provider fields (Gemini signatures, reasoning), runs tools, and returns the turn append-only", async () => {
    const { fn, calls } = fakeFetch([
      [
        chunk({ role: "assistant", reasoning: "Let me " }),
        chunk({ reasoning: "look." }),
        chunk({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "list_metrics", arguments: "" }, extra_content: { google: { thought_signature: "sig" } } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: "{}" } }] }),
        chunk({ tool_calls: [{ index: 1, id: "c2", type: "function", function: { name: "get_data_status", arguments: "{\"x\":1}" } }] }, "tool_calls"),
      ],
      [chunk({ content: "Visits " }), chunk({ content: "up 10%." }, "stop")],
    ]);
    const events: ChatEvent[] = [];
    const runToolFn = vi.fn(async (name: string) => JSON.stringify({ tool: name }));
    const r = await makeCompatChat("gemini", "AIza-test", fn)({
      ...base,
      model: "gemini-3.8-flash",
      userContent: "Q",
      deadline: Date.now() + 60_000,
      runTool: runToolFn,
      emit: (e) => events.push(e),
      options: { ...NO_OPTIONS, instructions: "Be brief." },
    });
    expect(calls[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(calls[0]!.headers.authorization).toBe("Bearer AIza-test");
    const msgs = calls[0]!.body.messages as { role: string; content: string }[];
    expect(msgs[0]!.role).toBe("system");
    expect(msgs[0]!.content).toContain("The person's own instructions:\nBe brief.");
    expect(calls[0]!.body.reasoning_effort).toBe("medium");
    expect((calls[0]!.body.tools as unknown[]).length).toBe(TOOLS.length);
    expect(runToolFn).toHaveBeenCalledWith("list_metrics", {});
    expect(runToolFn).toHaveBeenCalledWith("get_data_status", { x: 1 });
    expect(r.appended).toHaveLength(5); // question, assistant tool calls, 2 tool results, answer
    const asst = r.appended[1] as { reasoning: string; tool_calls: { id: string; function: { arguments: string }; extra_content?: unknown }[] };
    expect(asst.reasoning).toBe("Let me look.");
    expect(asst.tool_calls.map((c) => [c.id, c.function.arguments])).toEqual([["c1", "{}"], ["c2", "{\"x\":1}"]]);
    expect(asst.tool_calls[0]!.extra_content).toEqual({ google: { thought_signature: "sig" } });
    expect((r.appended[2] as { role: string; tool_call_id: string }).tool_call_id).toBe("c1");
    // The second request carries the first turn exactly as kept (system message rebuilt, not stored).
    expect((calls[1]!.body.messages as unknown[]).slice(1)).toEqual(JSON.parse(JSON.stringify(r.appended.slice(0, 4))));
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("")).toBe("Visits up 10%.");
    expect(events).toContainEqual({ type: "status", text: "Thinking" });
  });

  it("OpenRouter: thinking depth and web search go in its own fields; streamed reasoning pieces are joined by index", async () => {
    const { fn, calls } = fakeFetch([
      [
        chunk({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "Step " }] }),
        chunk({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "one.", signature: "s1" }] }),
        chunk({ content: "Answer." }, "stop"),
      ],
    ]);
    const r = await makeCompatChat("openrouter", "sk-or-test", fn)({ ...base, model: "anthropic/claude-sonnet-5.5", userContent: "Q", depth: "deep", deadline: Date.now() + 60_000, runTool: vi.fn(), options: { ...NO_OPTIONS, webSearch: true } });
    expect(calls[0]!.body.reasoning).toEqual({ effort: "high" });
    expect(calls[0]!.body.plugins).toEqual([{ id: "web" }]);
    expect(calls[0]!.headers["x-title"]).toBeTruthy();
    expect((r.appended[1] as { reasoning_details: unknown[] }).reasoning_details).toEqual([{ type: "reasoning.text", index: 0, text: "Step one.", signature: "s1" }]);
  });

  it("a model that does not take a thinking setting is asked again without it; OpenAI 'max' asks for extra-high effort", async () => {
    const { fn, calls } = fakeFetch([{ status: 400, error: "Unsupported value: 'reasoning_effort'" }, [chunk({ content: "ok" }, "stop")]]);
    await makeCompatChat("openai", "sk-test", fn)({ ...base, model: "gpt-6.2-astra", userContent: "Q", depth: "max", deadline: Date.now() + 60_000, runTool: vi.fn() });
    expect(calls[0]!.body.reasoning_effort).toBe("xhigh");
    expect(calls[1]!.body.reasoning_effort).toBeUndefined();
    expect(calls[1]!.body.max_completion_tokens).toBe(32000);
  });

  it("a wrong key comes back as a plain error; long analyses continue from the tool results", async () => {
    const { compatErrorText } = await import("@/server/assistant/compat");
    const bad = fakeFetch([{ status: 401, error: "invalid key" }]);
    const err = await makeCompatChat("openai", "sk-x", bad.fn)({ ...base, model: "gpt-6.2-sol", userContent: "Q", deadline: Date.now() + 60_000, runTool: vi.fn() }).catch((e) => e);
    expect(compatErrorText("ChatGPT", err)).toContain("did not accept your key");

    const { fn, calls } = fakeFetch([
      [chunk({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "list_metrics", arguments: "{}" } }] }, "tool_calls")],
      [chunk({ content: "Full plan." }, "stop")],
    ]);
    const chat = makeCompatChat("vercel", "k", fn);
    const first = await chat({ ...base, model: "openai/gpt-6.2-sol", userContent: "Analyze", deadline: Date.now() - 1, runTool: async () => "{}" });
    expect(first.more).toBe(true);
    expect(calls[0]!.url).toBe("https://ai-gateway.vercel.sh/v1/chat/completions");
    const second = await chat({ ...base, model: "openai/gpt-6.2-sol", history: first.appended, userContent: null, deadline: Date.now() + 60_000, runTool: async () => "{}" });
    expect(second.more).toBe(false);
    expect((second.appended[0] as { content: string }).content).toBe("Full plan.");
    const none = await chat({ ...base, model: "x", history: second.appended, userContent: null, deadline: Date.now() + 1000, runTool: async () => "{}" });
    expect(none.appended).toEqual([]);
  });

  it("mergeDelta never treats a null field as text", () => {
    const m = { role: "assistant" as const, content: null };
    expect(mergeDelta(m, { content: null, refusal: null })).toEqual({ text: "", thinking: false, thinkingText: "" });
    expect(m).toEqual({ role: "assistant", content: null });
  });
});

describe("Keys and model lists", () => {
  const json = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("checks keys with a free call; OpenRouter on its key endpoint", async () => {
    const seen: string[] = [];
    const ok = (async (url: string) => {
      seen.push(url);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    expect(await verifyKey("openrouter", "k", ok)).toBe("ok");
    expect(seen[0]).toBe("https://openrouter.ai/api/v1/key");
    expect(await verifyKey("openai", "k", json({}, 401))).toBe("invalid");
    expect(await verifyKey("gemini", "k", json({}, 500))).toBe("unreachable");
  });

  it("checks a key with a tiny answer where the provider has no model list", async () => {
    const seen: { url: string; body?: string }[] = [];
    const f = (status: number) =>
      (async (url: string, init?: RequestInit) => {
        seen.push({ url, body: init?.body as string | undefined });
        return new Response("{}", { status: url.endsWith("/models") ? 404 : status });
      }) as unknown as typeof fetch;
    expect(await verifyKey("qwen", "k", f(200))).toBe("ok");
    expect(seen[1]!.url).toBe("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions");
    expect(JSON.parse(seen[1]!.body!)).toMatchObject({ model: "qwen3.8-flash", max_tokens: 1, enable_thinking: false });
    expect(await verifyKey("qwen", "k", f(401))).toBe("invalid");
    expect(await verifyKey("qwen", "k", f(429))).toBe("ok");
    expect((await listModels("qwen", "k", json({}, 404))).map((m) => m.id)).toEqual(["qwen3.8-max", "qwen3.7-plus", "qwen3.8-flash"]);
  });

  it("lists only chat models that can use tools, suggested ones first", async () => {
    const openai = await listModels("openai", "k", json({ data: [{ id: "gpt-6.2-sol" }, { id: "text-embedding-4" }, { id: "gpt-6-realtime" }, { id: "gpt-6.2-astra" }, { id: "gpt-5.5" }] }));
    expect(openai.map((m) => m.id)).toEqual(["gpt-6.2-astra", "gpt-6.2-sol", "gpt-5.5"]);
    const gemini = await listModels("gemini", "k", json({ data: [{ id: "models/gemini-4-hydrogen" }, { id: "models/gemini-3.8-flash" }, { id: "models/gemini-embedding-2" }] }));
    expect(gemini.map((m) => m.id)).toEqual(["gemini-3.8-flash", "gemini-4-hydrogen"]);
    const grok = await listModels("xai", "k", json({ data: [{ id: "grok-imagine-image" }, { id: "grok-4.1-fast" }, { id: "grok-4.7" }] }));
    expect(grok.map((m) => m.id)).toEqual(["grok-4.7", "grok-4.1-fast"]);
    const or = await listModels(
      "openrouter",
      "k",
      json({ data: [{ id: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5", supported_parameters: ["tools"] }, { id: "some/old-model", supported_parameters: ["temperature"] }, { id: "openai/gpt-6.2-sol", supported_parameters: ["tools"] }] }),
    );
    expect(or.map((m) => m.id)).toEqual(["anthropic/claude-opus-5.5", "openai/gpt-6.2-sol"]);
    expect(or[0]!.label).toBe("Claude Opus 5.5");
    expect(pickDefaultModel("openrouter", or)).toBe("anthropic/claude-opus-5.5");
    expect(pickDefaultModel("openai", openai)).toBe("gpt-6.2-astra");
  });
});

describe("Shared conversation (any AI can continue it)", () => {
  const facts = (q: string) => `Company: X\n\nQuestion: ${q}`;
  const conv = [
    { role: "user" as const, text: "How are sales?" },
    { role: "ai" as const, text: "Up 10%.", label: "Claude Opus 5.5", tools: [{ name: "get_metrics", input: { metrics: ["stripe.revenue"] }, result: '{"total":100}' }] },
    { role: "ai" as const, text: "I agree, but check refunds.", label: "GPT-6.2 Sol (OpenRouter)" },
    { role: "user" as const, text: "Check refunds." },
  ];

  it("gives each AI its own earlier answers as its own, the others' with names, and all fetched data", () => {
    const forClaude = transcriptMessages(conv, "Claude Opus 5.5", facts);
    expect(forClaude.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(forClaude[0]!.content).toBe("Company: X\n\nQuestion: How are sales?");
    expect(forClaude[1]!.content).toContain("Up 10%.");
    expect(forClaude[1]!.content).toContain('get_metrics {"metrics":["stripe.revenue"]}');
    expect(forClaude[1]!.content).toContain('{"total":100}');
    expect(forClaude[2]!.content).toContain("[GPT-6.2 Sol (OpenRouter)]: I agree, but check refunds.");
    expect(forClaude[2]!.content).toContain("[The person]: Check refunds.");

    // Another AI picking up the same conversation sees Claude's data too (switching loses nothing).
    const forGemini = transcriptMessages(conv, "Gemini 3.8 Flash", facts);
    expect(forGemini).toHaveLength(1);
    expect(forGemini[0]!.content).toContain("[Claude Opus 5.5]: Up 10%.");
    expect(forGemini[0]!.content).toContain('{"total":100}');
  });

  it("always ends on the person's side, so the AI whose turn it is can answer", () => {
    const m = transcriptMessages(conv.slice(0, 2), "Claude Opus 5.5", facts);
    expect(m[m.length - 1]).toEqual({ role: "user", content: "[The person]: Continue." });
  });

  it("drops malformed entries and cuts oversized ones", () => {
    const t = parseTranscript([{ role: "user", text: "Q" }, { role: "system", text: "x" }, null, { role: "ai", text: "A", label: "L", tools: [{ name: "get_metrics", input: {}, result: "r".repeat(100_000) }, { bad: 1 }] }]);
    expect(t).toHaveLength(2);
    expect(t[1]!.tools).toHaveLength(1);
    expect(t[1]!.tools![0]!.result.length).toBe(80_000);
    expect(parseTranscript("nope")).toEqual([]);
  });

  it("the discussion instructions name the AI and the others and say how to finish", () => {
    const p = discussionPrompt("Claude Opus 5.5", ["Gemini 3.8 Flash"]);
    expect(p).toContain("You are Claude Opus 5.5");
    expect(p).toContain("Gemini 3.8 Flash");
    expect(p).toContain("[[DONE]]");
  });

  it("adapters add the discussion instructions and pass on visible reasoning", async () => {
    const { client, calls } = fakeClient([{ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }]);
    await makeAnthropicChat(client)({ model: "claude-opus-5-5", history: [{ role: "user", content: "Q" }], userContent: null, tools: TOOLS, depth: "normal", deadline: Date.now() + 60_000, runTool: vi.fn(), emit: () => {}, options: { ...NO_OPTIONS, discussion: "DISCUSS" } });
    expect((calls[0]!.system as { text: string }[]).map((b) => b.text)).toContain("DISCUSS");
    expect((calls[0]!.thinking as { display: string }).display).toBe("summarized");

    const { fn, calls: c2 } = fakeFetch([[chunk({ reasoning: "Hmm." }), chunk({ content: "ok" }, "stop")]]);
    const events: ChatEvent[] = [];
    await makeCompatChat("openrouter", "k", fn)({ model: "x/y", history: [{ role: "user", content: "Q" }], userContent: null, tools: TOOLS, depth: "normal", deadline: Date.now() + 60_000, runTool: vi.fn(), emit: (e) => events.push(e), options: { ...NO_OPTIONS, discussion: "DISCUSS" } });
    expect((c2[0]!.body.messages as { content: string }[])[0]!.content).toContain("DISCUSS");
    expect(events).toContainEqual({ type: "thinking", text: "Hmm." });
  });
});

describe("ChatGPT through the Responses API", () => {
  const base = { history: [], tools: TOOLS, depth: "normal" as const, emit: () => {} };
  const ev = (type: string, extra: Record<string, unknown> = {}) => ({ type, ...extra });

  it("sends tools with a thinking depth, runs function calls, returns every item as is (reasoning included)", async () => {
    const reasoningItem = { type: "reasoning", id: "rs_1", encrypted_content: "enc", summary: [] };
    const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "get_metrics", arguments: '{"metrics":["stripe.revenue"]}' };
    const { fn, calls } = fakeFetch([
      [ev("response.created"), ev("response.reasoning_summary_text.delta", { delta: "Need revenue." }), ev("response.completed", { response: { status: "completed", output: [reasoningItem, call] } })],
      [ev("response.output_text.delta", { delta: "Revenue " }), ev("response.output_text.delta", { delta: "is 100." }), ev("response.completed", { response: { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Revenue is 100." }] }] } })],
    ]);
    const events: ChatEvent[] = [];
    const runToolFn = vi.fn(async () => '{"total":100}');
    const r = await makeOpenAIResponsesChat("sk-test", fn)({ ...base, model: "gpt-6.2-astra", history: [{ role: "user", content: "Q" }], userContent: null, depth: "deep", deadline: Date.now() + 60_000, runTool: runToolFn, emit: (e) => events.push(e), options: { ...NO_OPTIONS, discussion: "DISCUSS" } });
    expect(calls[0]!.url).toBe("https://api.openai.com/v1/responses");
    expect(calls[0]!.body.reasoning).toEqual({ effort: "high", summary: "auto" });
    expect(calls[0]!.body.store).toBe(false);
    expect(String(calls[0]!.body.instructions)).toContain("DISCUSS");
    expect((calls[0]!.body.tools as { type: string; name: string }[])[0]).toMatchObject({ type: "function", name: TOOLS[0]!.name });
    expect(runToolFn).toHaveBeenCalledWith("get_metrics", { metrics: ["stripe.revenue"] });
    expect(calls[1]!.body.input).toEqual([{ role: "user", content: "Q" }, reasoningItem, call, { type: "function_call_output", call_id: "call_1", output: '{"total":100}' }]);
    expect(r.appended).toHaveLength(4);
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("")).toBe("Revenue is 100.");
    expect(events).toContainEqual({ type: "thinking", text: "Need revenue." });
  });

  it("drops the reasoning summary, then the depth, if the model refuses them", async () => {
    const done = [ev("response.completed", { response: { status: "completed", output: [] } })];
    const { fn, calls } = fakeFetch([{ status: 400, error: "reasoning.summary is not supported" }, { status: 400, error: "reasoning.effort is not supported" }, done]);
    await makeOpenAIResponsesChat("sk", fn)({ ...base, model: "gpt-6-luna", userContent: "Q", deadline: Date.now() + 60_000, runTool: vi.fn() });
    expect(calls.map((c) => c.body.reasoning)).toEqual([{ effort: "medium", summary: "auto" }, { effort: "medium" }, undefined]);
  });

  it("says plainly when the account has no credit, apart from a short rate limit", () => {
    expect(compatErrorText("ChatGPT", new CompatError(429, "You exceeded your current quota (insufficient_quota)"))).toContain("no credit left");
    expect(compatErrorText("ChatGPT", new CompatError(429, "Rate limit reached"))).toContain("Wait a minute");
  });
});
