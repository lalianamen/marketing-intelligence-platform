"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { getCompanyAccess } from "@/server/auth/authz";
import { loadConfig } from "@/server/config";
import { makeWooState, saveStoreConnection, type StoreProvider } from "@/server/connections/storeConnect";
import { normalizeSiteUrl, assertPublicHost } from "@/server/net/publicUrl";

// Connecting stores and marketplaces with the seller's own keys. Every key is checked with the
// store before it is saved; on a problem the page shows a plain sentence and nothing is kept.

async function begin(form: FormData, page: string): Promise<{ userId: string; companyId: string; key: string; back: (msg: string, platform?: string) => never }> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const companyId = String(form.get("company_id") ?? "");
  // The message is an English template ({platform} filled in by the page), so it can be translated.
  const back = (msg: string, platform?: string): never =>
    redirect(`/app/connections/${page}?error=${encodeURIComponent(msg)}${platform ? `&p=${encodeURIComponent(platform)}` : ""}`);
  const key = loadConfig().tokenEncryptionKey;
  if (!key) back("Connections are not configured on this server yet.");
  if ((await getCompanyAccess(getPool(), user.id, companyId)) !== "manage") back("Not found, or you do not have access.");
  return { userId: user.id, companyId, key: key!, back };
}

function explain(err: unknown, platform: string): string {
  const code = (err as { code?: string }).code;
  const msg = String((err as Error).message ?? "");
  console.error(JSON.stringify({ level: "warn", msg: "store.connect_check_failed", platform, code, error: msg.slice(0, 300) }));
  if (code === "auth_expired") return "{platform} did not accept these keys. Check that everything was copied completely.";
  if (code === "permission_denied") return "{platform} accepted the keys, but they may not read orders. Give the app permission to read orders and try again.";
  if (code === "rate_limited" || code === "quota_exceeded") return "{platform}'s request limit is reached. Please try again in a few minutes.";
  if (code === "invalid_request" && /public website|no .*API at this address|web page instead/.test(msg)) return "No {platform} store answered at this address. Check the address and try again.";
  return "{platform} did not answer. Please try again in a minute.";
}

async function done(provider: StoreProvider, a: { userId: string; companyId: string; key: string; back: (m: string, platform?: string) => never }, account: { id: string; name: string }, secret: Record<string, string>, scopes: string[] = []): Promise<never> {
  let id: string;
  try {
    id = await saveStoreConnection({ userId: a.userId, companyId: a.companyId, provider, account, secret, scopes, encryptionKey: a.key });
  } catch {
    return a.back("Not found, or you do not have access.");
  }
  revalidatePath("/app", "layout");
  redirect(`/app/connections/${id}?setup=1`);
}

export async function connectShopifyAction(form: FormData): Promise<void> {
  const a = await begin(form, "shopify");
  const { normalizeShop, shopifyShopInfo } = await import("@/server/connectors/shopify");
  const shop = normalizeShop(String(form.get("shop") ?? ""));
  const clientId = String(form.get("client_id") ?? "").trim();
  const clientSecret = String(form.get("client_secret") ?? "").trim();
  if (!shop) a.back("Enter your store's address, for example my-store.myshopify.com.");
  if (!/^[a-f0-9]{20,64}$/i.test(clientId) || !/^[A-Za-z0-9_]{20,120}$/.test(clientSecret)) a.back("This does not look like a Shopify Client ID and Client secret. Copy them again from the app's Settings in the Dev Dashboard.");
  let info: { name: string; domain: string };
  try {
    info = await shopifyShopInfo(fetch, { shop: shop!, clientId, clientSecret });
  } catch (err) {
    const msg = String((err as Error).message ?? "");
    if (/shop_not_permitted/.test(msg)) a.back("This app belongs to another Shopify organization. Create the app in the Dev Dashboard of the organization that owns the store.");
    return a.back(explain(err, "Shopify"), "Shopify");
  }
  await done("shopify", a, { id: info!.domain, name: info!.name }, { shop: shop!, clientId, clientSecret }, ["read_orders", "read_products"]);
}

/** WooCommerce, step 1: the shop's own "Approve" page, which sends us a key (read/write: numbers + publishing products from the catalog). */
export async function startWooAuthAction(form: FormData): Promise<void> {
  const a = await begin(form, "woocommerce");
  const url = normalizeSiteUrl(String(form.get("url") ?? ""));
  if (!url) a.back("Enter your shop's address, for example https://myshop.com");
  try {
    await assertPublicHost(url!);
  } catch {
    a.back("This address does not open as a public website. Check it and try again.");
  }
  const app = loadConfig().appUrl.replace(/\/$/, "");
  const q = new URLSearchParams({
    app_name: "Marketing Intelligence",
    scope: "read_write",
    user_id: makeWooState({ companyId: a.companyId, userId: a.userId, url: url! }, a.key),
    return_url: `${app}/app/connections/woocommerce?site=${encodeURIComponent(new URL(url!).hostname)}`,
    callback_url: `${app}/api/connect/woocommerce`,
  });
  redirect(`${url}/wc-auth/v1/authorize?${q.toString()}`);
}

/** WooCommerce, other way: a key made by hand in WooCommerce → Settings → Advanced → REST API. */
export async function connectWooKeysAction(form: FormData): Promise<void> {
  const a = await begin(form, "woocommerce");
  const { wooKeyProblem, wooShopInfo } = await import("@/server/connectors/woocommerce");
  const url = normalizeSiteUrl(String(form.get("url") ?? ""));
  const key = String(form.get("key") ?? "").trim();
  const secret = String(form.get("secret") ?? "").trim();
  if (!url) a.back("Enter your shop's address, for example https://myshop.com");
  const problem = wooKeyProblem(key, secret);
  if (problem) a.back(problem);
  let name: string;
  try {
    name = (await wooShopInfo(fetch, { url: url!, key, secret })).name;
  } catch (err) {
    return a.back(explain(err, "WooCommerce"), "WooCommerce");
  }
  await done("woocommerce", a, { id: new URL(url!).hostname, name: name! }, { url: url!, key, secret }, ["read"]);
}

export async function connectAmazonAction(form: FormData): Promise<void> {
  const a = await begin(form, "amazon");
  const { AMAZON_REGIONS, amazonKeyProblem, amazonMarketplaces } = await import("@/server/connectors/amazon");
  const creds = {
    clientId: String(form.get("client_id") ?? "").trim(),
    clientSecret: String(form.get("client_secret") ?? "").trim(),
    refreshToken: String(form.get("refresh_token") ?? "").trim(),
    region: String(form.get("region") ?? "na") as keyof typeof AMAZON_REGIONS,
  };
  if (!(creds.region in AMAZON_REGIONS)) creds.region = "na";
  const problem = amazonKeyProblem(creds);
  if (problem) a.back(problem);
  let list: { id: string; name: string }[] = [];
  try {
    list = await amazonMarketplaces(fetch, creds);
  } catch (err) {
    return a.back(explain(err, "Amazon"), "Amazon");
  }
  if (!list.length) a.back("This Amazon account sells in no marketplace of the chosen region. Check the region.");
  const chosen = String(form.get("marketplace") ?? "");
  // Amazon.com first when nothing was chosen (most sellers here); several others: ask which one.
  const m = chosen ? list.find((x) => x.id === chosen) : (list.find((x) => x.id === "ATVPDKIKX0DER") ?? (list.length === 1 ? list[0] : undefined));
  if (!m) redirect("/app/connections/amazon?choose=" + encodeURIComponent(JSON.stringify(list.slice(0, 30).map((x) => ({ id: x.id, name: x.name })))));
  await done("amazon_seller", a, { id: m!.id, name: `Amazon ${m!.name.replace(/^www\./, "")}` }, creds);
}

export async function connectWalmartAction(form: FormData): Promise<void> {
  const a = await begin(form, "walmart");
  const { walmartCheck, walmartKeyProblem } = await import("@/server/connectors/walmart");
  const clientId = String(form.get("client_id") ?? "").trim();
  const clientSecret = String(form.get("client_secret") ?? "").trim();
  const problem = walmartKeyProblem(clientId, clientSecret);
  if (problem) a.back(problem);
  try {
    await walmartCheck(fetch, { clientId, clientSecret });
  } catch (err) {
    return a.back(explain(err, "Walmart"), "Walmart");
  }
  await done("walmart_seller", a, { id: `walmart-${clientId.slice(0, 12).toLowerCase()}`, name: "Walmart Marketplace" }, { clientId, clientSecret });
}

export async function connectMiraklAction(form: FormData): Promise<void> {
  const a = await begin(form, "mirakl");
  const { MIRAKL_MARKETPLACES, miraklBase, miraklKeyProblem, miraklShopInfo } = await import("@/server/connectors/mirakl");
  const url = miraklBase(String(form.get("url") ?? ""));
  const key = String(form.get("key") ?? "").trim();
  const picked = MIRAKL_MARKETPLACES.find((m) => m.id === String(form.get("marketplace") ?? ""));
  const custom = String(form.get("marketplace_name") ?? "").trim().slice(0, 60);
  const label = picked && picked.id !== "other" ? picked.label : custom || "Mirakl marketplace";
  if (!url) a.back("Enter the address of your seller portal, as in your browser, for example https://lowesus-prod.mirakl.net");
  const problem = miraklKeyProblem(key);
  if (problem) a.back(problem);
  let shop: { id: string; name: string };
  try {
    shop = await miraklShopInfo(fetch, { url: url!, key });
  } catch (err) {
    return a.back(explain(err, label), label);
  }
  await done("mirakl", a, { id: `${new URL(url!).hostname}/${shop!.id}`, name: `${label} · ${shop!.name}` }, { url: url!, key, marketplace: label });
}
