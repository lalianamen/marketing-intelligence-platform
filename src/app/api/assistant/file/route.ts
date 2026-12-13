import { type NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { getAiKey } from "@/server/assistant/credentials";

// A chart or file the person's AI made while running code. It is stored in the person's own
// Anthropic account, so it is fetched with their own key; the platform keeps no copy.

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^file_[A-Za-z0-9_-]{1,200}$/.test(id)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) return NextResponse.json({ error: "not set up" }, { status: 503 });
  const key = await getAiKey(getPool(), cfg.tokenEncryptionKey, user.id, "anthropic");
  if (!key) return NextResponse.json({ error: "Connect your Claude key first." }, { status: 409 });
  const client = new Anthropic({ apiKey: key, maxRetries: 1 });
  try {
    const meta = await client.files.retrieveMetadata(id);
    const res = await client.files.download(id);
    const name = (meta.filename || "file").replace(/[^\w.\- ]+/g, "_").slice(0, 120);
    const image = /^image\/(png|jpeg|gif|webp)$/.test(meta.mime_type);
    return new Response(res.body, {
      headers: {
        "content-type": image ? meta.mime_type : "application/octet-stream",
        "content-disposition": `${image ? "inline" : "attachment"}; filename="${name}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (err) {
    if (err instanceof Anthropic.NotFoundError) return NextResponse.json({ error: "This file is no longer available." }, { status: 404 });
    return NextResponse.json({ error: "Could not get this file from Claude. Please try again." }, { status: 502 });
  }
}
