import { tk } from "../i18n";

// How the state of a post or an ad is shown, on the server and in the browser.

export const STATUS_TONE: Record<string, "green" | "amber" | "red" | "blue" | "gray"> = {
  published: "green",
  active: "green",
  paused: "gray",
  partial: "amber",
  publishing: "blue",
  working: "blue",
  creating: "blue",
  pending: "blue",
  scheduled: "blue",
  failed: "red",
  cancelled: "gray",
  ended: "gray",
};

export const STATUS_LABEL: Record<string, string> = {
  published: tk("Published"),
  active: tk("Running"),
  paused: tk("Ready, switched off"),
  partial: tk("Partly published"),
  publishing: tk("Publishing…"),
  working: tk("Publishing…"),
  creating: tk("Building…"),
  pending: tk("Waiting"),
  scheduled: tk("Scheduled"),
  failed: tk("Failed"),
  cancelled: tk("Cancelled"),
  ended: tk("Ended"),
};
