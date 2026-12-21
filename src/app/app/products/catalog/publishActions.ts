"use server";

import { RULES } from "@/lib/marketplaceRules";
import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { getProduct } from "@/server/catalog";
import { adapterFor, listingsFor, publishListing, publishTargets, saveListingSettings } from "@/server/publish";
import { bulkSettings } from "@/lib/bulkPublish";
import { listingAiProviders, writeListing } from "@/server/listingAi";
import { LISTING_LANGUAGES, type ListingLanguage } from "@/lib/listingAi";
import { getT } from "@/server/i18n";
import { listingTags, type ListingField, type ListingSettings } from "@/lib/publish";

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
    description: form.has("description") ? clip(String(form.get("description") ?? ""), 50000) : saved.description,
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

/**
 * Bulk publish: the ticked products to one marketplace. Products set up there keep their own
 * settings; the others copy the last set-up product's category and account settings. Runs one
 * by one within the page's time; what is left or needs a field is told, never guessed.
 */
export async function bulkPublishAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const back = (q: Record<string, string>) => redirect(`/app/products/catalog?${new URLSearchParams(q)}`);
  const connectionId = String(form.get("connection") ?? "");
  const ids = [...new Set(form.getAll("pick").map(String).filter((x) => UUID.test(x)))].slice(0, 100);
  if (!UUID.test(connectionId)) back({ error: "Choose a marketplace." });
  if (ids.length === 0) back({ error: "Tick the products to publish." });
  const db = getPool();
  const target = (await publishTargets(db, ctx.company.id)).find((t) => t.connectionId === connectionId);
  if (!target) back({ error: "Choose a marketplace." });
  const cfg = await loadConfigWithKeys(db);
  const t = await getT();
  const c = { workspaceId: ctx.company.workspace_id, companyId: ctx.company.id, userId: ctx.userId };
  let adapter: Awaited<ReturnType<typeof adapterFor>>;
  try {
    adapter = await adapterFor(db, cfg, target!);
  } catch (e) {
    back({ error: e instanceof Error ? e.message : "Publishing failed. Please try again." });
  }
  const tpl = (await db.query<{ settings: ListingSettings }>(
    `select settings from public.catalog_listings where company_id = $1 and connection_id = $2 and settings ? 'categoryId'
      order by (status = 'published') desc, updated_at desc limit 1`,
    [ctx.company.id, connectionId],
  )).rows[0]?.settings ?? null;
  const fieldCache = new Map<string, ListingField[]>();
  const fieldsFor = async (cat: string) => {
    if (!fieldCache.has(cat)) fieldCache.set(cat, await adapter!.fields(cat).catch(() => []));
    return fieldCache.get(cat)!;
  };
  const deadline = Date.now() + 45_000;
  let done = 0;
  const problems: string[] = [];
  let left = 0;
  for (const id of ids) {
    if (Date.now() > deadline) {
      left++;
      continue;
    }
    const product = await getProduct(db, ctx.company.id, id);
    if (!product) continue;
    const saved = (await listingsFor(db, ctx.company.id, id)).find((l) => l.connectionId === connectionId)?.settings ?? null;
    const cat = (saved?.categoryId || tpl?.categoryId || "").trim();
    const plan = bulkSettings(product, saved, tpl, cat || adapter!.categoryOptional ? await fieldsFor(cat) : [], Boolean(adapter!.categoryOptional));
    if (!plan.ok) {
      problems.push(`${product.sku}: ${t(plan.reason, plan.vars)}`);
      continue;
    }
    const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 60, 3600) as ok", [`publish:${ctx.userId}`]);
    if (!rl.rows[0]?.ok) {
      problems.push(t("Too many publishes in an hour. Please wait a little."));
      left += ids.length - ids.indexOf(id) - 1;
      break;
    }
    const r = await publishListing(db, cfg, c, product, target!, plan.settings);
    if (r.ok) done++;
    else problems.push(`${product.sku}: ${t(r.message)}`);
  }
  const q: Record<string, string> = { ok: t("Published: {n}.", { n: done }) };
  if (left) q.ok += ` ${t("Not reached in time: {n}. Press Publish again for them.", { n: left })}`;
  if (problems.length) q.error = problems.slice(0, 8).join(" · ").slice(0, 1500);
  back(q);
}

/** AI writes the title, description and tags for this marketplace (the person's own AI key). */
export async function aiListingAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  const productId = String(form.get("product") ?? "");
  const connectionId = String(form.get("connection") ?? "");
  if (!UUID.test(productId) || !UUID.test(connectionId)) redirect("/app/products/catalog");
  const page = `/app/products/catalog/${productId}/publish/${connectionId}`;
  const go = (q: Record<string, string>) => redirect(`${page}?${new URLSearchParams(q)}#texts`);
  const db = getPool();
  const product = await getProduct(db, ctx.company.id, productId);
  const target = (await publishTargets(db, ctx.company.id)).find((x) => x.connectionId === connectionId);
  if (!product || !target) redirect("/app/products/catalog");
  const cfg = await loadConfigWithKeys(db);
  if (!cfg.tokenEncryptionKey) go({ error: "The server cannot read stored keys." });
  const providers = await listingAiProviders(db, ctx.userId);
  const provider = providers.find((p) => p.id === form.get("ai"))?.id ?? providers[0]?.id;
  if (!provider) go({ error: "Connect your AI key in the Assistant first (Assistant → Connect)." });
  const lang = (LISTING_LANGUAGES.find((l) => l.id === form.get("lang"))?.id ?? "en") as ListingLanguage;
  const rl = await db.query<{ ok: boolean }>("select private.rate_limit_hit($1, 60, 3600) as ok", [`listing-ai:${ctx.userId}`]);
  if (!rl.rows[0]?.ok) go({ error: "Too many AI requests in an hour. Please wait a little." });
  const saved = (await listingsFor(db, ctx.company.id, productId)).find((l) => l.connectionId === connectionId)?.settings ?? {};
  const r = await writeListing(db, cfg.tokenEncryptionKey!, ctx.userId, provider!, product!, target!.channel, lang, { title: saved.title, description: saved.description, tags: listingTags(saved) });
  if (!r.ok) go({ error: r.message });
  const { title, description, tags } = (r as { ok: true; text: { title: string; description: string; tags: string[] } }).text;
  const joined = tags.join(" | ");
  const next: ListingSettings = {
    ...saved,
    title,
    description,
    ...(target!.channel === "etsy" ? { options: { ...(saved.options ?? {}), ...(joined ? { tags: joined } : {}) } } : {}),
    ...(target!.channel === "shopify" || target!.channel === "woocommerce" ? { fields: { ...(saved.fields ?? {}), ...(joined ? { tags: joined } : {}) } } : {}),
  };
  await saveListingSettings(db, { workspaceId: ctx.company.workspace_id, companyId: ctx.company.id, userId: ctx.userId }, productId, target!, next);
  go({ ok: "The AI wrote the title, description and tags. Check them below, then Save or Publish." });
}
