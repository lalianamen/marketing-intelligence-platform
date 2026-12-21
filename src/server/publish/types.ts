import type { CatalogProduct } from "../../lib/catalog";
import type { CategoryChoice, ListingField, ListingSettings, PublishChannel } from "../../lib/publish";

// One marketplace's publishing: it says which category, fields and settings it needs, then publishes.

export class PublishError extends Error {
  /** The sign-in must be renewed (reconnect the marketplace). */
  /** What was already made at the marketplace before the failure (kept so a retry updates it). */
  state?: Record<string, unknown>;
  constructor(message: string, readonly reconnect = false) {
    super(message);
  }
}

export interface PublishResult {
  externalId: string;
  url: string | null;
  /** Kept for the next publish (offer id, listing id, uploaded pictures…). */
  state: Record<string, unknown>;
}

export interface PublishAdapter {
  readonly channel: PublishChannel;
  /** The category may stay empty (own stores: Shopify, WooCommerce). */
  readonly categoryOptional?: boolean;
  /** The connection was made without the permission to publish: reconnect once. */
  needsReconnect(): boolean;
  categories(q: string): Promise<CategoryChoice[]>;
  /** The category's own fields (item specifics, properties). */
  fields(categoryId: string): Promise<ListingField[]>;
  /** Account settings needed to list (policies, shipping profile…), with the account's own choices. */
  options(): Promise<ListingField[]>;
  /** Pictures: public https links (eBay) — the adapter may download them (Etsy). */
  publish(p: CatalogProduct, s: ListingSettings, images: string[], state: Record<string, unknown>, download?: Downloader): Promise<PublishResult>;
  /** Sends only stock and price to a listing that is already live (shared stock). Returns state to keep. */
  updateStock(p: CatalogProduct, s: ListingSettings, state: Record<string, unknown>, quantity: number, price: number): Promise<Record<string, unknown>>;
}

/** Reads one picture (library file or public link) for marketplaces that take uploads. */
export type Downloader = (url: string) => Promise<{ bytes: Uint8Array; type: string; name: string }>;

/** Runs the rest of a publish; a failure keeps what was already made. */
export async function keepingState<T>(state: () => Record<string, unknown>, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const err = e instanceof PublishError ? e : new PublishError("Publishing failed. Please try again.");
    err.state = state();
    throw err;
  }
}
