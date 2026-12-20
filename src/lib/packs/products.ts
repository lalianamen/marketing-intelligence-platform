import type { BusinessPack } from "./types";

// Products / e-commerce: online stores and marketplaces. Store connectors (Shopify and others)
// are not built yet; until then orders and revenue come from CSV or Stripe.
export const PRODUCTS_PACK: BusinessPack = {
  id: "products",
  label: "Products (online store)",
  description: "Online store, marketplaces, products with a catalog.",
  types: ["ecommerce"],
  sources: [
    { provider: "shopify", label: "Shopify", why: "Orders, revenue and products.", href: "/app/connections/new", soon: true, meanwhile: { label: "Upload a CSV", href: "/app/connections/csv" } },
    { provider: "ga4", label: "Google Analytics 4", why: "Visits, carts and purchases on the site.", href: "/app/connections/new" },
    { provider: "google_ads", label: "Google Ads", why: "Ad spend and sales from ads.", href: "/app/connections/new" },
    { provider: "meta_ads", label: "Meta Ads (Facebook + Instagram)", why: "Ad spend and sales from ads.", href: "/app/connections/new" },
    { provider: "stripe", label: "Stripe", why: "Money received, if you take payments with Stripe.", href: "/app/connections/stripe" },
  ],
  assistantNotes: [
    "This business sells products online. A result is an order; look at revenue, orders, average order value and return on ad spend.",
    "When product-level numbers are missing, say so and suggest uploading them, instead of guessing.",
  ],
  starterQuestions: [
    "What did each $1 of ads bring back this month?",
    "Which channel brings orders at the lowest cost?",
  ],
};
