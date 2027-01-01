import { notFound } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { getProduct } from "@/server/catalog";
import { adapterFor, listingsFor, productImageList, publishTargets, rememberSchema } from "@/server/publish";
import { checkListing, chosenImages, RULES } from "@/lib/marketplaceRules";
import { RulesList } from "@/components/MarketplaceRules";
import { PublishError } from "@/server/publish/types";
import type { WalmartPublisher } from "@/server/publish/walmart";
import { CHANNEL_LABEL, effectivePriceQty, fieldValues, listingTags, missingFields, type CategoryChoice, type ListingField } from "@/lib/publish";
import { reconnectHref } from "@/lib/reconnect";
import { fmtMoney } from "@/lib/format";
import { getT } from "@/server/i18n";
import type { TFunction } from "@/lib/i18n";
import { Badge, Card, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { aiListingAction, savePublishAction } from "../../../publishActions";
import { listingAiProviders } from "@/server/listingAi";
import { LISTING_LANGUAGES } from "@/lib/listingAi";

export const dynamic = "force-dynamic";
// Writing texts with AI can take up to a minute.
export const maxDuration = 60;

const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";

/** One marketplace field: a list, a list with own text allowed, or text. */
function FieldInput({ f, value, prefix, t }: { f: ListingField; value: string; prefix: string; t: TFunction }) {
  const name = `${prefix}${f.key}`;
  const listId = `l-${prefix}${f.key}`.replace(/[^A-Za-z0-9_-]/g, "_");
  return (
    <label className="block text-sm">
      <span className="font-medium text-gray-800">{t(f.label)}{f.required && " *"}</span>
      {f.kind === "select" && f.options && !f.freeText && !f.multi ? (
        <select name={name} defaultValue={value} required={f.required} className={input}>
          <option value="">{f.options.length ? t("Choose…") : t("Nothing to choose yet")}</option>
          {f.options.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
        </select>
      ) : (
        <>
          <input name={name} defaultValue={value} required={f.required} maxLength={f.max ?? 4000} list={f.options?.length ? listId : undefined} autoComplete="off" className={input} />
          {f.options?.length ? <datalist id={listId}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist> : null}
        </>
      )}
      {(f.help || f.multi) && <span className="mt-1 block text-xs text-gray-500">{[f.help ? t(f.help) : "", f.multi ? t("Several values: separate them with |") : ""].filter(Boolean).join(" ")}</span>}
    </label>
  );
}

export default async function PublishPage({ params, searchParams }: { params: Promise<{ id: string; connection: string }>; searchParams: Promise<{ q?: string; ok?: string; error?: string; reconnect?: string }> }) {
  const [{ id, connection }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  const ctx = await getManageContext("studio");
  const db = getPool();
  const product = await getProduct(db, ctx.company.id, id);
  const target = (await publishTargets(db, ctx.company.id)).find((x) => x.connectionId === connection);
  if (!product || !target) notFound();
  const listing = (await listingsFor(db, ctx.company.id, id)).find((l) => l.connectionId === connection);
  const s = listing?.settings ?? {};
  const label = CHANNEL_LABEL[target.channel];
  const back = `/app/products/catalog/${id}`;
  const reconnect = reconnectHref(target.channel, ctx.company.id);

  let loadError: string | null = null;
  let needsReconnect = sp.reconnect === "1";
  let categories: CategoryChoice[] = [];
  let fields: ListingField[] = [];
  let options: ListingField[] = [];
  let categoryOptional = false;
  const cfg = await loadConfigWithKeys(db);
  const ais = await listingAiProviders(db, ctx.userId).catch(() => []);
  const photos = await productImageList(db, cfg, ctx.company.id, product).catch(() => []);
  let walmartFeed: { state: "working" | "done" | "failed"; message: string | null } | null = null;
  try {
    const adapter = await adapterFor(db, cfg, target);
    if (target.channel === "walmart_seller" && typeof listing?.state.feedId === "string") {
      walmartFeed = await (adapter as WalmartPublisher).feedStatus(listing.state.feedId).catch(() => null);
    }
    needsReconnect ||= adapter.needsReconnect();
    categoryOptional = Boolean(adapter.categoryOptional);
    if (!needsReconnect) {
      [categories, fields, options] = await Promise.all([
        sp.q ? adapter.categories(sp.q) : Promise.resolve([]),
        s.categoryId || adapter.categoryOptional ? adapter.fields(s.categoryId ?? "") : Promise.resolve([]),
        adapter.options(),
      ]);
    }
  } catch (e) {
    loadError = e instanceof PublishError ? e.message : t("The marketplace did not answer. Please try again.");
    if (e instanceof PublishError && e.reconnect) needsReconnect = true;
  }
  if (listing && fields.length) await rememberSchema(db, ctx.company.id, id, connection, fields).catch(() => undefined);
  const values = fieldValues(fields, product, s.fields);
  const optionValues = Object.fromEntries(options.map((o) => [o.key, s.options?.[o.key] ?? (o.options?.length === 1 ? o.options[0]!.value : "")]));
  const missing = [...missingFields(fields, values), ...missingFields(options, optionValues)];
  const { price, quantity } = effectivePriceQty(product, s);
  const rules = RULES[target.channel];
  const going = chosenImages(photos, s.images, target.channel);
  const goingKeys = new Set(going.map((i) => i.key));
  const order = new Map(going.map((i, n) => [i.key, n + 1]));
  const check = checkListing(target.channel, { title: s.title?.trim() || product.title, description: s.description?.trim() || product.description, price, tags: listingTags(s), images: going, chosenCount: s.images?.length, available: photos.length });

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <a href={back} className="text-sm text-brand-700 hover:underline">{t("← {name}", { name: product.title })}</a>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight text-gray-900">
          {t("Publish on {where}", { where: label })}
          {listing && <Badge tone={listing.status === "published" ? "green" : listing.status === "failed" ? "red" : "gray"}>{t(listing.status === "published" ? "Published" : listing.status === "failed" ? "Failed" : "Draft")}</Badge>}
        </h1>
        <p className="text-sm text-gray-600">{target.name}</p>
      </div>
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {walmartFeed && (
        <Notice tone={walmartFeed.state === "failed" ? "red" : walmartFeed.state === "done" ? "green" : "blue"}>
          {walmartFeed.state === "working" ? t("Walmart is still checking the item. This takes from minutes to a few hours.") : walmartFeed.state === "done" ? t("Walmart accepted the item.") : t("Walmart did not accept the item: {why}", { why: walmartFeed.message ?? "—" })}
        </Notice>
      )}
      {listing?.externalUrl && <p className="text-sm"><a href={listing.externalUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 hover:underline">{t("Open the listing on {where}", { where: label })} ↗</a></p>}
      {needsReconnect ? (
        <Notice tone="amber">
          {t("{where} needs your permission to publish. Sign in again once: the numbers keep loading as before.", { where: label })}{" "}
          <a href={reconnect} className="font-medium underline">{t("Reconnect {where}", { where: label })}</a>
        </Notice>
      ) : loadError ? (
        <Notice tone="red">{t(loadError)}</Notice>
      ) : (
        <>
          <Card title={t("1. Category on {where}", { where: label })}>
            {s.categoryId ? <p className="mb-3 text-sm text-gray-800">{t("Chosen:")} <span className="font-medium">{s.categoryName || s.categoryId}</span></p> : <p className="mb-3 text-sm text-gray-600">{categoryOptional ? t("Optional: the product is put in this category of your store.") : t("The category decides which fields {where} asks for.", { where: label })}</p>}
            <form className="flex gap-2" action="">
              <input name="q" defaultValue={sp.q ?? (s.categoryId ? "" : product.title.split(/\s+/).slice(0, 4).join(" "))} placeholder={t("What is it? For example: ceramic mug")} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <button className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-200">{t("Find")}</button>
            </form>
            {sp.q && (
              categories.length ? (
                <form action={savePublishAction} className="mt-3 space-y-2">
                  <input type="hidden" name="product" value={id} />
                  <input type="hidden" name="connection" value={connection} />
                  <input type="hidden" name="intent" value="category" />
                  {categories.map((c) => (
                    <label key={c.id} className="flex items-start gap-2 text-sm">
                      <input type="radio" name="category" value={`${c.id}|${c.path}`} defaultChecked={c.id === s.categoryId} required className="mt-1" />
                      <span>{c.path}</span>
                    </label>
                  ))}
                  <SubmitButton pendingText={t("Saving…")}>{t("Use this category")}</SubmitButton>
                </form>
              ) : (
                <p className="mt-3 text-sm text-gray-600">{t("Nothing found. Try other words.")}</p>
              )
            )}
          </Card>

          {(s.categoryId || categoryOptional) && (
            <form action={aiListingAction} id="texts" className="rounded-xl border border-brand-200 bg-brand-50/50 p-4 text-sm">
              <input type="hidden" name="product" value={id} />
              <input type="hidden" name="connection" value={connection} />
              <p className="font-medium text-gray-900">{t("Write the texts with AI")}</p>
              <p className="mt-1 text-gray-600">{t("Title, description and tags that fit {where}'s rules, in the language you choose. The AI only uses the product's facts; check the result before publishing.", { where: label })}</p>
              {ais.length ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <select name="lang" defaultValue="en" aria-label={t("Language")} className="rounded-lg border border-gray-300 px-3 py-2">
                    {LISTING_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                  </select>
                  {ais.length > 1 && (
                    <select name="ai" aria-label={t("AI")} className="rounded-lg border border-gray-300 px-3 py-2">
                      {ais.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </select>
                  )}
                  <SubmitButton pendingText={t("The AI is writing…")}>{t("Write with AI")}</SubmitButton>
                  {ais.length === 1 && <span className="text-xs text-gray-500">{ais[0]!.label}</span>}
                </div>
              ) : (
                <p className="mt-2 text-gray-700">{t("Connect your own AI (Claude, ChatGPT, Gemini…) in the Assistant first.")} <a href="/app/assistant" className="text-brand-700 hover:underline">{t("Open the Assistant")}</a></p>
              )}
            </form>
          )}
          {(s.categoryId || categoryOptional) && (
            <form action={savePublishAction} className="space-y-5">
              <input type="hidden" name="product" value={id} />
              <input type="hidden" name="connection" value={connection} />
              <Card title={t("2. Fields {where} asks for", { where: label })}>
                {fields.length ? (
                  <>
                    <p className="mb-3 text-xs text-gray-500">{t("Filled in from the product (its extra fields with the same name, brand, MPN, UPC). * = required by {where}.", { where: label })}</p>
                    <div className="grid gap-4 sm:grid-cols-2">{fields.map((f) => <FieldInput key={f.key} f={f} value={values[f.key] ?? ""} prefix="f:" t={t} />)}</div>
                  </>
                ) : (
                  <p className="text-sm text-gray-600">{t("This category asks for no extra fields.")}</p>
                )}
              </Card>
              <Card title={t("3. Settings on {where}", { where: label })}>
                <div className="grid gap-4 sm:grid-cols-2">{options.map((f) => <FieldInput key={f.key} f={f} value={optionValues[f.key] ?? ""} prefix="o:" t={t} />)}</div>
              </Card>
              <Card title={t("4. Photos for {where}", { where: label })}>
                <input type="hidden" name="photos" value="1" />
                <p className="mb-3 text-xs text-gray-500">{t("Tick the photos for {where} and number them: 1 is the main photo. {where} takes up to {max}.", { where: label, max: rules.images.max })}</p>
                {photos.length ? (
                  <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
                    {photos.map((ph, n) => (
                      <label key={ph.key} className="block rounded-lg border border-gray-200 p-1 text-xs">
                        {ph.thumb ? <img src={ph.thumb} alt={ph.name} className="aspect-square w-full rounded object-cover" /> : <span className="block aspect-square p-2 text-gray-500">{ph.name}</span>}
                        <span className="mt-1 flex items-center gap-1">
                          <input type="checkbox" name="img" value={ph.key} defaultChecked={goingKeys.has(ph.key)} />
                          <input name={`order:${ph.key}`} defaultValue={order.get(ph.key) ?? n + 1} inputMode="numeric" aria-label={t("Order")} className="w-10 rounded border border-gray-300 px-1 py-0.5" />
                        </span>
                        <span className="block truncate text-gray-500" title={ph.name}>{ph.width && ph.height ? `${ph.width}×${ph.height}` : ph.name}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-600">{t("The product has no photos yet. Add them on the product page (Media library or links).")}</p>
                )}
              </Card>
              <Card title={t("5. Title, price and quantity on {where}", { where: label })}>
                <p className="mb-3 text-xs text-gray-500">{t("Empty = the product's own. Now: {price}, {qty} in stock.", { price: price === null ? "—" : fmtMoney(price, product.currency), qty: quantity })}</p>
                <div className="grid gap-4 sm:grid-cols-3">
                  <label className="block text-sm sm:col-span-3"><span className="font-medium text-gray-800">{t("Title")}</span><input name="title" defaultValue={s.title} placeholder={product.title} maxLength={RULES[target.channel].titleMax} className={input} /></label>
                  <label className="block text-sm sm:col-span-3"><span className="font-medium text-gray-800">{t("Description")}</span><textarea name="description" rows={6} defaultValue={s.description} placeholder={product.description} maxLength={Math.min(rules.descriptionMax ?? 50000, 50000)} className={input} /></label>
                  <label className="block text-sm"><span className="font-medium text-gray-800">{t("Price")}</span><input name="price" defaultValue={s.price} inputMode="decimal" placeholder={product.price === null ? "" : String(product.price)} className={input} /></label>
                  <label className="block text-sm"><span className="font-medium text-gray-800">{t("Quantity")}</span><input name="quantity" defaultValue={s.quantity} inputMode="numeric" placeholder={String(product.quantity)} className={input} /></label>
                </div>
              </Card>
              {check.problems.length > 0 && (
                <Notice tone="red">
                  <span className="font-medium">{t("{where} will not take it yet:", { where: label })}</span>
                  <ul className="mt-1 list-disc pl-5">{check.problems.map((m, i) => <li key={i}>{t(m.text, m.vars)}</li>)}</ul>
                </Notice>
              )}
              {check.warnings.length > 0 && (
                <Notice tone="amber"><ul className="list-disc pl-5">{check.warnings.map((m, i) => <li key={i}>{t(m.text, m.vars)}</li>)}</ul></Notice>
              )}
              {missing.length > 0 && <Notice tone="amber">{t("Still needed: {list}.", { list: missing.map((m) => t(m)).join(", ") })}</Notice>}
              <details className="rounded-lg border border-gray-200 bg-white p-3 text-sm">
                <summary className="cursor-pointer font-medium text-gray-800">{t("Rules of {where}", { where: label })}</summary>
                <RulesList channel={target.channel} t={t} />
                <a href="/app/products/catalog/rules" className="mt-2 inline-block text-brand-700 hover:underline">{t("All marketplaces' rules")}</a>
              </details>
              <div className="flex flex-wrap gap-3">
                <button name="intent" value="save" className="inline-flex items-center justify-center min-h-11 rounded-xl border border-gray-300 bg-white px-4 py-2 text-[15px] font-medium text-gray-800 hover:bg-gray-50">{t("Save")}</button>
                <button name="intent" value="publish" className="inline-flex items-center justify-center min-h-11 rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700">{listing?.status === "published" ? t("Update on {where}", { where: label }) : t("Publish on {where}", { where: label })}</button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
