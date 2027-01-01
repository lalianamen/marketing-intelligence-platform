import "server-only";
import { LOCALES, translate, type Locale } from "@/lib/i18n";
import type { ProviderId } from "@/lib/assistant/providers";
import { checkPrompt, readCheck, ruleFindings, type AdToCheck, type Finding } from "@/lib/studio/adCheck";
import type { Queryable } from "../db";
import { askAi } from "../listingAi";
import { readSitePage } from "./siteText";

// The check before a search ad is made (see src/lib/studio/adCheck.ts). Any page that makes search ads can call it.

export interface AdCheck {
  findings: Finding[];
  /** off: no AI connected; failed: it did not answer, only the plain rules looked at the ad. */
  ai: "ok" | "off" | "failed";
  why?: string;
}

export async function checkSearchAd(
  db: Queryable,
  encKey: string,
  who: { userId: string; company: { name: string } },
  x: { ad: AdToCheck; provider: ProviderId | null; locale: Locale },
): Promise<AdCheck> {
  const page = await readSitePage(x.ad.link);
  const rules = ruleFindings(x.ad, page);
  if (!x.provider) return { findings: rules, ai: "off" };
  const r = await askAi(db, encKey, who.userId, x.provider, checkPrompt({
    company: who.company.name, ad: x.ad, page,
    explainIn: x.locale === "ru" ? "Russian" : (LOCALES.find((l) => l.code === x.locale)?.label ?? "English"),
    known: rules.map((f) => translate("en", f.problem!.text, f.problem!.vars)),
  }));
  if (!r.ok) return { findings: rules, ai: "failed", why: r.message };
  const more = readCheck(r.text, x.ad, page);
  return more ? { findings: [...rules, ...more], ai: "ok" } : { findings: rules, ai: "failed" };
}
