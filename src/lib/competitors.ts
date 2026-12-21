// Competitor prices and positions on eBay / Amazon search: one search result list → where the
// seller's own listing stands and what the others charge.

export interface SearchHit {
  rank: number;
  /** eBay item id / Amazon ASIN. */
  id: string;
  title: string;
  price: number | null;
  currency: string | null;
  seller: string | null;
  url: string | null;
}

export interface Snapshot {
  position: number | null;
  ownPrice: number | null;
  minPrice: number | null;
  medianPrice: number | null;
  currency: string | null;
  /** The first competitors (not the seller's own). */
  top: SearchHit[];
}

/** "v1|123456|0" → "123456"; ASINs and plain ids stay as they are. */
export const plainId = (id: string) => (/^v1\|(\d+)\|/.exec(id)?.[1] ?? id).trim().toLowerCase();

/** own_ref: several ids / seller names, separated by commas or spaces. */
export function ownRefs(ref: string | null): string[] {
  return (ref ?? "").split(/[\s,]+/).map((x) => plainId(x)).filter(Boolean).slice(0, 20);
}

export function isOwn(h: SearchHit, refs: string[]): boolean {
  return refs.includes(plainId(h.id)) || (h.seller ? refs.includes(h.seller.toLowerCase()) : false);
}

export function snapshot(hits: SearchHit[], ownRef: string | null): Snapshot {
  const refs = ownRefs(ownRef);
  const own = hits.find((h) => isOwn(h, refs)) ?? null;
  const others = hits.filter((h) => !isOwn(h, refs));
  const prices = others.map((h) => h.price).filter((p): p is number => p !== null && p > 0).sort((a, b) => a - b);
  const median = prices.length ? (prices.length % 2 ? prices[(prices.length - 1) / 2]! : (prices[prices.length / 2 - 1]! + prices[prices.length / 2]!) / 2) : null;
  return {
    position: own?.rank ?? null,
    ownPrice: own?.price ?? null,
    minPrice: prices[0] ?? null,
    medianPrice: median === null ? null : Math.round(median * 100) / 100,
    currency: hits.find((h) => h.currency)?.currency ?? null,
    top: others.slice(0, 10),
  };
}

/** Plain advice from the latest snapshot. */
export function priceVerdict(s: { ownPrice: number | null; minPrice: number | null; medianPrice: number | null }): "cheapest" | "below_median" | "above_median" | "unknown" {
  if (s.ownPrice === null || s.medianPrice === null) return "unknown";
  if (s.minPrice !== null && s.ownPrice <= s.minPrice) return "cheapest";
  return s.ownPrice <= s.medianPrice ? "below_median" : "above_median";
}
