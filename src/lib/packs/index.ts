import { BUSINESS_TYPES, type BusinessType } from "../businessTypes";
import { LOCAL_PACK } from "./local";
import { OTHER_PACK } from "./other";
import { PRODUCTS_PACK } from "./products";
import { SAAS_PACK } from "./saas";
import type { BusinessPack, PackId, PackNiche } from "./types";

export type { BusinessPack, PackId, PackNiche, PackSource } from "./types";

/** The three directions, then "Other", in the order they are offered. */
export const PACKS: BusinessPack[] = [SAAS_PACK, LOCAL_PACK, PRODUCTS_PACK, OTHER_PACK];

const BY_TYPE = new Map<string, BusinessPack>(PACKS.flatMap((p) => p.types.map((bt) => [bt, p] as const)));

/** The pack of a company's business type (unknown types → Other). */
export function packFor(businessType: string | null | undefined): BusinessPack {
  return BY_TYPE.get(businessType ?? "") ?? OTHER_PACK;
}

/** The narrower kind of business, from the pack and the Industry text (null when none fits). */
export function nicheFor(businessType: string | null | undefined, industry: string | null | undefined): PackNiche | null {
  const text = (industry ?? "").trim();
  if (!text) return null;
  return packFor(businessType).niches?.find((n) => n.match.test(text)) ?? null;
}

/** AI notes and ready questions: the pack's, with the niche's added (notes) or instead (questions). */
export function assistantHints(businessType: string | null | undefined, industry: string | null | undefined): { notes: string[]; questions: string[] } {
  const pack = packFor(businessType);
  const niche = nicheFor(businessType, industry);
  return { notes: [...(businessType ? pack.assistantNotes : []), ...(niche?.assistantNotes ?? [])], questions: niche?.starterQuestions ?? pack.starterQuestions };
}

export function packById(id: PackId): BusinessPack {
  return PACKS.find((p) => p.id === id) ?? OTHER_PACK;
}

/** Every business type belongs to exactly one pack (checked by tests). */
export function typesWithoutPack(): BusinessType[] {
  return BUSINESS_TYPES.filter((bt) => !BY_TYPE.has(bt));
}
