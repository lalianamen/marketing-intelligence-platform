import { DEFAULT_AD_OPTIONS, parseAdOptions, type MetaCategory, type Named } from "./adOptions";
import { DEFAULT_FINE } from "./searchFine";
import { FEED, KIT_CHANNELS, type KitChannel } from "./audience";

// "Create everything ticked": what the page sends, read again on the server.

export interface KitOrder {
  channels: { channel: KitChannel; account: string; budget: string }[];
  phone: string;
  /** YYYY-MM-DD or "". */
  end: string;
  /** Checked by readPlan where the search ad is made. */
  search: unknown;
  feed: { mediaId: string; headline: string; text: string; interests: Named[]; category: MetaCategory };
}

const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;

export function readOrder(raw: unknown): KitOrder {
  const o = obj(raw);
  const f = obj(o.feed);
  const channels: KitOrder["channels"] = [];
  for (const c of Array.isArray(o.channels) ? o.channels.map(obj) : []) {
    const channel = KIT_CHANNELS.find((k) => k === c.channel);
    if (channel && !channels.some((x) => x.channel === channel)) channels.push({ channel, account: String(c.account ?? ""), budget: String(c.budget ?? "").slice(0, 20) });
  }
  const set = parseAdOptions({
    pixel: "", event: "", messageTo: "", button: "", resultPrice: "", include: [], exclude: [], excludePlaces: "", widen: "",
    category: String(f.category ?? ""), interests: (Array.isArray(f.interests) ? f.interests : []).map((i) => JSON.stringify(i ?? null)),
  });
  const { interests, category } = set.ok ? set.value : DEFAULT_AD_OPTIONS;
  return {
    channels, phone: String(o.phone ?? "").trim().slice(0, 30), end: String(o.end ?? "").slice(0, 10), search: o.search,
    feed: { mediaId: String(f.mediaId ?? ""), headline: String(f.headline ?? "").trim().slice(0, 200), text: String(f.text ?? "").trim().slice(0, FEED.text * 2), interests, category },
  };
}

/** The edited words and texts plus the usual settings: same meaning, no price limit for a click. */
export const fillPlan = (search: unknown) => ({ ...obj(search), match: "PHRASE", maxClick: "", fine: DEFAULT_FINE });
