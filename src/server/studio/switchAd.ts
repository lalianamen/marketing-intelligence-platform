import "server-only";
import { redact } from "@/server/crypto";
import { loadConfigWithKeys } from "@/server/platformKeys";
import type { Queryable } from "../db";
import { markAccountExpired, usableAccount } from "./accounts";
import { StudioError } from "./http";
import { switchCampaign } from "./platformCalls";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Switches one ad of the company on or off at its platform. The caller has checked that the person manages the company. */
export async function switchAd(db: Queryable, who: { userId: string; company: { id: string; workspace_id: string } }, id: string, on: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const c = (await db.query<{ id: string; account_id: string; state: Record<string, unknown>; status: string }>(
    `select id, account_id, state, status from public.studio_campaigns where id = $1 and company_id = $2`,
    [UUID.test(id) ? id : null, who.company.id],
  )).rows[0];
  if (!c || !["paused", "active"].includes(c.status)) return { ok: false, error: "This campaign cannot be switched right now." };
  const cfg = await loadConfigWithKeys(); // the app keys saved on the Platform setup page
  try {
    const account = await usableAccount(db, cfg, who.company.id, c.account_id);
    await switchCampaign(cfg, { account, state: c.state, on });
  } catch (err) {
    const msg = err instanceof StudioError ? err.message : "The platform did not answer. Please try again.";
    if (err instanceof StudioError && err.kind === "auth") await markAccountExpired(db, c.account_id, msg);
    if (!(err instanceof StudioError)) console.error(JSON.stringify({ level: "error", msg: "studio.switch_failed", error: redact(String((err as Error).message)) }));
    return { ok: false, error: msg };
  }
  await db.query(`update public.studio_campaigns set status = $3, error = null, updated_at = now() where id = $1 and company_id = $2`, [c.id, who.company.id, on ? "active" : "paused"]);
  await db.query(
    `insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id, metadata)
     values ($1, $2, $3, $4, 'studio_campaign', $5, '{}')`,
    [who.company.workspace_id, who.company.id, who.userId, on ? "studio.campaign_on" : "studio.campaign_off", c.id],
  );
  return { ok: true };
}
