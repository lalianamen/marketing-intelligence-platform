import { tk } from "@/lib/i18n";
import type { StudioPlatform } from "./platforms";

// Can the ad account pay for ads? The card itself is only ever entered at Meta or Google: here we
// read what they tell about it, say it in plain words and link to their own payment page.

/**
 * ok: a payment method is there. no_card: Meta says there is none. not_set: Google shows no payment set up.
 * debt: a payment did not go through. payment_stopped / stopped / review: the account cannot run ads now.
 * unknown: the platform does not tell (Google never tells about the card; Meta tells only full-access people).
 */
export type PaymentState = "ok" | "no_card" | "not_set" | "debt" | "payment_stopped" | "stopped" | "review" | "unknown";

export interface PaymentInfo {
  state: PaymentState;
  /** The payment method as the platform names it, e.g. "Visa *1234". */
  method?: string | null;
  /** What is owed, in whole currency units. */
  owed?: number | null;
  currency?: string | null;
}

export type PaymentPlatform = "meta_ads" | "google_ads" | "microsoft_ads";
export const hasPaymentCheck = (p: StudioPlatform | string): p is PaymentPlatform => p === "meta_ads" || p === "google_ads" || p === "microsoft_ads";
/** Who takes the money, as the person knows it. */
export const PAYMENT_WHO: Record<PaymentPlatform, string> = { meta_ads: "Meta", google_ads: "Google", microsoft_ads: "Microsoft" };

/** The payment page of the ad account, on the platform's own site. */
export function paymentUrl(platform: PaymentPlatform, externalId: string): string {
  // Google opens the account the person used last: the form names the right one next to the link.
  if (platform === "google_ads") return "https://ads.google.com/aw/billing/settings";
  if (platform === "microsoft_ads") return "https://ads.microsoft.com";
  const id = /^act_(\d{1,30})$/.exec(externalId)?.[1];
  return `https://business.facebook.com/billing_hub/payment_settings${id ? `?asset_id=${id}&payment_account_id=${id}` : ""}`;
}

/** What the person reads. {who}: Meta, Google or Microsoft. bad: ads will not run until it is fixed. */
export const PAYMENT_TEXT: Record<PaymentState, { bad: boolean; title: string; text: string; button: string }> = {
  ok: { bad: false, title: tk("Payment is set up"), text: "", button: tk("Change") },
  no_card: {
    bad: true,
    title: tk("No card in this ad account"),
    text: tk("Without it the ad can be created, but {who} will not show it to anyone. Add a card on {who}'s own page and come back here."),
    button: tk("Add a card"),
  },
  not_set: {
    bad: true,
    title: tk("Check the card in this ad account"),
    text: tk("{who} shows no payment set up here. Without it the ad will not run. Open {who}'s own page, add a card if there is none, and come back here."),
    button: tk("Add a card"),
  },
  debt: {
    bad: true,
    title: tk("The last payment for ads did not go through"),
    text: tk("{who} may stop the ads until it is paid. Pay or change the card on {who}'s own page and come back here."),
    button: tk("Pay or change the card"),
  },
  payment_stopped: {
    bad: true,
    title: tk("{who} stopped this ad account because of a payment problem"),
    text: tk("Ads do not run until it is solved. Open the payment page: {who} says there what to do."),
    button: tk("Open the payment page"),
  },
  stopped: {
    bad: true,
    title: tk("This ad account is not active"),
    text: tk("{who} stopped or closed it, or its setup is not finished. Ads do not run from it. Open {who} to see why."),
    button: tk("Open the payment page"),
  },
  review: {
    bad: true,
    title: tk("{who} is checking this ad account"),
    text: tk("Ads may not run until the check is over. Open the payment page to see if {who} asks for something."),
    button: tk("Open the payment page"),
  },
  unknown: { bad: false, title: tk("Is there a card in this ad account?"), text: tk("{who} does not tell us. Without a card the ad will not run."), button: tk("Check or add a card") },
};
