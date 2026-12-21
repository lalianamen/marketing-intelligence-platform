import "server-only";
import type { Queryable } from "./db";
import type { CatalogProduct, ProductInput } from "../lib/catalog";

// Product catalog storage. Callers check the person's access to the company first
// (getManageContext / getCompanyContext); every query is scoped by company_id.

interface Row {
  id: string;
  sku: string;
  title: string;
  description: string;
  brand: string;
  condition: CatalogProduct["condition"];
  price: string | null;
  currency: string;
  quantity: number;
  gtin: string;
  mpn: string;
  weight_lb: string | null;
  dimensions_in: CatalogProduct["dimensionsIn"];
  media_ids: string[];
  image_urls: string[];
  attributes: Record<string, string>;
  source: CatalogProduct["source"];
  status: CatalogProduct["status"];
  updated_at: Date;
}

const toProduct = (r: Row): CatalogProduct => ({
  id: r.id,
  sku: r.sku,
  title: r.title,
  description: r.description,
  brand: r.brand,
  condition: r.condition,
  price: r.price === null ? null : Number(r.price),
  currency: r.currency,
  quantity: r.quantity,
  gtin: r.gtin,
  mpn: r.mpn,
  weightLb: r.weight_lb === null ? null : Number(r.weight_lb),
  dimensionsIn: r.dimensions_in ?? {},
  mediaIds: r.media_ids ?? [],
  imageUrls: r.image_urls ?? [],
  attributes: r.attributes ?? {},
  source: r.source,
  status: r.status,
  updatedAt: new Date(r.updated_at).toISOString(),
});

export async function listProducts(db: Queryable, companyId: string, opts: { q?: string; archived?: boolean; limit?: number } = {}): Promise<CatalogProduct[]> {
  const q = (opts.q ?? "").trim().slice(0, 100);
  const r = await db.query<Row>(
    `select * from public.catalog_products
      where company_id = $1 and status = $2
        and ($3 = '' or sku ilike '%' || $3 || '%' or title ilike '%' || $3 || '%')
      order by updated_at desc limit $4`,
    [companyId, opts.archived ? "archived" : "active", q, Math.min(opts.limit ?? 500, 2000)],
  );
  return r.rows.map(toProduct);
}

export async function getProduct(db: Queryable, companyId: string, id: string): Promise<CatalogProduct | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const r = await db.query<Row>(`select * from public.catalog_products where company_id = $1 and id = $2`, [companyId, id]);
  return r.rows[0] ? toProduct(r.rows[0]) : null;
}

const values = (p: ProductInput) => [
  p.sku, p.title, p.description, p.brand, p.condition, p.price, p.currency, p.quantity, p.gtin, p.mpn, p.weightLb,
  JSON.stringify(p.dimensionsIn), p.imageUrls, JSON.stringify(p.attributes),
];

/** Media library files of this company only (ids from a form are not trusted). */
async function ownMedia(db: Queryable, companyId: string, ids: string[]): Promise<string[]> {
  const clean = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 24);
  if (!clean.length) return [];
  const r = await db.query<{ id: string }>(`select id from public.studio_media where company_id = $1 and kind = 'image' and id = any($2::uuid[])`, [companyId, clean]);
  const ok = new Set(r.rows.map((x) => x.id));
  return clean.filter((x) => ok.has(x));
}

/** Add (id null) or change one product. Throws "duplicate_sku" when another product has the SKU. */
export async function saveProduct(
  db: Queryable,
  ctx: { workspaceId: string; companyId: string; userId: string },
  id: string | null,
  p: ProductInput,
): Promise<string> {
  const media = await ownMedia(db, ctx.companyId, p.mediaIds ?? []);
  try {
    if (id) {
      const r = await db.query<{ id: string }>(
        `update public.catalog_products set sku = $3, title = $4, description = $5, brand = $6, condition = $7, price = $8, currency = $9,
           stock_from = case when quantity is distinct from $10 then now() else stock_from end, quantity = $10, gtin = $11, mpn = $12, weight_lb = $13, dimensions_in = $14, image_urls = $15, attributes = $16, media_ids = $17, updated_at = now()
          where company_id = $1 and id = $2 returning id`,
        [ctx.companyId, id, ...values(p), media],
      );
      if (!r.rows[0]) throw new Error("not_found");
      return r.rows[0].id;
    }
    const r = await db.query<{ id: string }>(
      `insert into public.catalog_products (workspace_id, company_id, created_by, sku, title, description, brand, condition, price, currency,
         quantity, gtin, mpn, weight_lb, dimensions_in, image_urls, attributes, media_ids, source)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, 'manual') returning id`,
      [ctx.workspaceId, ctx.companyId, ctx.userId, ...values(p), media],
    );
    return r.rows[0]!.id;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new Error("duplicate_sku");
    throw e;
  }
}

/** CSV import: new SKUs are added, existing SKUs are updated (pictures from the library stay). */
export async function importProducts(
  db: Queryable,
  ctx: { workspaceId: string; companyId: string; userId: string },
  products: ProductInput[],
  source: "csv" | "store" = "csv",
): Promise<{ added: number; updated: number }> {
  let added = 0;
  let updated = 0;
  for (const p of products) {
    const r = await db.query<{ inserted: boolean }>(
      `insert into public.catalog_products (workspace_id, company_id, created_by, sku, title, description, brand, condition, price, currency,
         quantity, gtin, mpn, weight_lb, dimensions_in, image_urls, attributes, source)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       on conflict (company_id, sku) do update set title = excluded.title, description = excluded.description, brand = excluded.brand,
         condition = excluded.condition, price = excluded.price, currency = excluded.currency,
         stock_from = case when public.catalog_products.quantity is distinct from excluded.quantity then now() else public.catalog_products.stock_from end, quantity = excluded.quantity, gtin = excluded.gtin,
         mpn = excluded.mpn, weight_lb = excluded.weight_lb, dimensions_in = excluded.dimensions_in,
         image_urls = case when cardinality(excluded.image_urls) > 0 then excluded.image_urls else public.catalog_products.image_urls end,
         attributes = public.catalog_products.attributes || excluded.attributes, status = 'active', updated_at = now()
       returning (xmax = 0) as inserted`,
      [ctx.workspaceId, ctx.companyId, ctx.userId, ...values(p), source],
    );
    if (r.rows[0]?.inserted) added++;
    else updated++;
  }
  return { added, updated };
}

export async function setProductStatus(db: Queryable, companyId: string, id: string, status: "active" | "archived"): Promise<void> {
  await db.query(`update public.catalog_products set status = $3, updated_at = now() where company_id = $1 and id = $2`, [companyId, id, status]);
}

export async function deleteProduct(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`delete from public.catalog_products where company_id = $1 and id = $2`, [companyId, id]);
}

/** Library pictures of the company, for the picture picker. */
export async function libraryImages(db: Queryable, companyId: string): Promise<{ id: string; name: string; path: string }[]> {
  const r = await db.query<{ id: string; file_name: string; storage_path: string }>(
    `select id, file_name, storage_path from public.studio_media where company_id = $1 and kind = 'image' and status = 'ready' order by created_at desc limit 200`,
    [companyId],
  );
  return r.rows.map((x) => ({ id: x.id, name: x.file_name, path: x.storage_path }));
}

/**
 * Product table save: changed rows only. Existing rows keep their library pictures; their extra
 * fields become exactly the row's. A new row (no id) is added. Returns problems per row number.
 */
export async function saveTableRows(
  db: Queryable,
  ctx: { workspaceId: string; companyId: string; userId: string },
  rows: { id: string | null; product: ProductInput }[],
): Promise<{ saved: number; problems: { row: number; message: string }[] }> {
  let saved = 0;
  const problems: { row: number; message: string }[] = [];
  for (const [i, r] of rows.entries()) {
    try {
      if (r.id) {
        const u = await db.query(
          `update public.catalog_products set sku = $3, title = $4, description = $5, brand = $6, condition = $7, price = $8, currency = $9,
             stock_from = case when quantity is distinct from $10 then now() else stock_from end, quantity = $10, gtin = $11, mpn = $12, weight_lb = $13, dimensions_in = $14, image_urls = $15, attributes = $16, updated_at = now()
            where company_id = $1 and id = $2`,
          [ctx.companyId, r.id, ...values(r.product)],
        );
        if (!u.rowCount) problems.push({ row: i, message: "This product is no longer in the catalog." });
        else saved++;
      } else {
        await db.query(
          `insert into public.catalog_products (workspace_id, company_id, created_by, sku, title, description, brand, condition, price, currency,
             quantity, gtin, mpn, weight_lb, dimensions_in, image_urls, attributes, source)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'manual')`,
          [ctx.workspaceId, ctx.companyId, ctx.userId, ...values(r.product)],
        );
        saved++;
      }
    } catch (e) {
      problems.push({ row: i, message: (e as { code?: string }).code === "23505" ? "Another product already has this SKU." : "Could not save. Please try again." });
    }
  }
  return { saved, problems };
}

/** Marketplace fields remembered per listing (for the product table). */
export async function listingSchemas(db: Queryable, companyId: string): Promise<{ productId: string; channel: string; settings: import("../lib/publish").ListingSettings }[]> {
  const r = await db.query<{ product_id: string; channel: string; settings: import("../lib/publish").ListingSettings }>(
    `select product_id, channel, settings from public.catalog_listings where company_id = $1 and settings ? 'schema'`,
    [companyId],
  );
  return r.rows.map((x) => ({ productId: x.product_id, channel: x.channel, settings: x.settings ?? {} }));
}
