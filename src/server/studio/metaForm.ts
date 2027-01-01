import "server-only";
import type { CampaignGoal } from "@/lib/studio/platforms";
import { adOptionsFromStored } from "@/lib/studio/adOptions";
import type { VariantSettings } from "@/lib/studio/variantForm";
import type { PaymentInfo } from "@/lib/studio/payment";
import type { Queryable } from "../db";
import { getLocale } from "../i18n";
import { loadConfigWithKeys } from "../platformKeys";
import { usableAccount } from "./accounts";
import { StudioError } from "./http";
import { metaLeadsUrl } from "@/lib/studio/guides";
import { metaAudienceSize, metaCampaignStats, metaChoices, metaPayment, searchMetaInterests, type MetaAdStats, type MetaChoices } from "./meta";
import { googlePayment, searchGoogleInterests } from "./google";
import { microsoftPayment } from "./microsoftAds";
import { googleAdsCfg, metaApp, microsoftAdsCfg } from "./platformCalls";

// What the ad form and the list of placed ads ask Meta while the person looks at them.
// Every call goes through the company's own connected ad account.

async function open(db: Queryable, companyId: string, accountId: string) {
  const cfg = await loadConfigWithKeys();
  const account = await usableAccount(db, cfg, companyId, accountId);
  if (account.platform !== "meta_ads") throw new StudioError("invalid", "not a Meta ad account");
  return { app: metaApp(cfg), account };
}

export async function loadMetaChoices(db: Queryable, companyId: string, accountId: string): Promise<MetaChoices> {
  const { app, account } = await open(db, companyId, accountId);
  const choices = await metaChoices(fetch, app, account);
  return { ...choices, leads: { ...choices.leads, allowUrl: metaLeadsUrl(companyId) } };
}

export async function interestSearch(db: Queryable, companyId: string, accountId: string, q: string, locale?: "en_US" | "ru_RU") {
  const cfg = await loadConfigWithKeys();
  const any = await usableAccount(db, cfg, companyId, accountId);
  if (any.platform === "google_ads") return searchGoogleInterests(fetch, googleAdsCfg(cfg), any, q);
  const { app, account } = await open(db, companyId, accountId);
  return searchMetaInterests(fetch, app, account.token, q, locale ?? (/[а-яё]/i.test(q) || (await getLocale()) === "ru" ? "ru_RU" : "en_US"));
}

/** null: Meta gives no number for these settings (small own audiences). */
export type AudienceSize = { from: number; to: number } | null;

export async function audienceSize(db: Queryable, companyId: string, accountId: string, set: VariantSettings): Promise<AudienceSize> {
  const { app, account } = await open(db, companyId, accountId);
  return metaAudienceSize(fetch, app, account, set.targeting, set.options);
}

export async function campaignStats(db: Queryable, companyId: string, c: { account_id: string; goal: string; options: Record<string, unknown> | null; campaign_ref: string; ad_ref: string | null }): Promise<MetaAdStats> {
  const { app, account } = await open(db, companyId, c.account_id);
  return metaCampaignStats(fetch, app, account.token, { campaign: c.campaign_ref, ad: c.ad_ref }, c.goal as CampaignGoal, adOptionsFromStored(c.options).event);
}

/** Can the ad account pay for ads (see lib/studio/payment.ts)? */
export async function paymentInfo(db: Queryable, companyId: string, accountId: string): Promise<PaymentInfo> {
  const cfg = await loadConfigWithKeys();
  const account = await usableAccount(db, cfg, companyId, accountId);
  if (account.platform === "meta_ads") return metaPayment(fetch, metaApp(cfg), account);
  if (account.platform === "google_ads") return googlePayment(fetch, googleAdsCfg(cfg), account);
  if (account.platform === "microsoft_ads") return microsoftPayment(fetch, microsoftAdsCfg(cfg), account);
  return { state: "unknown" };
}
