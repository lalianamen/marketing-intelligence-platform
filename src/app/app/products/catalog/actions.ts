"use server";

import { pushStock } from "@/server/stock";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { checkProduct, parseCatalogCsv, type Condition, type ProductInput } from "@/lib/catalog";
import { deleteProduct, importProducts, saveProduct, setProductStatus } from "@/server/catalog";

// Catalog actions. Only people who manage the company change products.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const go = (path: string, q: Record<string, string>) => redirect(`${path}?${new URLSearchParams(q)}`);
const s = (form: FormData, k: string) => String(form.get(k) ?? "");
const n = (v: string): number | null => {
  const x = v.trim().replace(/[$,]/g, "");
  return x ? Number(x) : null;
};

/** "Color: Red" lines → {Color: "Red"}. */
function attributesFrom(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function productFrom(form: FormData): ProductInput {
  const dims: ProductInput["dimensionsIn"] = {};
  for (const d of ["length", "width", "height"] as const) {
    const v = n(s(form, d));
    if (v !== null) dims[d] = v;
  }
  return {
    sku: s(form, "sku"),
    title: s(form, "title"),
    description: s(form, "description"),
    brand: s(form, "brand"),
    condition: (s(form, "condition") || "new") as Condition,
    price: n(s(form, "price")),
    currency: s(form, "currency") || "USD",
    quantity: Number(s(form, "quantity") || "0"),
    gtin: s(form, "gtin"),
    mpn: s(form, "mpn"),
    weightLb: n(s(form, "weight_lb")),
    dimensionsIn: dims,
    imageUrls: s(form, "image_urls").split(/[\s|]+/).filter(Boolean),
    attributes: attributesFrom(s(form, "attributes")),
    mediaIds: form.getAll("media").map(String),
  };
}

export async function saveProductAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = s(form, "id");
  const back = id && UUID.test(id) ? `/app/products/catalog/${id}` : "/app/products/catalog/new";
  const { product, problems } = checkProduct(productFrom(form));
  if (problems.length) go(back, { error: problems.join(" ") });
  let saved = "";
  try {
    saved = await saveProduct(getPool(), { workspaceId: ctx.company.workspace_id, companyId: ctx.company.id, userId: ctx.userId }, id && UUID.test(id) ? id : null, product);
  } catch (e) {
    go(back, { error: (e as Error).message === "duplicate_sku" ? "Another product already has this SKU." : "Could not save. Please try again." });
  }
  await pushStock(getPool(), await loadConfigWithKeys(), ctx.company.id, { productIds: [saved], deadline: Date.now() + 15_000 }).catch(() => undefined);
  go(`/app/products/catalog/${saved}`, { ok: "Saved." });
}

export async function importCatalogAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) go("/app/products/catalog/import", { error: "Choose a CSV file first." });
  if ((file as File).size > 5 * 1024 * 1024) go("/app/products/catalog/import", { error: "The file is larger than 5 MB." });
  const { products, errors } = parseCatalogCsv(await (file as File).text());
  if (errors.length) {
    const first = errors.slice(0, 5).map((e) => `Row ${e.row}: ${e.problems.join(" ")}`).join(" · ");
    go("/app/products/catalog/import", { error: `Nothing was imported. Fix these rows and upload again. ${first}${errors.length > 5 ? ` (and ${errors.length - 5} more rows)` : ""}` });
  }
  if (!products.length) go("/app/products/catalog/import", { error: "The file has no products." });
  const r = await importProducts(getPool(), { workspaceId: ctx.company.workspace_id, companyId: ctx.company.id, userId: ctx.userId }, products);
  await pushStock(getPool(), await loadConfigWithKeys(), ctx.company.id, { deadline: Date.now() + 15_000 }).catch(() => undefined);
  go("/app/products/catalog", { ok: `Imported: ${r.added} new, ${r.updated} updated.` });
}

export async function archiveProductAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = s(form, "id");
  if (!UUID.test(id)) redirect("/app/products/catalog");
  await setProductStatus(getPool(), ctx.company.id, id, s(form, "restore") === "1" ? "active" : "archived");
  go("/app/products/catalog", { ok: s(form, "restore") === "1" ? "The product is back in the catalog." : "The product is archived." });
}

export async function deleteProductAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const id = s(form, "id");
  if (UUID.test(id)) await deleteProduct(getPool(), ctx.company.id, id);
  go("/app/products/catalog", { ok: "The product is deleted from the catalog. Listings already on marketplaces stay there." });
}
