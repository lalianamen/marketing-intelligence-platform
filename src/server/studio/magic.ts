import "server-only";
import { addDays, localDate } from "@/lib/dates";
import { metaLeadsUrl } from "@/lib/studio/guides";
import { adDefaultsFrom } from "@/lib/studio/placeForm";
import { AREAS, goalOpensSite, mediaProblem } from "@/lib/studio/platforms";
import { parseAdOptions } from "@/lib/studio/adOptions";
import { parseTargeting, targetingFromStored, type AdPlatform, type Targeting } from "@/lib/studio/targeting";
import { AIMS, goalFor, MAGIC, magicOptions, magicPrompt, parseMagic, type AimId, type MagicChannel, type MagicOrder, type MagicPlan } from "@/lib/studio/magic";
import type { Queryable } from "../db";
import { usCityPoint } from "../geo/places";
import { askAi, listingAiProviders, seesPictures } from "../listingAi";
import { normalizeSiteUrl } from "../net/publicUrl";
import { listStudioAccounts, type StudioAccountRow } from "./accounts";
import { loadStart } from "../start/start";
import { findInterests, loadKit } from "./audienceKit";
import { listCampaigns, listMedia, type CampaignItem, type MediaItem } from "./data";
import { interestSearch } from "./metaForm";
import { checkCampaign, checkGoogleVideo, insertCampaign, PlaceError, type CampaignPlan, type PlaceContext } from "./place";
import { readSitePage } from "./siteText";

// "Make an ad with AI" for one library file. prepareMagic asks the person's own AI once and returns a
// plan to check; nothing is saved or spent. publishMagic reads everything again, makes the ads through
// the same checks as Place, and marks them to be switched on once they are built.

export interface MagicWho extends PlaceContext {
  company: PlaceContext["company"] & { name: string; website: string | null; industry: string | null };
}

const AD: readonly string[] = ["meta_ads", "google_ads", "tiktok_ads"] satisfies AdPlatform[];
export const magicAccounts = (all: StudioAccountRow[]) => all.filter((a) => AD.includes(a.platform) && a.status === "connected");

const placesOf = (t: Targeting): string[] => (t.area === "custom" ? t.places.map((p) => p.q) : [{ la_radius: "Los Angeles, CA", los_angeles: "Los Angeles, CA", california: "California", united_states: "United States" }[t.area] ?? AREAS[t.area].label]);

/** What this business already told the platform: earlier ads first, then "Who do you want to reach?", the launch of the business, and saved settings. */
function history(campaigns: CampaignItem[], kit: Awaited<ReturnType<typeof loadKit>>, started: Awaited<ReturnType<typeof loadStart>>, accounts: StudioAccountRow[]) {
  const mine = campaigns.filter((c) => c.status !== "failed").slice(0, 10);
  const last = mine[0] ? targetingFromStored(mine[0].area, mine[0].targeting && Object.keys(mine[0].targeting).length ? (mine[0].targeting as Partial<Targeting>) : null) : null;
  const saved = accounts.map((a) => a.defaults?.ad).find(Boolean);
  const usual = saved ? adDefaultsFrom(saved).targeting : null;
  const kitPlaces = kit?.form.places.split("\n").map((s) => s.trim()).filter(Boolean) ?? [];
  const places = last ? placesOf(last) : kitPlaces.length ? kitPlaces : started?.facts.places.length ? started.facts.places : usual ? placesOf(usual) : [];
  return {
    places: [...new Set(places)].slice(0, MAGIC.places),
    radius: last?.radiusMiles ?? (Number(kitPlaces.length ? kit!.form.radius : started?.facts.radius) || (usual?.radiusMiles ?? null)),
    links: mine.map((c) => c.link_url).filter((l): l is string => Boolean(l)),
    phone: mine.find((c) => c.phone)?.phone ?? (kit?.form.phone || started?.facts.phone || ""),
  };
}

async function channelOf(db: Queryable, who: MagicWho, a: StudioAccountRow, aim: AimId, file: MediaItem, campaigns: CampaignItem[], share: number): Promise<MagicChannel> {
  const platform = a.platform as AdPlatform;
  const d = adDefaultsFrom(a.defaults?.ad);
  const g = goalFor(aim, platform, Boolean(d.options.pixelId));
  const before = campaigns.find((c) => c.account_id === a.id && c.budget_type === "daily" && c.status !== "failed");
  const usual = Number(before?.daily_budget) || (d.budgetType === "daily" ? Number(d.budget) : 0) || share;
  let problem = mediaProblem(a.platform, [file.kind]);
  let fix: MagicChannel["fix"] = null;
  if (!problem && g.goal === "leads" && a.details.leads !== true) {
    problem = "Facebook has not allowed request forms yet.";
    fix = { href: metaLeadsUrl(who.company.id), label: "Allow requests" };
  }
  if (!problem && platform === "google_ads") {
    try {
      await checkGoogleVideo(db, who, file.id, null);
    } catch (err) {
      if (!(err instanceof PlaceError)) throw err;
      problem = "Google shows a video only from YouTube, and this one is not there yet.";
      fix = { href: `/app/studio/place?media=${file.id}`, label: "Put it on YouTube" };
    }
  }
  return {
    account: a.id, platform, name: a.name, externalId: a.external_id, currency: typeof a.details.currency === "string" ? a.details.currency : null,
    goal: g.goal, fits: g.fits, budget: Math.max(platform === "google_ads" ? 5 : 1, Math.round(usual)), problem, fix,
  };
}

/** A square picture named like a logo, or the one used before. Google Ads does not take an ad without it. */
async function logosFor(db: Queryable, companyId: string, media: MediaItem[]): Promise<Pick<MagicPlan, "logos" | "logo">> {
  const used = (await db.query<{ id: string }>(`select logo_media_id as id from public.studio_campaigns where company_id = $1 and logo_media_id is not null order by created_at desc limit 1`, [companyId])).rows[0]?.id;
  const square = media.filter((m) => m.kind === "image" && m.width && m.height && Math.abs(m.width / m.height - 1) < 0.05);
  const first = square.find((m) => m.id === used) ?? square.find((m) => /logo|лого/i.test(m.file_name));
  return { logos: square.slice(0, 30).map((m) => ({ id: m.id, name: m.file_name })), logo: first?.id ?? "" };
}

export async function prepareMagic(
  db: Queryable, encKey: string, who: MagicWho,
  x: { media: string; aim: AimId; wish: string; jpeg: string | null; reader: string },
): Promise<{ ok: true; plan: MagicPlan } | { ok: false; error: string }> {
  const no = (error: string) => ({ ok: false as const, error });
  const company = who.company.id;
  const [media, all, campaigns, kit, started, ai] = await Promise.all([listMedia(db, company), listStudioAccounts(db, company), listCampaigns(db, company), loadKit(db, company), loadStart(db, company), listingAiProviders(db, who.userId)]);
  const file = media.find((m) => m.id === x.media);
  if (!file) return no("A chosen file is no longer in the library.");
  const accounts = magicAccounts(all);
  if (accounts.length === 0) return no("Connect an ad account first.");
  const provider = (x.jpeg ? ai.find((p) => seesPictures(p.id)) : undefined) ?? ai[0];
  if (!provider) return no("Connect your AI first: it chooses the settings and writes the texts.");

  const past = history(campaigns, kit, started, accounts);
  const site = normalizeSiteUrl(who.company.website ?? "");
  const page = site ? await readSitePage(site) : null;
  const links = [...new Set([...(site ? [site] : []), ...past.links, ...(page?.links ?? []).map((l) => l.url)])].slice(0, 25);
  const ask = async (seen: boolean) => {
    const prompt = magicPrompt({
      company: who.company.name, industry: who.company.industry ?? "", aim: x.aim, wish: x.wish, fileName: file.file_name, kind: file.kind, seen, links, page, reader: x.reader,
      before: { places: past.places, radius: past.radius, headlines: [] },
    });
    return askAi(db, encKey, who.userId, provider.id, prompt, seen ? x.jpeg! : undefined);
  };
  let seen = Boolean(x.jpeg) && seesPictures(provider.id);
  let r = await ask(seen);
  // Some models of an AI read text only: go on without the picture, the page says so.
  if (!r.ok && seen && /image|vision|multimodal|unsupported|invalid/i.test(r.message)) {
    seen = false;
    r = await ask(false);
  }
  if (!r.ok) return no(r.message);
  const draft = parseMagic(r.text, { links, before: past.places, knownCity: (q) => usCityPoint(q) !== null });
  if (!draft) return no("The AI did not answer in the expected form. Please try again.");

  const meta = accounts.find((a) => a.platform === "meta_ads");
  const share = Math.max(5, Math.round(MAGIC.budget / accounts.length));
  const [interests, channels, logos] = await Promise.all([
    meta ? findInterests(draft.interests, (q) => interestSearch(db, company, meta.id, q, "en_US")) : [],
    Promise.all(accounts.map((a) => channelOf(db, who, a, x.aim, file, campaigns, share))),
    logosFor(db, company, media),
  ]);
  return {
    ok: true,
    plan: {
      aim: x.aim, seen, ...logos,
      // What fits the aim comes first.
      channels: channels.sort((a, b) => Number(Boolean(a.problem)) - Number(Boolean(b.problem)) || Number(b.fits) - Number(a.fits)), phone: past.phone || page?.phone || "", end: addDays(localDate(new Date(), who.company.timezone), MAGIC.days),
      draft: { ...draft, places: draft.places.length ? draft.places : past.places, interests },
    },
  };
}

export type Published = { ok: true; count: number } | { ok: false; error: string; account?: string };

/** Everything is checked before anything is made: either all ticked ads go out, or none and a sentence why. */
export async function publishMagic(db: Queryable, who: MagicWho, o: MagicOrder): Promise<Published> {
  const today = localDate(new Date(), who.company.timezone);
  const all = await listStudioAccounts(db, who.company.id);
  const set = parseTargeting({ area: "custom", places: o.places, radius: o.radius, ageMin: o.ageMin, ageMax: o.ageMax, gender: "", languages: [], devices: "", placementMode: "auto", placements: [] });
  if (!set.ok) return set;
  const plans: CampaignPlan[] = [];
  for (const c of o.channels) {
    const a = magicAccounts(all).find((x) => x.id === c.account);
    if (!a) return { ok: false, error: "A chosen account is no longer connected." };
    const platform = a.platform as AdPlatform;
    const d = adDefaultsFrom(a.defaults?.ad);
    const { goal } = goalFor(o.aim, platform, Boolean(d.options.pixelId));
    // Interests have their own ids on each platform: these came from Meta's list.
    const chosen = parseAdOptions({
      pixel: "", event: "", messageTo: "", resultPrice: "", include: [], exclude: [], excludePlaces: "", widen: "",
      button: o.button, category: o.category, interests: platform === "meta_ads" ? o.interests.map((i) => JSON.stringify(i ?? null)) : [],
    });
    if (!chosen.ok) return chosen;
    const { interests, button, category } = chosen.value;
    try {
      if (platform === "google_ads") await checkGoogleVideo(db, who, o.media, null);
      plans.push(await checkCampaign(db, who, {
        accountId: a.id, mediaId: o.media, goal, logoId: platform === "google_ads" ? o.logo : "", name: `${o.headline} · ${AIMS[o.aim].label}`.slice(0, 150), headline: o.headline, text: o.text,
        link: goalOpensSite(goal) ? o.link : "", phone: o.phone, budget: c.budget, budgetType: "daily", targeting: set.value,
        options: magicOptions(d.options, { interests, button, category }), start: today, end: o.end,
      }, all));
    } catch (err) {
      if (!(err instanceof PlaceError)) throw err;
      return { ok: false, error: err.message, account: a.id };
    }
  }
  // A second press (or the same page in two windows) must not spend twice.
  const twice = await db.query(
    `select 1 from public.studio_campaigns where company_id = $1 and $2::uuid = any(media_ids) and account_id = any($3::uuid[]) and headline = $4 and created_at > now() - interval '10 minutes' and status <> 'failed' limit 1`,
    [who.company.id, o.media, plans.map((p) => p.account.id), o.headline.slice(0, 200)],
  );
  if (twice.rowCount) return { ok: false, error: "This ad was just published. It is in the list on the file's page." };
  for (const p of plans) await insertCampaign(db, who, p, true);
  return { ok: true, count: plans.length };
}

