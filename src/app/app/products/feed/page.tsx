import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { feedItems, feedLastFetched, feedToken } from "@/server/feed";
import { feedProblems } from "@/lib/feed";
import { fmtInt } from "@/lib/format";
import { getLocale, getT } from "@/server/i18n";
import { Card, Notice } from "@/components/ui";
import { ProductsTabs } from "@/components/ProductsTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { makeFeedAction, rotateFeedAction } from "./actions";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";

// Catalog ads: one product feed link for Meta (Facebook and Instagram shop and catalog ads),
// Google Merchant Center (Shopping and Performance Max), TikTok and Pinterest.

export default async function FeedPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const locale = await getLocale();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const cfg = loadConfig();
  const c = { companyId: ctx.company.id, workspaceId: ctx.company.workspace_id };
  const token = await feedToken(db, c);
  const manage = ctx.access === "manage";
  const items = token ? await feedItems(db, cfg.appUrl, ctx.company.id, token) : [];
  const bad = items.map((i) => ({ i, problems: feedProblems(i) })).filter((x) => x.problems.length);
  const url = token ? `${cfg.appUrl.replace(/\/$/, "")}/api/feed/${token}/products.csv` : null;
  const fetched = token ? await feedLastFetched(db, ctx.company.id) : null;
  const step = "ml-5 list-decimal space-y-1 text-sm text-gray-700";
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Products")}</h1>
        <p className="text-sm text-gray-600">{t("One link with all your products for catalog ads: Facebook and Instagram, Google Shopping, TikTok and Pinterest. They read it every day, so prices, stock and photos stay current by themselves.")}</p>
      </div>
      <ProductsTabs active="feed" />
      <PageHelp id="products_feed" t={t} />
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      <Card>
        <h2 className="font-semibold text-gray-900">{t("Your product feed link")}</h2>
        {url ? (
          <>
            <input readOnly value={url} className="mt-2 block w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 font-mono text-xs" data-testid="feed-url" />
            <p className="mt-2 text-sm text-gray-600">
              {t("In the feed: {n} products.", { n: fmtInt(items.length - bad.length) })}{" "}
              {fetched ? t("Last read by a catalog: {when}.", { when: new Date(fetched).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: ctx.company.timezone }) }) : t("No catalog has read it yet.")}
            </p>
            <p className="mt-1 text-xs text-gray-500">{t("Only public product data is in the file (title, price, stock, photos, link). Keep the link to yourself anyway.")}</p>
            {manage && (
              <div className="mt-3">
                <ConfirmButton
                  action={rotateFeedAction}
                  fields={{}}
                  label={t("Make a new link")}
                  title={t("Make a new feed link?")}
                  lines={[t("The old link stops working at once. Paste the new one into Meta and Merchant Center.")]}
                  confirmLabel={t("Make a new link")}
                  pendingLabel={t("Saving…")}
                />
              </div>
            )}
          </>
        ) : manage ? (
          <form action={makeFeedAction} className="mt-3">
            <SubmitButton pendingText={t("Saving…")}>{t("Make the feed link")}</SubmitButton>
          </form>
        ) : (
          <p className="mt-2 text-sm text-gray-600">{t("The person who manages this company makes the link.")}</p>
        )}
      </Card>
      {bad.length > 0 && (
        <Card>
          <h2 className="font-semibold text-gray-900">{t("Left out of the feed: {n}", { n: bad.length })}</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {bad.slice(0, 50).map(({ i, problems }) => (
              <li key={i.product.id}>
                <a href={`/app/products/catalog/${i.product.id}`} className="font-medium text-brand-700 hover:underline">{i.product.sku}</a>{" "}
                <span className="text-gray-700">{problems.map((p) => t(p)).join(" ")}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="font-semibold text-gray-900">{t("Facebook and Instagram (Meta catalog)")}</h2>
          <ol className={`mt-2 ${step}`}>
            <li>{t("Open Commerce Manager (business.facebook.com/commerce) and create a catalog for your products, or open yours.")}</li>
            <li>{t("Catalog → Data sources → Add items → Data feed → Use a URL.")}</li>
            <li>{t("Paste the link above, choose USD and a daily update. Save.")}</li>
            <li>{t("Ads: in Ads Manager create a Sales campaign with Advantage+ catalog ads and pick this catalog. The ads then show each person the products they looked at.")}</li>
          </ol>
          <a href="https://business.facebook.com/commerce" target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-sm text-brand-700 hover:underline">{t("Open Commerce Manager")} ↗</a>
        </Card>
        <Card>
          <h2 className="font-semibold text-gray-900">{t("Google Shopping (Merchant Center)")}</h2>
          <ol className={`mt-2 ${step}`}>
            <li>{t("Open Merchant Center (merchants.google.com) with your Google account; your website must be verified there.")}</li>
            <li>{t("Settings → Data sources → Add product source → Add products from a file → Enter a link to your file.")}</li>
            <li>{t("Paste the link above and choose a daily fetch. Products appear in free listings on Google after review.")}</li>
            <li>{t("Ads: link Merchant Center to Google Ads and create a Performance Max (or Shopping) campaign with this product feed.")}</li>
          </ol>
          <a href="https://merchants.google.com" target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-sm text-brand-700 hover:underline">{t("Open Merchant Center")} ↗</a>
          <p className="mt-2 text-xs text-gray-500">{t("Connect Merchant Center in Connectors too: then Products → Sales shows how often each product was shown and clicked on Google.")}</p>
        </Card>
      </div>
      <p className="text-xs text-gray-500">{t("TikTok (Catalog Manager → Data feed) and Pinterest (Catalogs → Data source) take the same link.")}</p>
    </div>
  );
}
