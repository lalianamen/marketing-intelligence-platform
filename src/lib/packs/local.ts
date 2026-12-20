import type { Block } from "../boards";
import type { BusinessPack } from "./types";

// Local business: service-area businesses (HVAC, plumbing, repair, cleaning) and places with
// walk-in customers (shops, salons, clinics). A result is a call or a lead, then a paid job.
// Sources not built yet (Google Business Profile, call tracking, field-service CRMs) are listed
// with a way to get the numbers today (results by hand, CSV), so the setup is never a dead end.

const q = (title: string, expr: string): Omit<Block, "id"> => ({ type: "metric", title, series: [{ expr }], chart: "number", grain: "day", compare: true, width: "quarter" });

const DASHBOARD: Omit<Block, "id">[] = [
  { type: "hero", title: "Spent on ads → money back", series: [{ expr: "x.ad_spend" }, { expr: "x.revenue" }], chart: "number", grain: "day", compare: true, width: "full" },
  q("Leads and calls", "x.leads"),
  q("Cost per lead", "x.cost_per_lead"),
  q("Jobs sold", "x.sales"),
  q("Cost per job", "x.cost_per_sale"),
  { type: "metric", title: "Leads per week: Google Local Services and Yelp", series: [{ expr: "gads.lsa_leads" }, { expr: "yelp.leads" }], chart: "columns", grain: "week", compare: false, width: "half" },
  { type: "metric", title: "Spent and got back per week", series: [{ expr: "x.ad_spend" }, { expr: "x.revenue" }], chart: "columns", grain: "week", compare: false, width: "half" },
  { type: "reach", title: "Reach map", series: [], chart: "number", grain: "day", compare: false, width: "full" },
  { type: "sources", title: "Where the money came from", series: [], chart: "table", grain: "day", compare: false, width: "half" },
  { type: "note", title: "What we did this month", series: [], chart: "number", grain: "day", compare: false, width: "half", text: "" },
  { type: "map", title: "Activity map", series: [], chart: "number", grain: "day", compare: false, width: "full" },
];

export const LOCAL_PACK: BusinessPack = {
  id: "local",
  label: "Local business",
  description: "Service in your area (HVAC, plumbing, repair, cleaning) or a place customers visit (shop, salon, clinic).",
  types: ["local_service", "retail_store"],
  sources: [
    { provider: "google_ads", label: "Google Ads + Local Services Ads", why: "Ad spend and clicks, and Local Services leads (calls, messages, bookings) with the Google Guaranteed badge.", href: "/app/connections/new" },
    {
      provider: "google_business_profile",
      label: "Google Business Profile",
      why: "Views on Google Maps and Search, calls, direction requests, website clicks and reviews.",
      href: "/app/connections/new",
      soon: true,
      meanwhile: { label: "Enter calls by hand", href: "/app?edit=1#results" },
    },
    { provider: "yelp_ads", label: "Yelp", why: "Yelp page views, calls, messages and quotes, reviews and Yelp Ads.", href: "/app/connections/yelp" },
    { provider: "ga4", label: "Google Analytics 4", why: "Visits to your site and the cities they come from.", href: "/app/connections/new" },
    { provider: "google_search_console", label: "Google Search Console", why: "Searches that bring people to your site.", href: "/app/connections/new" },
    {
      provider: "call_tracking",
      label: "Call tracking (CallRail and others)",
      why: "Every call: which ad or page it came from, missed calls, call length.",
      href: "/app/connections/new",
      soon: true,
      meanwhile: { label: "Enter calls by hand", href: "/app?edit=1#results" },
    },
    {
      provider: "field_service_crm",
      label: "Jobs and invoices (Housecall Pro, Jobber, ServiceTitan)",
      why: "Booked jobs and money received, so you see which ads bring paid jobs.",
      href: "/app/connections/new",
      soon: true,
      meanwhile: { label: "Enter jobs and money by hand", href: "/app?edit=1#results" },
    },
  ],
  dashboard: DASHBOARD,
  assistantNotes: [
    "This is a local business: it serves customers in its area (for example HVAC, plumbing, repair) or has a place customers visit. A result is a call or a lead, then a booked and paid job.",
    "Look at cost per lead and per paid job by channel (Google Ads, Local Services Ads, Yelp, search), missed calls, reviews and rating, and which cities or ZIP codes bring leads.",
    "Demand is seasonal (for HVAC: cooling in summer heat, heating in cold weeks): compare with the same weeks last year before calling a change good or bad.",
  ],
  starterQuestions: [
    "How much did one lead and one paid job cost this month, by channel?",
    "Which areas bring the most leads, and where are we weak in Google?",
    "What should we change in ads before the next busy season?",
  ],
  adGoal: { meta_ads: "calls" },
};
