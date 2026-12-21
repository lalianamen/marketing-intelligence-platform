import { tk } from "./i18n";

// All orders from every store and marketplace in one list: plain status groups and a tracking link.

export type OrderGroup = "open" | "shipped" | "delivered" | "cancelled" | "refunded";

export const ORDER_GROUPS: { id: OrderGroup | "all"; label: string }[] = [
  { id: "all", label: tk("All") },
  { id: "open", label: tk("To ship") },
  { id: "shipped", label: tk("Shipped") },
  { id: "delivered", label: tk("Delivered") },
  { id: "cancelled", label: tk("Cancelled") },
  { id: "refunded", label: tk("Refunded") },
];

/** One plain group from the store's own status words (Shopify, eBay, Etsy, Amazon, Walmart, Mirakl, WooCommerce). */
export function orderGroup(status: string | null, cancelled: boolean, refunds = 0, sales = 0): OrderGroup {
  const s = (status ?? "").toLowerCase();
  if (cancelled || /cancel|void|failed|refused|rejected/.test(s)) return "cancelled";
  if ((sales > 0 && refunds >= sales) || /refund/.test(s)) return "refunded";
  if (/deliver|complete|closed|received/.test(s)) return "delivered";
  if (/ship|fulfilled|in transit|sent/.test(s) && !/unfulfilled|not started|unshipped|waiting/.test(s)) return "shipped";
  return "open";
}

/** Link to the carrier's tracking page; unknown carrier → a web search of the number. */
export function trackingUrl(tracking: string | null): string | null {
  const t = (tracking ?? "").trim();
  if (!t) return null;
  const num = t.split(/\s+/).pop()!;
  if (!/^[A-Za-z0-9-]{6,40}$/.test(num)) return null;
  const e = encodeURIComponent(num);
  const low = t.toLowerCase();
  if (low.includes("usps") || /^9[2-5]\d{20}$/.test(num)) return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${e}`;
  if (low.includes("ups") || /^1Z[0-9A-Z]{16}$/i.test(num)) return `https://www.ups.com/track?tracknum=${e}`;
  if (low.includes("fedex") || /^\d{12}$|^\d{15}$/.test(num)) return `https://www.fedex.com/fedextrack/?trknbr=${e}`;
  if (low.includes("dhl")) return `https://www.dhl.com/us-en/home/tracking/tracking-express.html?tracking-id=${e}`;
  return `https://www.google.com/search?q=${e}`;
}
