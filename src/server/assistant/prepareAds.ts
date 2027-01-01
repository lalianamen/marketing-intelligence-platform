import "server-only";
import { AUDIENCE_IDS, KIT_CHANNELS } from "@/lib/studio/audience";
import { PREPARE_ADS, readAdRequest, type PreparedAds } from "@/lib/assistant/adRequest";
import type { ProviderId } from "@/lib/assistant/providers";
import type { Locale } from "@/lib/i18n";
import { localDate } from "@/lib/dates";
import { ruleFindings } from "@/lib/studio/adCheck";
import { fillPlan } from "@/lib/studio/audienceOrder";
import { AccessDeniedError, getCompanyAccess, getCompanyTabs } from "../auth/authz";
import type { Queryable } from "../db";
import { listingAiProviders } from "../listingAi";
import { listStudioAccounts } from "../studio/accounts";
import { loadKit, prepareKit } from "../studio/audienceKit";
import { readSearchAd } from "../studio/createSearchAd";
import { listMedia } from "../studio/data";
import { readSitePage } from "../studio/siteText";
import type { ToolDef } from "./tools";

// The Assistant's one tool that prepares something: ready ads from what the person asked for. It
// writes only the draft kept by "Who do you want to reach?". Creating the ads and switching them on
// are buttons of the card in the chat, pressed by the person: no tool does it, whatever the AI says.

export const PREPARE_ADS_TOOL: ToolDef = {
  name: PREPARE_ADS,
  status: "Preparing the ads: up to a minute",
  description:
    "Prepares ready ads (Google and Bing search, Facebook and Instagram, a Telegram text) for one kind of customers in one area. The platform reads the page and writes keywords and texts itself. Use it when the person wants more customers, calls or sales through ads, or asks to make, launch or redo an ad. The person then sees a card under your answer with the texts, budget and buttons to create the ads and switch them on. This tool creates nothing at Google or Meta and spends nothing. Each call replaces the previous prepared ads and costs the person a few cents, so call it once per request, with everything you know. Budget, last day, phone and picture can be changed in the card: do not call it again for those.",
  input_schema: {
    type: "object",
    properties: {
      customers: { type: "string", enum: [...AUDIENCE_IDS, "other"], description: "Who should see the ad. For home services without other details: homeowners. None fits: other." },
      customers_own_words: { type: "string", description: "Only with customers = other: who they are, in English, e.g. 'owners of beauty salons'." },
      offer: { type: "string", description: "What is offered, in the person's meaning, in English, e.g. 'air conditioner repair'. Only what the person or the company facts say: no invented prices, discounts or promises." },
      places: { type: "array", items: { type: "string" }, description: "Cities or states with the state code: 'Glendale, CA'. Never guess: ask the person when they did not say it and it is not clear from the conversation." },
      radius_miles: { type: "integer", description: "1 to 50 miles around each city. Default 15." },
      goal: { type: "string", enum: ["calls", "traffic"], description: "calls: people phone (local services). traffic: people visit the site (online services, shops)." },
      language: { type: "string", enum: ["en", "es", "ru"], description: "Language of the ad itself, which is the language of the customers, not of this chat. Default en; another one only when the person asks for it." },
      daily_budget: { type: "number", description: "Whole amount for one day for all channels together. Leave it out when the person named none. Turn a weekly or monthly sum into a daily one, rounded down." },
      last_day: { type: "string", description: "Last day of the ads, YYYY-MM-DD, when the person gave a period." },
      link: { type: "string", description: "Page the ad opens, when the person named one. Default: the company's website." },
      phone: { type: "string", description: "Phone for calls, when the person gave it." },
    },
    required: ["customers", "offer", "places", "goal"],
    additionalProperties: false,
  },
};

interface Ctx {
  db: Queryable;
  encKey: string;
  userId: string;
  company: { id: string; workspace_id: string; name: string; timezone: string; website: string | null };
  /** The AI of this chat: it writes the texts too. */
  provider: ProviderId;
  locale: Locale;
}

/** Ads are for people who manage the company and may open the Media library. */
export async function mayPrepareAds(db: Queryable, userId: string, companyId: string): Promise<boolean> {
  return (await getCompanyAccess(db, userId, companyId)) === "manage" && (await getCompanyTabs(db, userId, companyId)).includes("studio");
}

export async function prepareAds(ctx: Ctx, input: unknown): Promise<string> {
  const { db, company } = ctx;
  if (!(await mayPrepareAds(db, ctx.userId, company.id))) throw new AccessDeniedError();
  const error = (text: string) => JSON.stringify({ error: text });
  const asked = readAdRequest(input, { website: company.website, today: localDate(new Date(), company.timezone) });
  if (!asked.ok) return error(asked.error);
  // The same counter as the button on "Who do you want to reach?".
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 20, 3600) as ok", [`audience-draft:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) return error("Too many ads were prepared in the last hour. Tell the person to try again later.");
  const [ai, accounts, media] = await Promise.all([listingAiProviders(db, ctx.userId), listStudioAccounts(db, company.id), listMedia(db, company.id)]);
  const provider = (ai.find((p) => p.id === ctx.provider) ?? ai[0])?.id;
  if (!provider) return error("The texts need an AI with a ready model. Tell the person to choose a model, or to prepare the ads on the page /app/audience.");
  const connected = KIT_CHANNELS.filter((c) => accounts.some((a) => a.platform === c && a.status === "connected"));
  const { form, budget, end } = asked.value;
  const made = await prepareKit(db, ctx.encKey, { userId: ctx.userId, company }, { form, locale: ctx.locale, provider, metaAccount: accounts.find((a) => a.platform === "meta_ads" && a.status === "connected")?.id ?? null });
  if (!made.ok) return error(made.error);
  const saved = await loadKit(db, company.id);
  const { kit } = made;
  const answer: PreparedAds & Record<string, unknown> = {
    ready: true,
    draft: saved!.updated_at.toISOString(),
    daily_budget: budget,
    last_day: end,
    warnings: await findWarnings(made.form, kit.search),
    page_was_read: kit.pageRead,
    not_prepared: kit.problems,
    connected_channels: connected,
    not_connected_channels: KIT_CHANNELS.filter((c) => !connected.includes(c)),
    pictures_in_library: media.length,
    search_ad: kit.search && { headlines: kit.search.groups[0]?.headlines.slice(0, 3), people_type: kit.search.groups.flatMap((g) => g.keywords.slice(0, 4)).slice(0, 10) },
    feed_ad: kit.feed && { headline: kit.feed.headline, text: kit.feed.text },
    now: "The card with these ads is under your answer. Nothing is created or spent yet. In two or three sentences say for whom and where the ads are, what to check, and what is missing (warnings, a channel that is not connected, a picture for Facebook). Do not repeat the texts. Never say that the ads are created or running: only the person's buttons do that.",
  };
  return JSON.stringify(answer);
}

/** The plain rules of the check before launch: words, places and the page have to fit together. */
async function findWarnings(form: Parameters<typeof prepareKit>[3]["form"], search: unknown): Promise<PreparedAds["warnings"]> {
  if (!search) return [];
  // "traffic": the phone is asked for in the card.
  const ad = readSearchAd("google_ads", { account: "", link: form.link, goal: "traffic", phone: "", budget: "", end: "", where: { area: "custom", places: form.places, radius: form.radius, hours: false, days: [], fromHour: 0, toHour: 24 }, plan: fillPlan(search) });
  if (!ad.ok) return [ad.problem];
  return ruleFindings(ad.value, await readSitePage(ad.value.link)).flatMap((f) => (f.problem ? [f.problem] : []));
}
