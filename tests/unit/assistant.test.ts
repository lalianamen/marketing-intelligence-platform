import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { looksLikeKey, providerOfModel, PROVIDERS } from "@/lib/assistant/providers";
import { makeAnthropicChat, outputFileIds } from "@/server/assistant/anthropic";
import { ASSISTANT_SYSTEM_PROMPT, firstUserContent, NO_OPTIONS, type ChatEvent } from "@/server/assistant/chat";
import { connectorName, connectorUrl } from "@/lib/assistant/settings";
import { runTool, TOOLS } from "@/server/assistant/tools";
import type { Queryable } from "@/server/db";

const USER = "11111111-1111-4111-8111-111111111111";
const COMPANY = "22222222-2222-4222-8222-222222222222";

describe("Assistant providers", () => {
  it("knows which provider a model belongs to; unknown models are refused", () => {
    expect(providerOfModel("claude-opus-5-5")).toBe("anthropic");
    expect(providerOfModel("claude-sonnet-5-5")).toBe("anthropic");
    expect(providerOfModel("gpt-whatever")).toBeNull();
    expect(PROVIDERS.anthropic.models.map((m) => m.id)).toContain(PROVIDERS.anthropic.defaultModel);
  });

  it("checks the key format before asking Anthropic", () => {
    expect(looksLikeKey("anthropic", "sk-ant-" + "x".repeat(40))).toBe(true);
    expect(looksLikeKey("anthropic", "sk-proj-abc")).toBe(false);
    expect(looksLikeKey("anthropic", "sk-ant-short")).toBe(false);
    expect(looksLikeKey("anthropic", "sk-ant-" + "x".repeat(40) + " ")).toBe(false);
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
    expect(c.thinking).toEqual({ type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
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
