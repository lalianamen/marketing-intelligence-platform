import "server-only";
import type { Queryable } from "../db";
import type { ServerConfig } from "../config";
import { decryptSecret, encryptSecret, redact } from "../crypto";
import { parseEbayCreds } from "../connectors/ebay";
import { parseShopifyCreds } from "../connectors/shopify";
import { parseWooCreds } from "../connectors/woocommerce";
import { fileLink } from "../studio/fileLink";
import { downloadBytes, signedDownloadUrls } from "../studio/storage";
import { assertPublicHost } from "../net/publicUrl";
import type { CatalogProduct } from "../../lib/catalog";
import { checkListing, chosenImages, type ListingImage } from "../../lib/marketplaceRules";
import { CHANNEL_LABEL, effectivePriceQty, listingTags, PUBLISH_CHANNELS, type ListingSettings, type PublishChannel } from "../../lib/publish";
import { EbayPublisher } from "./ebay";
import { EtsyPublisher } from "./etsy";
import { ShopifyPublisher } from "./shopify";
import { WooPublisher } from "./woocommerce";
import { type Downloader, PublishError, type PublishAdapter } from "./types";

import { AmazonPublisher } from "./amazon";
import { WalmartPublisher } from "./walmart";
import { parseAmazonCreds } from "../connectors/amazon";
import { parseWalmartCreds } from "../connectors/walmart";
// Publishing a catalog product to one marketplace connection. The connection is the one made in
// Connectors (the same sign-in feeds the numbers); its settings for each product are saved in
// catalog_listings, and every publish records the result there.

export interface PublishTarget {
  connectionId: string;
  channel: PublishChannel;
  name: string;
  status: string;
  scopes: string[];
}

export interface Listing {
  id: string;
  connectionId: string;
  channel: PublishChannel;
  settings: ListingSettings;
  status: "draft" | "publishing" | "published" | "failed" | "ended";
  state: Record<string, unknown>;
  externalId: string | null;
  externalUrl: string | null;
  error: string | null;
  publishedAt: string | null;
  /** Last time stock and price were sent (shared stock) and why the last send failed. */
  syncedAt: string | null;
  syncError: string | null;
}

export async function publishTargets(db: Queryable, companyId: string): Promise<PublishTarget[]> {
  const r = await db.query<{ id: string; provider_id: PublishChannel; external_account_name: string | null; status: string; scopes: string[] | null }>(
    `select id, provider_id, external_account_name, status, scopes from public.company_connections
      where company_id = $1 and mode = 'live' and status <> 'disconnected' and provider_id = any($2::text[]) order by provider_id, created_at`,
    [companyId, [...PUBLISH_CHANNELS]],
  );
  return r.rows.map((x) => ({ connectionId: x.id, channel: x.provider_id, name: x.external_account_name ?? x.provider_id, status: x.status, scopes: x.scopes ?? [] }));
}

export async function listingsFor(db: Queryable, companyId: string, productId: string): Promise<Listing[]> {
  const r = await db.query<{ id: string; connection_id: string; channel: PublishChannel; settings: ListingSettings; status: Listing["status"]; state: Record<string, unknown>; external_id: string | null; external_url: string | null; error: string | null; published_at: Date | null; synced_at: Date | null; sync_error: string | null }>(
    `select * from public.catalog_listings where company_id = $1 and product_id = $2`,
    [companyId, productId],
  );
  return r.rows.map((x) => ({
    id: x.id,
    connectionId: x.connection_id,
    channel: x.channel,
    settings: x.settings ?? {},
    status: x.status,
    state: x.state ?? {},
    externalId: x.external_id,
    externalUrl: x.external_url,
    error: x.error,
    publishedAt: x.published_at ? new Date(x.published_at).toISOString() : null,
    syncedAt: x.synced_at ? new Date(x.synced_at).toISOString() : null,
    syncError: x.sync_error,
  }));
}

export async function saveListingSettings(
  db: Queryable,
  ctx: { workspaceId: string; companyId: string; userId: string },
  productId: string,
  target: PublishTarget,
  settings: ListingSettings,
): Promise<void> {
  await db.query(
    `insert into public.catalog_listings (workspace_id, company_id, product_id, connection_id, channel, settings, created_by)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (product_id, connection_id) do update set settings = excluded.settings, updated_at = now()`,
    [ctx.workspaceId, ctx.companyId, productId, target.connectionId, target.channel, JSON.stringify(settings), ctx.userId],
  );
}

/** The marketplace's publisher for this connection (its sign-in decrypted for this call only). */
export async function adapterFor(db: Queryable, cfg: ServerConfig, target: PublishTarget): Promise<PublishAdapter> {
  if (!cfg.tokenEncryptionKey) throw new PublishError("The server cannot read stored sign-ins (TOKEN_ENCRYPTION_KEY is missing).");
  const secret = (await db.query<{ ciphertext: string }>(`select ciphertext from public.connection_secrets where connection_id = $1`, [target.connectionId])).rows[0];
  if (!secret) throw new PublishError("This connection has no stored sign-in. Reconnect it in Connectors.", true);
  const plain = decryptSecret(secret.ciphertext, cfg.tokenEncryptionKey, target.connectionId);
  if (target.channel === "ebay") {
    if (!cfg.commerce?.ebay) throw new PublishError("eBay is not set up on this platform yet (Platform setup → eBay).");
    const c = parseEbayCreds(plain);
    return new EbayPublisher({ app: cfg.commerce.ebay, refreshToken: c.refreshToken, marketplace: c.marketplace, scopes: target.scopes });
  }
  if (target.channel === "shopify") {
    try {
      return new ShopifyPublisher({ creds: parseShopifyCreds(plain) });
    } catch {
      throw new PublishError("The stored Shopify keys cannot be read. Connect Shopify again.", true);
    }
  }
  if (target.channel === "woocommerce") {
    try {
      return new WooPublisher({ creds: parseWooCreds(plain), scopes: target.scopes });
    } catch {
      throw new PublishError("The stored WooCommerce key cannot be read. Connect WooCommerce again.", true);
    }
  }
  if (target.channel === "amazon_seller") {
    let creds;
    try {
      creds = parseAmazonCreds(plain);
    } catch {
      throw new PublishError("The stored Amazon keys cannot be read. Connect Amazon again.", true);
    }
    const marketplaceId = (await db.query<{ external_account_id: string }>(`select external_account_id from public.company_connections where id = $1`, [target.connectionId])).rows[0]?.external_account_id || "ATVPDKIKX0DER";
    return new AmazonPublisher({ creds, marketplaceId });
  }
  if (target.channel === "walmart_seller") {
    try {
      return new WalmartPublisher({ creds: parseWalmartCreds(plain) });
    } catch {
      throw new PublishError("The stored Walmart keys cannot be read. Connect Walmart again.", true);
    }
  }
  if (!cfg.commerce?.etsy) throw new PublishError("Etsy is not set up on this platform yet (Platform setup → Etsy).");
  const shopId = (await db.query<{ external_account_id: string }>(`select external_account_id from public.company_connections where id = $1`, [target.connectionId])).rows[0]?.external_account_id ?? "";
  const key = cfg.tokenEncryptionKey;
  return new EtsyPublisher({
    app: cfg.commerce.etsy,
    refreshToken: plain,
    shopId,
    scopes: target.scopes,
    saveRefreshToken: async (t) => {
      await db.query(`update public.connection_secrets set ciphertext = $2, updated_at = now() where connection_id = $1`, [target.connectionId, encryptSecret(t, key, target.connectionId)]);
    },
  });
}

/** The product's photos with what is known about them: library files (links valid 7 days, size, format) and its own links. */
export async function productImageList(db: Queryable, cfg: ServerConfig, companyId: string, p: CatalogProduct): Promise<ListingImage[]> {
  const out: ListingImage[] = [];
  if (p.mediaIds.length && cfg.tokenEncryptionKey) {
    const r = await db.query<{ id: string; file_name: string; storage_path: string; mime: string; width: number | null; height: number | null; size_bytes: string | number }>(
      `select id, file_name, storage_path, mime, width, height, size_bytes from public.studio_media where company_id = $1 and id = any($2::uuid[]) and kind = 'image'`,
      [companyId, p.mediaIds],
    );
    const byId = new Map(r.rows.map((m) => [m.id, m]));
    const thumbs = await signedDownloadUrls(r.rows.map((m) => m.storage_path)).catch(() => new Map<string, string>());
    for (const id of p.mediaIds) {
      const m = byId.get(id);
      if (!m) continue;
      out.push({ key: id, url: fileLink(cfg.appUrl, cfg.tokenEncryptionKey, m, 7 * 24 * 3600), name: m.file_name, thumb: thumbs.get(m.storage_path) ?? null, width: m.width, height: m.height, sizeBytes: Number(m.size_bytes), mime: m.mime });
    }
  }
  for (const u of p.imageUrls) out.push({ key: u, url: u, name: decodeURIComponent(new URL(u).pathname.split("/").pop() || u).slice(0, 60), thumb: u });
  return out;
}

/** Picture links for one marketplace: the photos chosen for it (in order), else all, at most what it takes. */
export async function productImages(db: Queryable, cfg: ServerConfig, companyId: string, p: CatalogProduct, channel: PublishChannel, chosen?: string[]): Promise<string[]> {
  return chosenImages(await productImageList(db, cfg, companyId, p), chosen, channel).map((i) => i.url);
}

const MAX_IMAGE = 10 * 1024 * 1024;

/** Reads a picture for upload: library files straight from storage, other links only from public hosts. */
export function downloader(db: Queryable, cfg: ServerConfig, companyId: string): Downloader {
  return async (url) => {
    const own = /\/api\/studio\/file\/([0-9a-f-]{36})\./.exec(url);
    if (own && url.startsWith(cfg.appUrl.replace(/\/$/, ""))) {
      const m = (await db.query<{ storage_path: string; mime: string; file_name: string }>(`select storage_path, mime, file_name from public.studio_media where company_id = $1 and id = $2`, [companyId, own[1]])).rows[0];
      if (!m) throw new PublishError("A picture is no longer in the Media library.");
      return { bytes: new Uint8Array(await downloadBytes(m.storage_path)), type: m.mime, name: m.file_name };
    }
    try {
      await assertPublicHost(url);
    } catch {
      throw new PublishError(`This picture link cannot be read: ${url.slice(0, 100)}`);
    }
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) }).catch(() => null);
    const type = res?.headers.get("content-type") ?? "";
    if (!res?.ok || !/^image\/(jpeg|png|gif|webp)/.test(type)) throw new PublishError(`This picture link does not give a JPEG/PNG/GIF picture: ${url.slice(0, 100)}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_IMAGE) throw new PublishError("A picture is larger than 10 MB.");
    return { bytes, type: type.split(";")[0]!, name: new URL(url).pathname.split("/").pop() || "picture.jpg" };
  };
}

/** Publish (or update) one product on one marketplace and record the outcome. */
export async function publishListing(
  db: Queryable,
  cfg: ServerConfig,
  ctx: { workspaceId: string; companyId: string; userId: string },
  p: CatalogProduct,
  target: PublishTarget,
  settings: ListingSettings,
): Promise<{ ok: true; url: string | null } | { ok: false; message: string; reconnect: boolean }> {
  await saveListingSettings(db, ctx, p.id, target, settings);
  const state = (await db.query<{ state: Record<string, unknown> }>(`select state from public.catalog_listings where product_id = $1 and connection_id = $2`, [p.id, target.connectionId])).rows[0]?.state ?? {};
  await db.query(`update public.catalog_listings set status = 'publishing', attempts = attempts + 1, updated_at = now() where product_id = $1 and connection_id = $2`, [p.id, target.connectionId]);
  try {
    const adapter = await adapterFor(db, cfg, target);
    if (adapter.needsReconnect()) throw new PublishError(`Reconnect ${CHANNEL_LABEL[target.channel]} once to allow publishing (Connectors → the connector → Reconnect).`, true);
    const list = await productImageList(db, cfg, ctx.companyId, p);
    const chosen = chosenImages(list, settings.images, target.channel);
    const check = checkListing(target.channel, {
      title: settings.title?.trim() || p.title,
      description: settings.description?.trim() || p.description,
      price: effectivePriceQty(p, settings).price,
      tags: listingTags(settings),
      images: chosen,
      chosenCount: settings.images?.length,
      available: list.length,
    });
    if (check.problems.length) throw new PublishError(`${CHANNEL_LABEL[target.channel]}: ${check.problems.map((x) => fill(x.text, x.vars)).join(" ")}`);
    const images = chosen.map((i) => i.url);
    const r = await adapter.publish(p, settings, images, state, downloader(db, cfg, ctx.companyId));
    await db.query(
      `update public.catalog_listings set status = 'published', state = $3, external_id = $4, external_url = $5, error = null, published_at = now(), updated_at = now(),
         synced_at = now(), sync_error = null
        where product_id = $1 and connection_id = $2`,
      [p.id, target.connectionId, JSON.stringify({ ...r.state, syncedQty: effectivePriceQty(p, settings).quantity, syncedPrice: effectivePriceQty(p, settings).price }), r.externalId.slice(0, 200), r.url],
    );
    return { ok: true, url: r.url };
  } catch (e) {
    const err = e instanceof PublishError ? e : new PublishError("Publishing failed. Please try again.");
    if (!(e instanceof PublishError)) console.error(JSON.stringify({ level: "warn", msg: "publish.failed", channel: target.channel, error: redact((e as Error).message ?? "") }));
    await db.query(
      `update public.catalog_listings set status = 'failed', error = $3, state = coalesce($4::jsonb, state), updated_at = now() where product_id = $1 and connection_id = $2`,
      [p.id, target.connectionId, err.message.slice(0, 1000), err.state ? JSON.stringify(err.state) : null],
    );
    return { ok: false, message: err.message, reconnect: err.reconnect };
  }
}

/** Keeps the category's field list on the listing, so the product table can show what each marketplace takes. */
export async function rememberSchema(db: Queryable, companyId: string, productId: string, connectionId: string, fields: { key: string; label: string; required: boolean }[]): Promise<void> {
  const schema = fields.slice(0, 80).map((f) => ({ key: f.key.slice(0, 200), label: f.label.slice(0, 200), required: f.required }));
  await db.query(
    `update public.catalog_listings set settings = jsonb_set(settings, '{schema}', $4::jsonb)
      where company_id = $1 and product_id = $2 and connection_id = $3 and settings->'schema' is distinct from $4::jsonb`,
    [companyId, productId, connectionId, JSON.stringify(schema)],
  );
}

const fill = (text: string, vars: Record<string, string | number> = {}) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
