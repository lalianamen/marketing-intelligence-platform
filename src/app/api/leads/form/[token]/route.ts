import { randomUUID } from "node:crypto";
import { after, type NextRequest, NextResponse } from "next/server";
import { FORM_SOURCES, formPlace, phoneKey, publicLang } from "@/lib/leads";
import { sha256Hex } from "@/server/crypto";
import { getPool } from "@/server/db";
import { publicForm, saveLeads, sendLeadAlerts } from "@/server/leads";
import { loadConfigWithKeys } from "@/server/platformKeys";

// The public request page sends here (a plain form: works without JavaScript and inside a frame).
// Anyone can call it, so: limits per visitor and per page, a trap field for robots, a real phone number.
export const dynamic = "force-dynamic";

const PER_VISITOR_HOUR = 6;
const PER_FORM_DAY = 300;

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await req.formData().catch(() => null);
  const text = (k: string, max: number) => {
    const v = form?.get(k);
    return (typeof v === "string" ? v : "").trim().slice(0, max);
  };
  const lang = publicLang(text("lang", 5), req.headers.get("accept-language"));
  const place = formPlace(text("from", 20));
  // A path of our own, so the browser stays on the address it came from.
  const to = (state: Record<string, string>) =>
    new NextResponse(null, { status: 303, headers: { location: `/f/${encodeURIComponent(token)}?${new URLSearchParams({ lang, ...(place ? { from: place } : {}), ...state })}` } });
  const db = getPool();
  const f = await publicForm(db, token);
  if (!f?.on) return to({});
  // Only robots fill in the field people do not see.
  if (text("company_site", 200)) return to({ ok: "1" });
  const phone = text("phone", 40);
  if (!phoneKey(phone)) return to({ problem: "phone" });

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "unknown";
  const hit = async (key: string, max: number, seconds: number) => (await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, $2, $3) as ok", [key, max, seconds])).rows[0]?.ok;
  if (!(await hit(`lead-form:${sha256Hex(`${token}|${ip}`).slice(0, 32)}`, PER_VISITOR_HOUR, 3600)) || !(await hit(`lead-form-day:${f.companyId}`, PER_FORM_DAY, 86400))) return to({ problem: "busy" });

  await saveLeads(db, f, [{
    source: "form", externalId: randomUUID(), kind: "form", channel: place ? FORM_SOURCES[place] : null,
    name: text("name", 200), phone, message: text("need", 2000), receivedAt: new Date().toISOString(),
  }]);
  after(async () => {
    try {
      await sendLeadAlerts(db, await loadConfigWithKeys(db), undefined, f.companyId);
    } catch {
      // The minute check sends it a little later.
    }
  });
  return to({ ok: "1" });
}
