import type { PublishChannel } from "./publish";

// What each marketplace accepts, checked before publishing so the person sees the problem here
// and not as an error from the marketplace. Checked 2026-12-21 against each marketplace's help:
//  eBay: ebay.com/help/selling/listings/photos-videos (1–24 photos, at least 500 px, up to 12 MB, title 80).
//  Etsy: 20 photos per listing since 2025 (Etsy recommends 2000 px or more; first photo at least 635 px),
//        title 140, 13 tags of up to 20 characters, price at least $0.20, $0.20 listing fee + transaction fee.
//  Shopify: help.shopify.com product media (up to 250 media per product, 20 MB, 5000 x 5000 px / 25 MP,
//        title 255, up to 250 tags).
//  WooCommerce: no own limits; the shop's WordPress upload size applies.
// Client-safe.

export interface MarketplaceRules {
  images: { min: number; max: number; minPx?: number; recommendedPx?: number; maxMB?: number; formats: string[] };
  titleMax: number;
  descriptionMax?: number;
  tags?: { max: number; length: number };
  priceMin?: number;
  /** Plain-English notes shown to the person (fees, photo advice). */
  notes: string[];
  source: string;
}

export const RULES: Record<PublishChannel, MarketplaceRules> = {
  ebay: {
    images: { min: 1, max: 24, minPx: 500, recommendedPx: 1600, maxMB: 12, formats: ["JPEG", "PNG", "GIF", "TIFF", "BMP", "WEBP", "HEIC", "AVIF"] },
    titleMax: 80,
    descriptionMax: 500000,
    notes: [
      "No logos, badges or watermarks on photos: eBay shows such listings lower in search.",
      "A used item cannot use a catalog or stock photo.",
      "Insertion fees may apply beyond the free listings each month; eBay takes a final value fee when it sells.",
    ],
    source: "https://www.ebay.com/help/selling/listings/photos-videos?id=4148",
  },
  etsy: {
    images: { min: 1, max: 20, minPx: 635, recommendedPx: 2000, maxMB: 10, formats: ["JPEG", "PNG", "GIF"] },
    titleMax: 140,
    tags: { max: 13, length: 20 },
    priceMin: 0.2,
    notes: [
      "The first photo is the thumbnail in search: at least 635 px, best 2000 px or more.",
      "Etsy charges $0.20 per listing when it goes live (renews every 4 months) and a transaction fee when it sells.",
    ],
    source: "https://www.etsy.com/seller-handbook",
  },
  shopify: {
    images: { min: 0, max: 250, maxMB: 20, recommendedPx: 2048, formats: ["JPEG", "PNG", "GIF", "WEBP", "HEIC", "TIFF", "BMP", "SVG"] },
    titleMax: 255,
    tags: { max: 250, length: 255 },
    notes: ["Photos up to 5000 x 5000 px (25 megapixels); a square 2048 x 2048 px photo looks best.", "Shopify takes no fee per product."],
    source: "https://help.shopify.com/manual/products/product-media/product-media-types",
  },
  woocommerce: {
    images: { min: 0, max: 48, formats: ["JPEG", "PNG", "GIF", "WEBP"] },
    titleMax: 200,
    notes: ["Your WordPress sets the largest photo size it accepts (Media → Add New shows it).", "WooCommerce takes no fee per product."],
    source: "https://woocommerce.com/document/managing-products/",
  },
  amazon_seller: {
    images: { min: 1, max: 9, minPx: 500, recommendedPx: 1600, maxMB: 10, formats: ["JPEG", "PNG", "GIF", "TIFF"] },
    titleMax: 200,
    descriptionMax: 2000,
    notes: [
      "The main photo: the product alone on a pure white background, filling about 85% of the picture.",
      "1000 px or more on the longest side lets buyers zoom.",
      "A product without a UPC/EAN needs a GTIN exemption from Amazon (or your own brand in Brand Registry).",
      "Amazon takes a referral fee when it sells (about 15% in most categories).",
    ],
    source: "https://sellercentral.amazon.com/help/hub/reference/external/G1881",
  },
  walmart_seller: {
    images: { min: 1, max: 10, minPx: 1000, recommendedPx: 2200, maxMB: 5, formats: ["JPEG", "PNG", "BMP"] },
    titleMax: 199,
    descriptionMax: 4000,
    notes: [
      "Walmart needs a UPC, EAN or GTIN for every item.",
      "Main photo on a white background; 2200 px squares look best.",
      "Walmart checks new items in the background: from minutes to a few hours.",
      "Walmart takes a referral fee when it sells (about 15% in most categories).",
    ],
    source: "https://marketplacelearn.walmart.com/guides/Item%20setup/Item%20content,%20imagery%20and%20media/Product-detail-page:-image-guidelines-&-requirements",
  },
};

/** One photo the listing may use: library files carry their size, links do not. */
export interface ListingImage {
  key: string;
  url: string;
  name: string;
  thumb: string | null;
  width?: number | null;
  height?: number | null;
  sizeBytes?: number | null;
  mime?: string | null;
}

const FORMAT_OF: Record<string, string> = {
  "image/jpeg": "JPEG", "image/jpg": "JPEG", "image/png": "PNG", "image/gif": "GIF", "image/webp": "WEBP", "image/heic": "HEIC",
  "image/avif": "AVIF", "image/tiff": "TIFF", "image/bmp": "BMP", "image/svg+xml": "SVG",
};

/** The photos for this marketplace: the chosen ones in their order, else all of the product's; never more than it takes. */
export function chosenImages(all: ListingImage[], chosen: string[] | undefined, channel: PublishChannel): ListingImage[] {
  const max = RULES[channel].images.max;
  if (!chosen) return all.slice(0, max);
  const byKey = new Map(all.map((i) => [i.key, i]));
  return chosen.map((k) => byKey.get(k)).filter((x): x is ListingImage => Boolean(x)).slice(0, max);
}

export interface RuleMessage {
  text: string;
  vars?: Record<string, string | number>;
}

/** Checks a listing against the marketplace's rules. Messages are English templates with {vars}, shown through t(). */
export function checkListing(
  channel: PublishChannel,
  input: { title: string; description: string; price: number | null; tags: string[]; images: ListingImage[]; chosenCount?: number; available: number },
): { problems: RuleMessage[]; warnings: RuleMessage[] } {
  const r = RULES[channel];
  const problems: RuleMessage[] = [];
  const warnings: RuleMessage[] = [];
  if (input.images.length < r.images.min) problems.push({ text: "Needs at least {n} photo(s).", vars: { n: r.images.min } });
  if (input.chosenCount !== undefined && input.chosenCount > r.images.max) problems.push({ text: "Takes at most {n} photos: {m} are chosen.", vars: { n: r.images.max, m: input.chosenCount } });
  else if (input.chosenCount === undefined && input.available > r.images.max) warnings.push({ text: "Takes at most {n} photos: the first {n} of {m} go.", vars: { n: r.images.max, m: input.available } });
  for (const img of input.images) {
    const side = Math.max(img.width ?? 0, img.height ?? 0);
    if (r.images.minPx && img.width && img.height && Math.min(img.width, img.height) < r.images.minPx) {
      problems.push({ text: "Photo {name} is {w}×{h} px: needs at least {min} px.", vars: { name: img.name, w: img.width, h: img.height, min: r.images.minPx } });
    } else if (r.images.recommendedPx && side && side < r.images.recommendedPx) {
      warnings.push({ text: "Photo {name} is {w}×{h} px: {rec} px or more looks sharper.", vars: { name: img.name, w: img.width ?? 0, h: img.height ?? 0, rec: r.images.recommendedPx } });
    }
    if (r.images.maxMB && img.sizeBytes && img.sizeBytes > r.images.maxMB * 1024 * 1024) problems.push({ text: "Photo {name} is larger than {mb} MB.", vars: { name: img.name, mb: r.images.maxMB } });
    const f = img.mime ? FORMAT_OF[img.mime.toLowerCase()] : undefined;
    if (img.mime && (!f || !r.images.formats.includes(f))) problems.push({ text: "Photo {name}: this format is not accepted (takes {list}).", vars: { name: img.name, list: r.images.formats.join(", ") } });
  }
  if (input.title.length > r.titleMax) problems.push({ text: "The title has {n} characters: at most {max}. Shorten it here (own title) or on the product.", vars: { n: input.title.length, max: r.titleMax } });
  if (r.descriptionMax && input.description.length > r.descriptionMax) problems.push({ text: "The description is longer than {max} characters.", vars: { max: r.descriptionMax } });
  if (r.tags) {
    if (input.tags.length > r.tags.max) problems.push({ text: "At most {n} tags: {m} are set.", vars: { n: r.tags.max, m: input.tags.length } });
    const long = input.tags.filter((x) => x.length > r.tags!.length);
    if (long.length) problems.push({ text: "Tags up to {n} characters each: {list}.", vars: { n: r.tags.length, list: long.slice(0, 5).join(", ") } });
  }
  if (r.priceMin !== undefined && input.price !== null && input.price < r.priceMin) problems.push({ text: "The price must be at least {min}.", vars: { min: `$${r.priceMin.toFixed(2)}` } });
  if (input.price === null) problems.push({ text: "Set a price (on the product or for this marketplace)." });
  return { problems, warnings };
}
