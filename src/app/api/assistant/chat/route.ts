import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { getWarehouse } from "@/server/warehouse";
import { AccessDeniedError, requireCompanyAccess, requireTab } from "@/server/auth/authz";
import { getAiKey } from "@/server/assistant/credentials";
import { TOOLS, runTool } from "@/server/assistant/tools";
import { mayPrepareAds, prepareAds, PREPARE_ADS_TOOL } from "@/server/assistant/prepareAds";
import { getLocale } from "@/server/i18n";
import { companyAllowsConnectors, connectorsForRun, getAiSettings } from "@/server/assistant/settings";
import { SKILL_TOOL, skillsForRun } from "@/server/assistant/skills";
import { readSkill, skillsPrompt } from "@/lib/assistant/skills";
import { anthropicChatForKey, anthropicErrorText } from "@/server/assistant/anthropic";
import { compatErrorText, makeCompatChat, makeOpenAIResponsesChat } from "@/server/assistant/compat";
import { type ChatEvent, DEPTHS, type Depth, firstUserContent, MAX_HISTORY_BYTES, MAX_QUESTION_CHARS, type ToolRecord } from "@/server/assistant/chat";
import { discussionPrompt, parseTranscript, transcriptMessages } from "@/server/assistant/transcript";
import { isModelId, isProviderId, PROVIDERS } from "@/lib/assistant/providers";
import { localDate } from "@/lib/dates";

// One Assistant turn. Streams newline-separated JSON events: text pieces, status lines
// ("Calculating numbers"), then "done" with the messages to keep for the next turn.
// No cap on questions or on how long an analysis runs: one request works for up to ~4 minutes
// (hosting limit 5), then says more: true and the page sends { continue: true } to go on.
// The AI is called with the person's own key; data tools read only this company, after the
// same access check as the pages.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const raw = await request.text();
  if (raw.length > MAX_HISTORY_BYTES + MAX_QUESTION_CHARS * 4 + 10_000) {
    return NextResponse.json({ error: "This conversation is too long. Start a new one." }, { status: 413 });
  }
  let body: {
    companyId?: unknown;
    provider?: unknown;
    model?: unknown;
    transcript?: unknown;
    pending?: unknown;
    self?: unknown;
    discussion?: unknown;
    depth?: unknown;
    container?: unknown;
  };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  // The shared conversation (any AI can continue it), plus this AI's own unfinished turn when a
  // long answer is being continued.
  const transcript = parseTranscript(body.transcript).map((e) => (e.role === "user" ? { ...e, text: e.text.slice(0, MAX_QUESTION_CHARS) } : e));
  const pending = Array.isArray(body.pending) ? body.pending : [];
  const model = isModelId(body.model) ? body.model : "";
  const provider = isProviderId(body.provider) ? body.provider : null;
  const self = typeof body.self === "string" && body.self.trim() ? body.self.trim().slice(0, 120) : model;
  const others = Array.isArray(body.discussion) ? body.discussion.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 120)).slice(0, 100) : [];
  const depth: Depth = DEPTHS.includes(body.depth as Depth) ? (body.depth as Depth) : "normal";
  if (!transcript.some((e) => e.role === "user") || !provider || !model) return NextResponse.json({ error: "bad request" }, { status: 400 });

  // RLS-scoped read: a foreign company id is simply not found.
  const { data: company } = await supabase
    .from("companies")
    .select("id, name, timezone, workspace_id, website, business_type, industry")
    .eq("id", typeof body.companyId === "string" ? body.companyId : "")
    .eq("status", "active")
    .maybeSingle();
  if (!company) return NextResponse.json({ error: "not found" }, { status: 404 });
  const db = getPool();
  try {
    await requireCompanyAccess(db, user.id, company.id, "read");
    await requireTab(db, user.id, company.id, ["assistant"]);
  } catch (err) {
    if (err instanceof AccessDeniedError) return NextResponse.json({ error: "not found" }, { status: 404 });
    throw err;
  }

  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) return NextResponse.json({ error: "The Assistant is not set up on this server." }, { status: 503 });
  const apiKey = await getAiKey(db, cfg.tokenEncryptionKey, user.id, provider);
  const label = PROVIDERS[provider].label;
  if (!apiKey) return NextResponse.json({ error: `Connect your ${label} key first.` }, { status: 409 });

  // The person's own settings, kept on the platform. Their connectors are used only when this
  // company allows its data to go to people's own connectors.
  const settings = await getAiSettings(db, user.id);
  const connectors = (await companyAllowsConnectors(db, company.id)) ? await connectorsForRun(db, cfg.tokenEncryptionKey, user.id) : [];
  const skills = await skillsForRun(db, user.id);
  const container = typeof body.container === "string" && /^[\w-]{1,200}$/.test(body.container) ? body.container : null;
  const options = { ...settings, connectors, container, ...(skills.length ? { skills: skillsPrompt(skills) } : {}), ...(others.length ? { discussion: discussionPrompt(self, others) } : {}) };

  const chat = provider === "anthropic" ? anthropicChatForKey(apiKey) : provider === "openai" ? makeOpenAIResponsesChat(apiKey) : makeCompatChat(provider, apiKey);
  const errorText = (err: unknown) => (provider === "anthropic" ? anthropicErrorText(err) : compatErrorText(label, err));
  const today = localDate(new Date(), company.timezone);
  const history = [...transcriptMessages(transcript, self, (q) => firstUserContent(company, today, q)), ...pending];
  const deadline = Date.now() + 240_000;
  const toolCtx = { db, getWarehouse: (p: Parameters<typeof getWarehouse>[0]) => getWarehouse(p, cfg), userId: user.id, company };
  // Ads are prepared only for people who may make them, and not while several AIs discuss: each would
  // replace the other's ads, and every time costs money.
  const ads = others.length === 0 && (await mayPrepareAds(db, user.id, company.id));
  const tools = ads ? [...TOOLS, PREPARE_ADS_TOOL] : TOOLS;
  const adsCtx = { db, encKey: cfg.tokenEncryptionKey, userId: user.id, company, provider, locale: await getLocale() };
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (ev: ChatEvent) => controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
      // Every data request is shown as a step and kept for the shared conversation.
      const records: ToolRecord[] = [];
      const recordTool = async (name: string, input: unknown) => {
        emit({ type: "tool", name, input });
        const result = name === SKILL_TOOL.name ? readSkill(skills, input) : ads && name === PREPARE_ADS_TOOL.name ? await prepareAds(adsCtx, input) : await runTool(toolCtx, name, input);
        records.push({ name, input, result: result.slice(0, 20_000) });
        return result;
      };
      try {
        const result = await chat({
          model,
          history,
          userContent: null,
          depth,
          deadline,
          tools: skills.length ? [...tools, SKILL_TOOL] : tools,
          runTool: recordTool,
          emit,
          signal: request.signal,
          options,
        });
        emit({ type: "done", appended: result.appended, more: result.more, container: result.container ?? null, tools: records });
      } catch (err) {
        if (!request.signal.aborted) emit({ type: "error", message: errorText(err) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
