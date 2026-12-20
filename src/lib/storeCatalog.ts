// Stores and marketplaces (Shopify, WooCommerce, Amazon, Walmart, Mirakl marketplaces): the
// connector's table has one row per day and product. Only product numbers are stored: never
// the buyer's name, address, email or phone.

import type { Ga4Group } from "./ga4Catalog";

export const STORE_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day and product (everything)",
    summary: "Per day and product: units sold, orders, sales, refunds and net sales. Always on.",
    dimensions: [
      { name: "date", description: "Day the order was placed (the company's time zone)." },
      { name: "channel", description: "Where it sold: Shopify, Amazon, Walmart, Lowe's…" },
      { name: "sku", description: "The product's SKU (seller's own code)." },
      { name: "product", description: "Product name." },
    ],
    metrics: [
      { name: "units", description: "Units sold." },
      { name: "orders", description: "Orders with this product." },
      { name: "sales", description: "Money for the product after discounts, without tax and shipping." },
      { name: "refunds", description: "Money given back for the product." },
      { name: "net_sales", description: "Sales minus refunds." },
    ],
  },
];

// Google Merchant Center: one row per day, product and kind of listing (free or Shopping ad).
export const MERCHANT_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day and product (everything)",
    summary: "Per day and product: how often it was shown and clicked on Google, free listings and Shopping ads separately. Always on.",
    dimensions: [
      { name: "date", description: "Day (Merchant Center's time zone)." },
      { name: "channel", description: "Google free listings or Google Shopping ads." },
      { name: "sku", description: "The product's ID in your Merchant Center feed (usually the SKU)." },
      { name: "product", description: "Product title." },
    ],
    metrics: [
      { name: "impressions", description: "How often the product was shown." },
      { name: "clicks", description: "Clicks on the product." },
      { name: "google_conversions", description: "Purchases Google attributed to these clicks (needs conversion tracking)." },
      { name: "google_conversion_value", description: "Money of those purchases." },
    ],
  },
];
