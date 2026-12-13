import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { getWarehouse } from "@/server/warehouse";
import { AccessDeniedError, requireCompanyAccess } from "@/server/auth/authz";
import { getAiKey } from "@/server/assistant/credentials";
import { TOOLS, runTool } from "@/server/assistant/tools";
import { companyAllowsConnectors, connectorsForRun, getAiSettings } from "@/server/assistant/settings";
import { anthropicChatForKey, anthropicErrorText } from "@/server/assistant/anthropic";
import { compatErrorText, makeCompatChat } from "@/server/assistant/compat";
import { type ChatEvent, DEPTHS, type Depth, firstUserContent, MAX_HISTORY_BYTES, MAX_QUESTION_CHARS } from "@/server/assistant/chat";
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
  let body: { companyId?: unknown; provider?: unknown; model?: unknown; history?: unknown; question?: unknown; continue?: unknown; depth?: unknown; container?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const question = typeof body.question === "string" ? body.question.trim().slice(0, MAX_QUESTION_CHARS) : "";
  const model = isModelId(body.model) ? body.model : "";
  const history = Array.isArray(body.history) ? body.history : [];
  // Older pages send no provider: their models are Claude's.
  const provider = body.provider === undefined ? "anthropic" : isProviderId(body.provider) ? body.provider : null;
  const isContinue = body.continue === true && history.length > 0;
  const depth: Depth = DEPTHS.includes(body.depth as Depth) ? (body.depth as Depth) : "normal";
  if ((!question && !isContinue) || !provider || !model) return NextResponse.json({ error: "bad request" }, { status: 400 });

  // RLS-scoped read: a foreign company id is simply not found.
  const { data: company } = await supabase
    .from("companies")
    .select("id, name, timezone, website, business_type")
    .eq("id", typeof body.companyId === "string" ? body.companyId : "")
    .eq("status", "active")
    .maybeSingle();
  if (!company) return NextResponse.json({ error: "not found" }, { status: 404 });
  const db = getPool();
  try {
    await requireCompanyAccess(db, user.id, company.id, "read");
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
  const container = typeof body.container === "string" && /^[\w-]{1,200}$/.test(body.container) ? body.container : null;
  const options = { ...settings, connectors, container };

  const chat = provider === "anthropic" ? anthropicChatForKey(apiKey) : makeCompatChat(provider, apiKey);
  const errorText = (err: unknown) => (provider === "anthropic" ? anthropicErrorText(err) : compatErrorText(label, err));
  const userContent = isContinue ? null : history.length === 0 ? firstUserContent(company, localDate(new Date(), company.timezone), question) : question;
  const deadline = Date.now() + 240_000;
  const toolCtx = { db, getWarehouse: (p: Parameters<typeof getWarehouse>[0]) => getWarehouse(p, cfg), userId: user.id, company };
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (ev: ChatEvent) => controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
      try {
        const result = await chat({
          model,
          history,
          userContent,
          depth,
          deadline,
          tools: TOOLS,
          runTool: (name, input) => runTool(toolCtx, name, input),
          emit,
          signal: request.signal,
          options,
        });
        emit({ type: "done", appended: result.appended, more: result.more, container: result.container ?? null });
      } catch (err) {
        if (!request.signal.aborted) emit({ type: "error", message: errorText(err) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
