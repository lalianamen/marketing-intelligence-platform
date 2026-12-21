"use server";

import { RULES } from "@/lib/marketplaceRules";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { getProduct } from "@/server/catalog";
import { listingsFor, publishListing, publishTargets, saveListingSettings } from "@/server/publish";
import type { ListingSettings } from "@/lib/publish";

// Publishing actions: choose the marketplace's category, fill its fields and settings, publish.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip = (v: string, n = 4000) => v.trim().slice(0, n);

function prefixed(form: FormData, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) {
    if (!k.startsWith(prefix) || typeof v !== "string") continue;
    const key = k.slice(prefix.length).slice(0, 100);
    const val = clip(v);
    if (!val) continue;
    out[key] = out[key] ? `${out[key]} | ${val}` : val;
  }
  return out;
}

export async function savePublishAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const productId = String(form.get("product") ?? "");
  const connectionId = String(form.get("connection") ?? "");
  if (!UUID.test(productId) || !UUID.test(connectionId)) redirect("/app/products/catalog");
  const page = `/app/products/catalog/${productId}/publish/${connectionId}`;
  const go = (q: Record<string, string>) => redirect(`${page}?${new URLSearchParams(q)}`);
  const db = getPool();
  const product = await getProduct(db, ctx.company.id, productId);
  const target = (await publishTargets(db, ctx.company.id)).find((t) => t.connectionId === connectionId);
  if (!product || !target) redirect("/app/products/catalog");
  const saved = (await listingsFor(db, ctx.company.id, productId)).find((l) => l.connectionId === connectionId)?.settings ?? {};
  const intent = String(form.get("intent") ?? "save");
  const c = { workspaceId: ctx.company.workspace_id, companyId: ctx.company.id, userId: ctx.userId };

  if (intent === "category") {
    const [id = "", ...name] = String(form.get("category") ?? "").split("|");
    if (!/^(\d{1,12}|gid:\/\/shopify\/TaxonomyCategory\/[A-Za-z0-9-]{1,60})$/.test(id)) go({ error: "Choose a category from the list." });
    // A new category has other fields (eBay, Etsy): the old category's values are dropped. Own
    // stores' fields do not depend on the category.
    const own = target!.channel === "shopify" || target!.channel === "woocommerce";
    const next: ListingSettings = { ...saved, categoryId: id, categoryName: clip(name.join("|"), 300), fields: own || id === saved.categoryId ? saved.fields : {}, ...(own || id === saved.categoryId ? {} : { schema: undefined }) };
    await saveListingSettings(db, c, productId, target!, next);
    go({ ok: "Category saved. Now check the fields below." });
  }

  const settings: ListingSettings = {
    ...saved,
    fields: prefixed(form, "f:"),
    options: prefixed(form, "o:"),
    title: clip(String(form.get("title") ?? ""), 300),
    price: clip(String(form.get("price") ?? ""), 20),
    quantity: clip(String(form.get("quantity") ?? ""), 10),
    images: form.get("photos") === "1" ? chosenPhotos(form) : saved.images,
  };
  if (settings.images && settings.images.length > RULES[target!.channel].images.max) {
    await saveListingSettings(db, c, productId, target!, { ...settings, images: saved.images });
    go({ error: "Too many photos are ticked for this marketplace. Untick some and save again." });
  }
  if (intent !== "publish") {
    await saveListingSettings(db, c, productId, target!, settings);
    go({ ok: "Saved. Press Publish when ready." });
  }
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 60, 3600) as ok", [`publish:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) go({ error: "Too many publishes in an hour. Please wait a little." });
  const r = await publishListing(db, await loadConfigWithKeys(db), c, product!, target!, settings);
  if (!r.ok) go({ error: r.message, ...(r.reconnect ? { reconnect: "1" } : {}) });
  go({ ok: "Published." });
}

/** Ticked photos ("img"), ordered by their number ("order:<key>"), ties in page order. */
function chosenPhotos(form: FormData): string[] {
  const keys = form.getAll("img").map(String).filter((k) => k.length <= 600).slice(0, 300);
  return keys
    .map((k, i) => ({ k, i, n: Number(form.get(`order:${k}`)) || 1000 + i }))
    .sort((a, b) => a.n - b.n || a.i - b.i)
    .map((x) => x.k);
}
