import type { BusinessPack } from "./types";

export const OTHER_PACK: BusinessPack = {
  id: "other",
  label: "Other",
  description: "Anything else.",
  types: ["other"],
  sources: [
    { provider: "ga4", label: "Google Analytics 4", why: "Visits and where people came from.", href: "/app/connections/new" },
    { provider: "google_ads", label: "Google Ads", why: "Ad spend and clicks.", href: "/app/connections/new" },
    { provider: "manual", label: "Results entered by hand", why: "Leads, sales and money received per month.", href: "/app?edit=1#results" },
  ],
  assistantNotes: [],
  starterQuestions: ["What changed this month compared with last month?"],
};
