// CallRail data a connector collects into ONE table: one row per day and call source
// (Google Business Profile, Google Ads, website, Yelp…). Only counts and durations are
// stored in the reports: never the caller's name, phone number, city or the recording (the people themselves go to public.leads, see server/leadSources.ts).

import type { Ga4Group } from "./ga4Catalog";

export const CALLRAIL_GROUPS: Ga4Group[] = [
  {
    id: "core",
    core: true,
    title: "Day and call source (everything)",
    summary: "Calls per day and source: all calls, answered, missed, voicemails, first-time callers and talk time. Always on.",
    dimensions: [
      { name: "date", description: "Day the call started (the company's time zone)." },
      { name: "campaign_id", description: "Call source as CallRail names it, in small letters." },
      { name: "campaign_name", description: "Call source, e.g. Google My Business, Google Ads, Website." },
    ],
    metrics: [
      { name: "calls", description: "Incoming calls." },
      { name: "answered", description: "Calls someone answered." },
      { name: "missed", description: "Calls nobody answered." },
      { name: "voicemails", description: "Calls that went to voicemail." },
      { name: "first_time_callers", description: "Calls from a number that never called before." },
      { name: "talk_seconds", description: "Total length of the calls, seconds." },
      { name: "average_seconds", description: "Average call length, seconds (not added up)." },
    ],
  },
];
