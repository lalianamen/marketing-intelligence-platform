"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { redact } from "@/server/crypto";
import { getPool } from "@/server/db";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { markAccountExpired, usableAccount } from "@/server/studio/accounts";
import { countByPhrase, excludeTerm, pausePhrase, undoWord } from "@/server/studio/googleWords";
import { StudioError } from "@/server/studio/http";
import { googleAdsCfg, switchCampaign } from "@/server/studio/platformCalls";
import { localDate } from "@/lib/dates";
import { canExclude, readDecisions, type AdviceKind, type Decision } from "@/lib/studio/adPath";
import { cleanKeyword } from "@/lib/studio/searchAds";

// The buttons under an advice: do it, leave as is, put back. Only people who manage the company;
// nothing in the ad changes without the press. Every decision is kept with the ad (state.advice).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS: readonly string[] = ["term", "phrase", "ad", "count_words"];

function backTo(form: FormData): string {
  const b = String(form.get("back") ?? "");
  return b === "/app/search-ads?on=bing" || /^\/app\/studio\/place\?media=[0-9a-f-]{36}$/i.test(b) ? b : "/app/search-ads";
}

export async function adviceAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const db = getPool();
  const back = backTo(form);
  const go = (q: Record<string, string>): never => redirect(`${back}${back.includes("?") ? "&" : "?"}${new URLSearchParams(q)}`);
  const id = String(form.get("campaign") ?? "");
  const kind = String(form.get("kind") ?? "") as AdviceKind;
  const text = String(form.get("text") ?? "").slice(0, 300);
  const what = String(form.get("do") ?? "");
  const c = (
    await db.query<{ id: string; account_id: string; platform: string; status: string; state: Record<string, unknown>; search: boolean }>(
      `select c.id, c.account_id, a.platform, c.status, c.state, c.search is not null as search from public.studio_campaigns c join public.studio_accounts a on a.id = c.account_id where c.id = $1 and c.company_id = $2`,
      [UUID.test(id) ? id : null, ctx.company.id],
    )
  ).rows[0];
  if (!c || !KINDS.includes(kind) || !["off", "keep", "undo"].includes(what)) return go({ error: "This advice is out of date. Open the page again." });
  const ref = typeof c.state?.campaign === "string" ? c.state.campaign : "";
  const mine = (d: Decision) => d.kind === kind && d.text.toLowerCase() === text.toLowerCase();
  const before = readDecisions(c.state?.advice).find(mine);
  // Pressed twice, or in two tabs: nothing is done a second time.
  if (what === "off" && before?.done === "off") return go({ advice: "off" });
  if (what === "undo" && !before) return go({ advice: "undo" });

  let refs: string[] = [];
  const today = localDate(new Date(), ctx.company.timezone);
  if (what === "off" || (what === "undo" && before!.done === "off")) {
    const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 200, 3600) as ok", [`ad-advice:${ctx.company.id}`]);
    if (!rl.rows[0]?.ok) return go({ error: "Too many attempts. Please try again later." });
    if (what === "off" && !["active", "paused"].includes(c.status)) return go({ error: "This campaign cannot be switched right now." });
    if (kind !== "ad" && (c.platform !== "google_ads" || !c.search)) return go({ error: "This advice is out of date. Open the page again." });
    if (what === "off" && kind === "term" && !canExclude(text)) return go({ error: "Google does not take this phrase as a stop word." });
    try {
      const cfg = await loadConfigWithKeys();
      const account = await usableAccount(db, cfg, ctx.company.id, c.account_id);
      if (kind === "ad") {
        if (what === "off") await switchCampaign(cfg, { account, state: c.state, on: false });
      } else if (what === "undo") {
        if (kind !== "count_words") await undoWord(fetch, googleAdsCfg(cfg), account, kind, before!.ref);
      } else if (kind === "term") refs = await excludeTerm(fetch, googleAdsCfg(cfg), account, ref, cleanKeyword(text));
      else if (kind === "phrase") refs = await pausePhrase(fetch, googleAdsCfg(cfg), account, ref, text);
      else await countByPhrase(fetch, googleAdsCfg(cfg), account, ref);
    } catch (err) {
      const msg = err instanceof StudioError ? err.message : "The platform did not answer. Please try again.";
      if (err instanceof StudioError && err.kind === "auth") await markAccountExpired(db, c.account_id, msg);
      if (!(err instanceof StudioError)) console.error(JSON.stringify({ level: "error", msg: "studio.advice_failed", error: redact(String((err as Error).message)) }));
      return go({ error: msg });
    }
  }

  // One statement, so two decisions made at the same time do not wipe each other.
  const decision: Decision | null = what === "undo" || (what === "off" && (kind === "count_words" || kind === "ad")) ? null : { kind, text, ref: refs, done: what === "keep" ? "keep" : "off", at: today };
  const from = kind === "count_words" && what === "off" ? new Date(Date.now() + 86400_000) : null;
  await db.query(
    `update public.studio_campaigns set
        state = state || jsonb_build_object('advice',
          coalesce((select jsonb_agg(d) from jsonb_array_elements(case when jsonb_typeof(state->'advice') = 'array' then state->'advice' else '[]'::jsonb end) d
                     where not (d->>'kind' = $3 and lower(d->>'text') = lower($4))), '[]'::jsonb) || $5::jsonb)
          || case when $6::text is null then '{}'::jsonb else jsonb_build_object('words_from', $6::text) end,
        status = case when $7 then 'paused' else status end, updated_at = now()
      where id = $1 and company_id = $2`,
    [c.id, ctx.company.id, kind, text, JSON.stringify(decision ? [decision] : []), from ? localDate(from, ctx.company.timezone) : null, kind === "ad" && what === "off"],
  );
  await db.query(
    `insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata) values ($1, $2, $3, $4, 'studio_campaign', $5, $6)`,
    [ctx.company.workspace_id, ctx.company.id, ctx.userId, `studio.advice_${what}`, c.id, JSON.stringify({ kind, text })],
  );
  return go({ advice: kind === "count_words" && what === "off" ? "counting" : what });
}
