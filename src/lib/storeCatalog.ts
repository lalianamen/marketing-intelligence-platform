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
