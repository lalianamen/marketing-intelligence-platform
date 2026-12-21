import { tk } from "./i18n";

// Buyer inbox: what each marketplace gives and how long a reply may be.

export type InboxKind = "review" | "feedback" | "message";

/** Replies sent from the platform; other places are answered on the marketplace's own site. */
export function replyLimit(channel: string, kind: InboxKind): number | null {
  if (channel !== "ebay") return null;
  return kind === "feedback" ? 80 : 2000;
}

export const INBOX_SOURCES: { channel: string; label: string; gives: string }[] = [
  { channel: "ebay", label: "eBay", gives: tk("Buyer messages and feedback. Replies are sent from here.") },
  { channel: "etsy", label: "Etsy", gives: tk("Shop reviews. Etsy lets you answer only on its site.") },
  { channel: "woocommerce", label: "WooCommerce", gives: tk("Product reviews. Answer in your WordPress (link next to each).") },
  { channel: "shopify", label: "Shopify", gives: tk("Shopify gives no reviews or messages to apps. Review apps (Judge.me and others) keep them.") },
  { channel: "amazon_seller", label: "Amazon", gives: tk("Amazon gives no reviews or buyer messages to seller apps. Answer in Seller Central.") },
  { channel: "walmart_seller", label: "Walmart", gives: tk("Walmart gives no reviews or messages to seller apps. Answer in Seller Center.") },
];

export function replyPrompt(x: { channel: string; kind: InboxKind; body: string; rating: number | null; productTitle: string | null; author: string | null }, shop: string, lang: string): string {
  const limit = replyLimit(x.channel, x.kind) ?? 1000;
  const what = x.kind === "message" ? "a buyer's message" : x.kind === "feedback" ? "feedback a buyer left" : "a product review";
  return [
    `You answer ${what} for the online shop "${shop}" on ${x.channel}.`,
    x.productTitle ? `Product: ${x.productTitle}` : "",
    x.rating != null ? `Rating: ${x.rating} of 5` : "",
    x.author ? `Buyer: ${x.author}` : "",
    `Text:\n"""${x.body.slice(0, 4000)}"""`,
    "",
    `Write the seller's reply in ${lang}. Polite, warm, short, concrete. Thank them; if there is a problem, say sorry and offer a clear next step (replacement, refund, help).`,
    "Never promise what is not in the text, never ask to change a rating, no links, no email addresses or phone numbers.",
    `At most ${limit} characters. Answer with the reply text only.`,
  ].filter(Boolean).join("\n");
}

export function cleanReply(text: string, limit: number): string {
  return text.trim().replace(/^["“]|["”]$/g, "").trim().slice(0, limit);
}
