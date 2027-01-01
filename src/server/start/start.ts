import "server-only";
import type { Locale } from "@/lib/i18n";
import type { ProviderId } from "@/lib/assistant/providers";
import { goalOf, START_LANGUAGE, startStep, tradeOf, type StartFacts, type StartStep } from "@/lib/start/facts";
import { isLocalKind } from "@/lib/start/kinds";
import { LIMITS, type SearchDraft, type SearchPlan } from "@/lib/studio/searchAds";
import type { Queryable } from "../db";
import { leadSettings } from "../leads";
import { createSearchAd, readWhere, type Created, type Failed, type WhereForm, no } from "../studio/createSearchAd";
import type { PlaceContext } from "../studio/place";
import { draftSearchAd } from "../studio/searchAds";

// The launch of a new business (/app/start): what the owner confirmed, the ad prepared from it and
// the ad made from that. The ad goes through the same checks and building as any search ad.

interface Who extends PlaceContext {
  company: PlaceContext["company"] & { name: string };
}

export interface SavedStart {
  facts: StartFacts;
  draft: SearchDraft | null;
  campaign_id: string | null;
  done_at: Date | null;
}

export async function loadStart(db: Queryable, companyId: string): Promise<SavedStart | null> {
  const r = await db.query<SavedStart>(`select facts, draft, campaign_id, done_at from public.company_starts where company_id = $1`, [companyId]);
  return r.rows[0] ?? null;
}

/** Companies whose launch was begun and not finished, with the next step: for reminders on other pages. */
export async function openStarts(db: Queryable, companyIds: string[]): Promise<Map<string, StartStep>> {
  if (companyIds.length === 0) return new Map();
  const r = await db.query<{ company_id: string; draft: boolean; account: boolean; campaign: string | null }>(
    `select s.company_id, s.draft is not null as draft, c.status as campaign,
            exists (select 1 from public.studio_accounts a where a.company_id = s.company_id and a.platform = 'google_ads' and a.status = 'connected') as account
       from public.company_starts s left join public.studio_campaigns c on c.id = s.campaign_id and c.company_id = s.company_id
      where s.company_id = any($1::uuid[]) and s.done_at is null`,
    [companyIds],
  );
  return new Map(r.rows.map((x) => [x.company_id, startStep(x)] as const).filter(([, step]) => step !== "on"));
}

export async function finishStart(db: Queryable, companyId: string): Promise<void> {
  await db.query(`update public.company_starts set done_at = now(), updated_at = now() where company_id = $1 and done_at is null`, [companyId]);
}

export const whereOfFacts = (f: Pick<StartFacts, "places" | "radius">): WhereForm => ({ area: "custom", places: f.places.join("\n"), radius: f.radius, hours: false, days: [], fromHour: 0, toHour: 24 });

/** The page the ad opens: the site, or the company's own request page on the platform. */
export async function adPage(db: Queryable, who: Pick<Who, "company">, f: StartFacts, appUrl: string): Promise<string> {
  return f.website || `${appUrl.replace(/\/$/, "")}/f/${(await leadSettings(db, { companyId: who.company.id, workspaceId: who.company.workspace_id })).token}?from=google_ads`;
}

/** Saves what the owner confirmed and prepares the ad from it. Without the ad the facts stay, and it can be tried again. */
export async function saveStart(db: Queryable, encKey: string, who: Who, f: StartFacts, x: { locale: Locale; provider: ProviderId | null; appUrl: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  await db.query(
    `insert into public.company_starts (company_id, workspace_id, facts, created_by) values ($1, $2, $3, $4)
     on conflict (company_id) do update set facts = excluded.facts, draft = null, updated_at = now()`,
    [who.company.id, who.company.workspace_id, JSON.stringify(f), who.userId],
  );
  const where = readWhere(whereOfFacts(f));
  if (!where.ok) return { ok: false, error: where.error };
  const input = { link: await adPage(db, who, f, x.appUrl), what: f.services.join("\n"), own: [], targeting: where.value, near: isLocalKind(f.kind), goal: goalOf(f), language: START_LANGUAGE, locale: x.locale };
  const write = (provider: ProviderId | null) => draftSearchAd(db, encKey, { userId: who.userId, company: who.company }, { ...input, provider });
  let r = await write(x.provider);
  // An AI account without money must not stop a launch: the plain texts work too.
  if (!r.ok && x.provider) r = await write(null);
  if (!r.ok) return { ok: false, error: r.error };
  await db.query(`update public.company_starts set draft = $2, updated_at = now() where company_id = $1`, [who.company.id, JSON.stringify({ ...r.draft, trade: r.draft.trade ?? tradeOf(f) })]);
  return { ok: true };
}

const planOf = (d: SearchDraft): SearchPlan => ({ groups: d.groups.map(({ name, keywords, headlines, descriptions }) => ({ name, keywords, headlines, descriptions })).slice(0, LIMITS.groups), match: "PHRASE", negatives: d.negatives, callouts: d.callouts, maxClick: null });

/** Makes the prepared ad, switched off. A second press does not make a second ad. */
export async function makeFirstAd(db: Queryable, who: Who, x: { account: string; budget: string; appUrl: string }): Promise<Created | Failed> {
  const s = await loadStart(db, who.company.id);
  if (!s?.draft) return no("Prepare the ad first.");
  // Taken before the work begins; given back when the ad was not made.
  const mine = await db.query(
    `update public.company_starts s set campaign_id = gen_random_uuid(), updated_at = now()
      where s.company_id = $1 and (s.campaign_id is null or (not exists (select 1 from public.studio_campaigns c where c.id = s.campaign_id) and s.updated_at < now() - interval '1 minute'))`,
    [who.company.id],
  );
  if (!mine.rowCount) return no("The ad is already made.");
  let r: Created | Failed;
  let facts = s.facts;
  const plan = planOf(s.draft);
  const make = async () => createSearchAd(who, { account: x.account, link: await adPage(db, who, facts, x.appUrl), goal: goalOf(facts), phone: facts.phone, budget: x.budget, end: "", where: whereOfFacts(facts), plan });
  try {
    r = await make();
    if (!r.ok && r.problem.unknown) {
      // A small place Google has no name for must not stop the launch: the others are enough, and the page says so.
      const unknown = r.problem.unknown;
      const places = facts.places.filter((p) => !unknown.includes(p));
      if (places.length > 0 && places.length < facts.places.length) {
        facts = { ...facts, places, unknown };
        r = await make();
      }
    }
  } catch (err) {
    await db.query(`update public.company_starts set campaign_id = null where company_id = $1`, [who.company.id]);
    throw err;
  }
  await db.query(`update public.company_starts set campaign_id = $2, facts = $3, updated_at = now() where company_id = $1`, [who.company.id, r.ok ? r.id : null, JSON.stringify(r.ok ? facts : s.facts)]);
  return r;
}
