import { type NextRequest, NextResponse } from "next/server";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { getAiKey } from "@/server/assistant/credentials";
import { listModels, pickDefaultModel } from "@/server/assistant/keys";
import { isProviderId, PROVIDERS } from "@/lib/assistant/providers";

// The models the person's own key can use, straight from the provider, so new models show up
// without a platform update.

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const provider = request.nextUrl.searchParams.get("provider");
  if (!isProviderId(provider)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) return NextResponse.json({ error: "not set up" }, { status: 503 });
  const key = await getAiKey(getPool(), cfg.tokenEncryptionKey, user.id, provider);
  if (!key) return NextResponse.json({ error: "not connected" }, { status: 409 });
  try {
    const models = await listModels(provider, key);
    return NextResponse.json({ models, defaultModel: pickDefaultModel(provider, models) }, { headers: { "cache-control": "private, max-age=300" } });
  } catch {
    const models = PROVIDERS[provider].models;
    return NextResponse.json({ models, defaultModel: pickDefaultModel(provider, models), warning: `Could not load the model list from ${PROVIDERS[provider].label}.` });
  }
}
