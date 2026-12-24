import type { Block } from "../boards";
import type { BusinessPack } from "./types";

// Products / e-commerce: an online store and marketplaces (Amazon, Walmart, Home Depot, Lowe's…).
// A result is an order; money is net sales. Every store and marketplace connector feeds the same
// dashboard totals (orders, net sales) and the Products page (which products sell where).

const q = (title: string, expr: string): Omit<Block, "id"> => ({ type: "metric", title, series: [{ expr }], chart: "number", grain: "day", compare: true, width: "quarter" });

const DASHBOARD: Omit<Block, "id">[] = [
  { type: "hero", title: "Spent on ads → sales", series: [{ expr: "x.ad_spend" }, { expr: "x.store_sales" }], chart: "number", grain: "day", compare: true, width: "full" },
  q("Orders", "x.orders"),
  q("Net sales", "x.store_sales"),
  q("Average order", "x.avg_order"),
  q("Ad spend as % of sales", "x.ad_cost_share"),
  {
    type: "metric",
    title: "Net sales per week by store",
    series: [{ expr: "amazon.sales" }, { expr: "shopify.sales" }, { expr: "walmart.sales" }, { expr: "ebay.sales" }, { expr: "etsy.sales" }, { expr: "mirakl.sales" }, { expr: "woo.sales" }],
    chart: "columns",
    grain: "week",
    compare: false,
    width: "half",
  },
  { type: "metric", title: "Spent on ads and sold per week", series: [{ expr: "x.ad_spend" }, { expr: "x.store_sales" }], chart: "columns", grain: "week", compare: false, width: "half" },
  { type: "sources", title: "Where the money came from", series: [], chart: "table", grain: "day", compare: false, width: "half" },
  { type: "note", title: "What we did this month", series: [], chart: "number", grain: "day", compare: false, width: "half", text: "" },
];

export const PRODUCTS_PACK: BusinessPack = {
  id: "products",
  label: "Products (online store)",
  description: "Online store, marketplaces (Amazon, Walmart, Home Depot…), products with a catalog.",
  types: ["ecommerce"],
  sources: [
    { provider: "amazon_seller", label: "Amazon", why: "Orders, sales and which products sell on Amazon.", href: "/app/connections/amazon" },
    { provider: "shopify", label: "Shopify", why: "Orders, net sales, refunds and products of your own store.", href: "/app/connections/shopify" },
    { provider: "walmart_seller", label: "Walmart", why: "Orders and products on Walmart.com.", href: "/app/connections/walmart" },
    { provider: "ebay", label: "eBay", why: "Orders, products and listing views on eBay. One sign-in.", href: "/app/connections/new" },
    { provider: "etsy", label: "Etsy", why: "Orders and products of your Etsy shop. One sign-in.", href: "/app/connections/new" },
    { provider: "mirakl", label: "Home Depot, Lowe's, Best Buy, Macy's…", why: "Orders and products on retailer marketplaces (Mirakl).", href: "/app/connections/mirakl" },
    { provider: "woocommerce", label: "WooCommerce", why: "Orders and products of a WordPress shop. One button.", href: "/app/connections/woocommerce" },
    { provider: "google_ads", label: "Google Ads", why: "Ad spend and sales from ads (Shopping, Performance Max).", href: "/app/connections/new" },
    { provider: "meta_ads", label: "Meta Ads (Facebook + Instagram)", why: "Ad spend and sales from ads.", href: "/app/connections/meta" },
    { provider: "ga4", label: "Google Analytics 4", why: "Visits, carts and purchases on your own site.", href: "/app/connections/new" },
    { provider: "google_merchant_center", label: "Google Merchant Center", why: "How often each product is shown and clicked on Google.", href: "/app/connections/new" },
    {
      provider: "marketplaces_more",
      label: "TikTok Shop, Target, Wayfair",
      why: "Orders and products from these marketplaces.",
      href: "/app/connections/new",
      soon: true,
      meanwhile: { label: "Upload a CSV", href: "/app/connections/csv" },
    },
  ],
  dashboard: DASHBOARD,
  assistantNotes: [
    "This business sells products online: its own store and/or marketplaces (Amazon, Walmart, Home Depot, Lowe's and others). A result is an order; look at net sales, orders, average order, refunds and ad spend as a share of sales (ACoS/TACoS).",
    "Compare stores and marketplaces with each other, find the products that sell best and the ones with many refunds, and say which channel each product should be pushed in.",
    "When product-level numbers are missing, say so and suggest connecting the store, instead of guessing.",
  ],
  starterQuestions: [
    "Which products sell best, and on which marketplace?",
    "What did each $1 of ads bring back this month?",
    "Which products have the most refunds?",
  ],
};
