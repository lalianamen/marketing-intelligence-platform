import { AppLink } from "@/components/AppLink";
import { getT } from "@/server/i18n";

/** Sales (numbers from the stores) and Catalog (own products to publish). */
export async function ProductsTabs({ active }: { active: "sales" | "orders" | "profit" | "catalog" | "table" | "rules" | "feed" | "competitors" | "inbox" }) {
  const t = await getT();
  const pill = (on: boolean) => `flex min-h-10 items-center rounded-xl px-4 text-[15px] font-medium ${on ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`;
  return (
    <nav aria-label={t("Products")} className="flex w-fit flex-wrap gap-1 rounded-2xl bg-gray-200/70 p-1">
      <AppLink href="/app/products" aria-current={active === "sales" ? "page" : undefined} className={pill(active === "sales")}>{t("Sales")}</AppLink>
      <AppLink href="/app/products/orders" aria-current={active === "orders" ? "page" : undefined} className={pill(active === "orders")}>{t("Orders")}</AppLink>
      <AppLink href="/app/products/profit" aria-current={active === "profit" ? "page" : undefined} className={pill(active === "profit")}>{t("Profit")}</AppLink>
      <AppLink href="/app/products/catalog" aria-current={active === "catalog" ? "page" : undefined} className={pill(active === "catalog")}>{t("Catalog")}</AppLink>
      <AppLink href="/app/products/catalog/table" aria-current={active === "table" ? "page" : undefined} className={pill(active === "table")}>{t("Table")}</AppLink>
      <AppLink href="/app/products/catalog/rules" aria-current={active === "rules" ? "page" : undefined} className={pill(active === "rules")}>{t("Marketplace rules")}</AppLink>
      <AppLink href="/app/products/feed" aria-current={active === "feed" ? "page" : undefined} className={pill(active === "feed")}>{t("Catalog ads")}</AppLink>
      <AppLink href="/app/products/competitors" aria-current={active === "competitors" ? "page" : undefined} className={pill(active === "competitors")}>{t("Competitors")}</AppLink>
      <AppLink href="/app/products/inbox" aria-current={active === "inbox" ? "page" : undefined} className={pill(active === "inbox")}>{t("Reviews and questions")}</AppLink>
    </nav>
  );
}
