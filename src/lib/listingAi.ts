import type { CatalogProduct } from "./catalog";
import type { PublishChannel } from "./publish";
import { CHANNEL_LABEL } from "./publish";
import { RULES } from "./marketplaceRules";

// AI for listings: the request that asks an AI for a title, description and tags that fit one
// marketplace's rules (in a chosen language), and reading its answer safely.

export const LISTING_LANGUAGES = [
  { id: "en", label: "English" },
  { id: "es", label: "Español" },
  { id: "ru", label: "Русский" },
  { id: "hy", label: "Հայերեն" },
  { id: "fr", label: "Français" },
  { id: "de", label: "Deutsch" },
  { id: "it", label: "Italiano" },
  { id: "pt", label: "Português" },
  { id: "zh", label: "中文" },
  { id: "ja", label: "日本語" },
  { id: "ko", label: "한국어" },
] as const;
export type ListingLanguage = (typeof LISTING_LANGUAGES)[number]["id"];

export interface ListingText {
  title: string;
  description: string;
  tags: string[];
}

const DESCRIPTION_GOAL: Record<PublishChannel, number> = { ebay: 4000, etsy: 3000, shopify: 3000, woocommerce: 3000, amazon_seller: 2000, walmart_seller: 3000 };

export function listingPrompt(p: CatalogProduct, channel: PublishChannel, lang: ListingLanguage, current: { title?: string; description?: string; tags?: string[] }): string {
  const r = RULES[channel];
  const language = LISTING_LANGUAGES.find((l) => l.id === lang)?.label ?? "English";
  const facts = [
    `Title now: ${current.title || p.title}`,
    `Description now: ${(current.description || p.description || "(none)").slice(0, 6000)}`,
    p.brand && `Brand: ${p.brand}`,
    `Condition: ${p.condition}`,
    p.price !== null && `Price: ${p.price} ${p.currency}`,
    p.mpn && `MPN: ${p.mpn}`,
    p.weightLb && `Weight: ${p.weightLb} lb`,
    Object.values(p.dimensionsIn).some(Boolean) && `Size (in): ${["length", "width", "height"].map((k) => p.dimensionsIn[k as "length"] ?? "?").join(" × ")}`,
    ...Object.entries(p.attributes).slice(0, 40).map(([k, v]) => `${k}: ${v}`),
    current.tags?.length && `Tags now: ${current.tags.join(", ")}`,
  ].filter(Boolean);
  const tagRule = r.tags ? `Up to ${r.tags.max} tags, each at most ${r.tags.length} characters, the words buyers type in ${CHANNEL_LABEL[channel]} search.` : channel === "ebay" ? "No tags (return an empty list)." : "Up to 13 short tags buyers would search for.";
  return [
    "This is a writing task, not a data question: no tools are needed.",
    `Write a product listing for ${CHANNEL_LABEL[channel]} in ${language}.`,
    "Rules:",
    `- Title: at most ${r.titleMax} characters; the words buyers search for first (product type, brand, key feature, size/color). No ALL CAPS, no emojis, no promo words like "best" or "sale".`,
    `- Description: plain text, short paragraphs and simple "- " bullet lines, about ${Math.round(DESCRIPTION_GOAL[channel] / 2)}–${DESCRIPTION_GOAL[channel]} characters: what it is, who it is for, key features, size and materials, what is included, care. Only facts given below: do not invent sizes, materials, certifications or warranties.`,
    `- Tags: ${tagRule}`,
    `- If the facts are in another language, translate them into ${language}. Keep brand names, model numbers and units.`,
    'Answer with JSON only, nothing else: {"title": "...", "description": "...", "tags": ["..."]}',
    "",
    "Product facts:",
    ...facts.map((f) => `- ${f}`),
  ].join("\n");
}

/** The AI's answer → a listing that fits the marketplace (cut to its limits). */
export function parseListingText(answer: string, channel: PublishChannel): ListingText | null {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let j: unknown;
  try {
    j = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!j || typeof j !== "object") return null;
  const o = j as Record<string, unknown>;
  const r = RULES[channel];
  const title = typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim().slice(0, r.titleMax) : "";
  const description = typeof o.description === "string" ? o.description.trim().slice(0, Math.min(r.descriptionMax ?? 50000, 50000)) : "";
  if (!title || !description) return null;
  const max = r.tags?.max ?? (channel === "ebay" ? 0 : 13);
  const len = r.tags?.length ?? 60;
  const tags = (Array.isArray(o.tags) ? o.tags : [])
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.replace(/[|,]/g, " ").replace(/\s+/g, " ").trim().slice(0, len).trim())
    .filter(Boolean)
    .filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)
    .slice(0, max);
  return { title, description, tags };
}
