import type { BusinessPack } from "./types";

// Online service / SaaS: subscriptions, courses, apps, B2B services. Built and checked on LICENA.
// The dashboard stays the platform's standard one (it was made for this direction).
export const SAAS_PACK: BusinessPack = {
  id: "saas",
  label: "Online service (SaaS)",
  description: "Subscriptions, online courses, apps, B2B services.",
  types: ["digital_products", "b2b_leads"],
  sources: [
    { provider: "app_database", label: "Your app's database (Supabase)", why: "Sign-ups, trials and payments of your users; powers the Funnel.", href: "/app/connections/new" },
    { provider: "stripe", label: "Stripe", why: "Money actually received: first payments and renewals.", href: "/app/connections/stripe" },
    { provider: "ga4", label: "Google Analytics 4", why: "Visits and where people came from.", href: "/app/connections/new" },
    { provider: "google_search_console", label: "Google Search Console", why: "Searches that bring people to your site.", href: "/app/connections/new" },
    { provider: "bing_webmaster", label: "Bing Webmaster Tools", why: "Bing and Copilot search.", href: "/app/connections/new" },
    { provider: "google_ads", label: "Google Ads", why: "Ad spend and clicks.", href: "/app/connections/new" },
  ],
  assistantNotes: [
    "This is an online service (subscriptions, courses, apps or a B2B service). A result is a sign-up, then a first payment, then renewals.",
    "Look at cost per first payment by channel, trial-to-paid rate, renewals and cancellations (churn), and revenue per sign-up.",
  ],
  starterQuestions: [
    "Which channel brings the cheapest paying customers?",
    "How many sign-ups turned into payments this month, and where do people drop off?",
    "How many subscriptions renewed and how many were cancelled?",
  ],
};
