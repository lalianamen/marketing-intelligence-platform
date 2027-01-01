import "server-only";
import type { Locale } from "@/lib/i18n";
import type { ProviderId } from "@/lib/assistant/providers";
import { DEFAULT_AD_OPTIONS, type Named } from "@/lib/studio/adOptions";
import { AUDIENCES, audienceWords, feedPrompt, firstPlace, parseFeed, simpleFeed, type FeedAd, type FeedDraft, type FeedFacts, type Kit, type KitForm } from "@/lib/studio/audience";
import { fillPlan, type KitOrder } from "@/lib/studio/audienceOrder";
import { type Problem } from "@/lib/studio/searchAds";
import { parseTargeting } from "@/lib/studio/targeting";
import type { Queryable } from "../db";
import { askAi } from "../listingAi";
import { createSearchAd, readLink, readWhere, type WhereForm } from "./createSearchAd";
import { interestSearch } from "./metaForm";
import { adPhone, checkCampaign, insertCampaign, PlaceError, type PlaceContext } from "./place";
import { draftSearchAd } from "./searchAds";
import { readSitePage } from "./siteText";

// "Who do you want to reach?": prepares the ads for one kind of customers in every channel and
// makes the ticked ones, switched off. The search ad and the feed ad go through the same checks and
// the same building as ads made on their own pages.

interface Who extends PlaceContext {
  company: PlaceContext["company"] & { name: string };
}

const whereOf = (f: KitForm): WhereForm => ({ area: "custom", places: f.places, radius: f.radius, hours: false, days: [], fromHour: 0, toHour: 24 });

export interface SavedKit {
  form: KitForm;
  kit: Kit;
  campaigns: string[];
  /** When these texts were prepared. */
  updated_at: Date;
}

export async function loadKit(db: Queryable, companyId: string): Promise<SavedKit | null> {
  const r = await db.query<SavedKit>(`select form, kit, campaigns, updated_at from public.audience_kits where company_id = $1`, [companyId]);
  return r.rows[0] ?? null;
}

async function saveKit(db: Queryable, who: Who, form: KitForm, kit: Kit): Promise<void> {
  await db.query(
    `insert into public.audience_kits (company_id, workspace_id, form, kit, updated_by) values ($1, $2, $3, $4, $5)
     on conflict (company_id) do update set form = excluded.form, kit = excluded.kit, updated_by = excluded.updated_by, updated_at = now()`,
    [who.company.id, who.company.workspace_id, JSON.stringify(form), JSON.stringify(kit), who.userId],
  );
}

const plainName = (s: string) => s.toLowerCase().replace(/\s*\(.*\)\s*$/, "").trim();

/** Names → Meta's own interests. Only the same name counts: a loosely similar one would show the ad to the wrong people. */
export async function findInterests(names: string[], search: (q: string) => Promise<Named[]>): Promise<Named[]> {
  const found = await Promise.all(names.slice(0, 6).map(async (n) => (await search(n).catch(() => [])).find((h) => plainName(h.name) === plainName(n))));
  const out = new Map<string, Named>();
  for (const h of found) if (h) out.set(h.id, { id: h.id, name: h.name });
  return [...out.values()];
}

export interface PrepareInput {
  form: KitForm;
  locale: Locale;
  /** null: no AI connected, plain English drafts. */
  provider: ProviderId | null;
  /** A connected Meta ad account, for its list of interests. */
  metaAccount: string | null;
}

export async function prepareKit(db: Queryable, encKey: string, who: Who, x: PrepareInput): Promise<{ ok: true; form: KitForm; kit: Kit } | { ok: false; error: string }> {
  const link = readLink(x.form.link);
  if (!("link" in link)) return { ok: false, error: link.problem.text };
  const where = readWhere(whereOf(x.form));
  if (!where.ok) return { ok: false, error: where.error };
  const words = audienceWords(x.form);

  const feed = async (): Promise<{ ok: true; draft: FeedDraft; ad: FeedAd } | { ok: false; error: string }> => {
    const facts: FeedFacts = {
      company: who.company.name, site: link.link, who: words, what: x.form.what, goal: x.form.goal, language: x.form.language,
      place: x.provider ? where.value.places.slice(0, 5).map((p) => p.q).join("; ") : firstPlace(x.form.places), page: x.provider ? await readSitePage(link.link) : null,
    };
    let draft: FeedDraft | null;
    if (x.provider) {
      const r = await askAi(db, encKey, who.userId, x.provider, feedPrompt(facts));
      if (!r.ok) return { ok: false, error: r.message };
      draft = parseFeed(r.text);
    } else draft = simpleFeed(facts, x.form.audience);
    if (!draft) return { ok: false, error: "The AI did not answer in the expected form. Please try again." };
    const names = [...new Set([...draft.interests, ...(x.form.audience === "own" ? [] : AUDIENCES[x.form.audience].interests)])];
    const interests = x.metaAccount ? await findInterests(names, (q) => interestSearch(db, who.company.id, x.metaAccount!, q, "en_US")) : [];
    return { ok: true, draft, ad: { headline: draft.headline, text: draft.text, interests, category: draft.category } };
  };
  const [s, f] = await Promise.all([
    draftSearchAd(db, encKey, { userId: who.userId, company: who.company }, { link: link.link, what: x.form.what, own: [], audience: words, targeting: where.value, goal: x.form.goal, language: x.form.language, locale: x.locale, provider: x.provider }),
    feed(),
  ]);
  const problems = [...new Set([...(s.ok ? [] : [s.error]), ...(f.ok ? [] : [f.error])])];
  if (!s.ok && !f.ok) return { ok: false, error: problems[0]! };
  const kit: Kit = { search: s.ok ? s.draft : null, feed: f.ok ? f.ad : null, telegram: f.ok ? { text: f.draft.telegram, topics: f.draft.topics } : null, pageRead: s.ok && x.provider ? s.pageRead : true, problems };
  const form = { ...x.form, phone: x.form.phone || (s.ok && s.phone) || "" };
  await saveKit(db, who, form, kit);
  return { ok: true, form, kit };
}

export type OrderResult = { channel: string } & ({ ok: true } | { ok: false; problem: Problem });

/** Makes the ticked ads, each on its own: what one platform refuses does not stop the others. */
export async function orderKit(db: Queryable, who: Who, today: string, order: KitOrder): Promise<OrderResult[]> {
  const saved = await loadKit(db, who.company.id);
  if (!saved) return order.channels.map((c) => ({ channel: c.channel, ok: false, problem: { text: "Prepare the ads first." } }));
  const form = { ...saved.form, phone: order.phone };
  const out: OrderResult[] = [];
  const made: string[] = [];
  for (const c of order.channels) {
    if (c.channel === "meta_ads") {
      try {
        made.push(await insertCampaign(db, who, await feedCampaign(db, who, form, order, c, today)));
        out.push({ channel: c.channel, ok: true });
      } catch (err) {
        if (!(err instanceof PlaceError)) throw err;
        out.push({ channel: c.channel, ok: false, problem: { text: err.message } });
      }
      continue;
    }
    const r = await createSearchAd(who, { account: c.account, link: form.link, goal: form.goal, phone: form.phone, budget: c.budget, end: order.end, where: whereOf(form), plan: fillPlan(order.search) });
    if (r.ok) made.push(r.id);
    out.push(r.ok ? { channel: c.channel, ok: true } : { channel: c.channel, ok: false, problem: r.problem });
  }
  if (made.length) {
    await db.query(`update public.audience_kits set campaigns = ($2::uuid[] || campaigns)[1:50], form = $3 where company_id = $1`, [who.company.id, made, JSON.stringify(form)]);
  }
  return out;
}

async function feedCampaign(db: Queryable, who: Who, form: KitForm, order: KitOrder, c: KitOrder["channels"][number], today: string) {
  const t = parseTargeting({ area: "custom", places: form.places, radius: form.radius, ageMin: "", ageMax: "", gender: "", languages: [], devices: "", placementMode: "auto", placements: [] });
  if (!t.ok) throw new PlaceError(t.error);
  if (!order.feed.headline || !order.feed.text) throw new PlaceError("Write the headline and the text of the ad.");
  return checkCampaign(db, who, {
    accountId: c.account, mediaId: order.feed.mediaId, goal: form.goal, logoId: "", name: `${audienceWords(form)} · ${firstPlace(form.places)}`, headline: order.feed.headline, text: order.feed.text,
    link: form.link, phone: form.phone, budget: c.budget, budgetType: "daily", targeting: t.value,
    options: { ...DEFAULT_AD_OPTIONS, interests: order.feed.interests, category: order.feed.category }, start: today, end: order.end,
  });
}
