import { type NextRequest, NextResponse } from "next/server";
import { loadConfig } from "@/server/config";
import { readWooState, saveStoreConnection } from "@/server/connections/storeConnect";
import { wooKeyProblem, wooShopInfo } from "@/server/connectors/woocommerce";

// WooCommerce sends the key here (read_write since 2026-12-21: numbers + publishing from the catalog), from the shop's own server, right after the owner
// pressed "Approve" on their shop (/wc-auth/v1/authorize). The user_id is our signed note of who
// asked, for which company and shop; the key is checked against that shop before it is saved.
// Answering anything but 200 makes WooCommerce delete the key and show the owner an error.
export async function POST(request: NextRequest) {
  const key = loadConfig().tokenEncryptionKey;
  if (!key) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  let body: { user_id?: unknown; consumer_key?: unknown; consumer_secret?: unknown; key_permissions?: unknown };
  try {
    const text = await request.text();
    if (text.length > 10_000) return NextResponse.json({ error: "too_large" }, { status: 400 });
    body = JSON.parse(text) as typeof body;
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const who = typeof body.user_id === "string" ? readWooState(body.user_id, key) : null;
  if (!who) return NextResponse.json({ error: "expired" }, { status: 400 });
  const ck = typeof body.consumer_key === "string" ? body.consumer_key.trim() : "";
  const cs = typeof body.consumer_secret === "string" ? body.consumer_secret.trim() : "";
  if (wooKeyProblem(ck, cs)) return NextResponse.json({ error: "bad_key" }, { status: 400 });
  const perm = typeof body.key_permissions === "string" ? body.key_permissions : "read";
  if (perm !== "read" && perm !== "read_write") return NextResponse.json({ error: "unexpected_permissions" }, { status: 400 });
  try {
    const { name } = await wooShopInfo(fetch, { url: who.url, key: ck, secret: cs });
    await saveStoreConnection({
      userId: who.userId,
      companyId: who.companyId,
      provider: "woocommerce",
      account: { id: new URL(who.url).hostname, name },
      secret: { url: who.url, key: ck, secret: cs },
      scopes: [perm],
      encryptionKey: key,
    });
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", msg: "woocommerce.callback_failed", error: String((err as Error).message).slice(0, 300) }));
    return NextResponse.json({ error: "check_failed" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
