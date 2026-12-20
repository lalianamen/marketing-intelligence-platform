import type { Block } from "../boards";
import type { BusinessType } from "../businessTypes";
import type { CampaignGoal } from "../studio/platforms";

// A business pack: what a company of one direction gets ready-made. The data model is the same
// for every company; a pack only changes what is suggested and shown first. Each direction lives
// in its own file (saas.ts, local.ts, products.ts, other.ts) so it can grow on its own.

export type PackId = "saas" | "local" | "products" | "other";

/** One step of the pack's "what to connect" list. */
export interface PackSource {
  /** connector_providers.id, or "manual" for results typed in by hand. */
  provider: string;
  label: string;
  /** What it gives this kind of business, in one line. */
  why: string;
  /** Where to connect it. */
  href: string;
  /** Not built yet: shown as "coming", with `meanwhile` as the way to get the numbers today. */
  soon?: boolean;
  meanwhile?: { label: string; href: string };
}

/** A narrower kind of business inside a pack, recognised from the company's "Industry" text. */
export interface PackNiche {
  id: string;
  label: string;
  /** Matches the Industry field, e.g. "Auto body shop", "collision repair", "кузовной ремонт". */
  match: RegExp;
  /** Extra AI notes, added after the pack's own. */
  assistantNotes: string[];
  /** Ready questions shown instead of the pack's. */
  starterQuestions: string[];
}

export interface BusinessPack {
  id: PackId;
  label: string;
  description: string;
  /** Business types (sub-types) inside this direction, in the order they are offered. */
  types: BusinessType[];
  /** What to connect, most useful first. */
  sources: PackSource[];
  /** The company dashboard's first widgets (same shape as the board templates). */
  dashboard?: Omit<Block, "id">[];
  /** Extra lines for the AI assistant about this kind of business (added to the shared prompt). */
  assistantNotes: string[];
  /** Ready questions for the AI assistant. */
  starterQuestions: string[];
  /** Narrower kinds (e.g. body shop) with their own AI notes and questions. */
  niches?: PackNiche[];
  /** Ad Studio: the goal a new ad starts with, per ad platform (when the account has no saved settings). */
  adGoal?: Partial<Record<string, CampaignGoal>>;
}
