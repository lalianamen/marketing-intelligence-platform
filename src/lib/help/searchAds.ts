import { tk } from "../i18n";
import type { SearchGoal } from "../studio/searchAds";
import type { SettingHelp } from "./adForm";

// Google Search ads in plain words: the "?" next to each setting and the text next to each goal.

export const SEARCH_HELP = {
  site: {
    what: tk("The page that opens after a click. The assistant reads it to choose words and write the texts."),
    up: tk("A page about exactly the service from the ad: more calls and sales, and Google often charges less for a click."),
    down: tk("A general home page: people have to search again and many leave."),
    tip: tk("If you have a separate page for a service, give its address, not the home page."),
  },
  what: {
    what: tk("The services or products to advertise. The assistant makes a separate set of words and texts for each."),
    tip: tk("Start with one or two that bring the most money. Separate them with commas."),
  },
  where: {
    what: tk("Only people who are in this place see the ad."),
    up: tk("A bigger place: more searches."),
    down: tk("A smaller place: fewer searches, but no money goes to people you cannot serve."),
    tip: tk("If you travel to customers, choose the city and how far you drive. If you sell online, choose the state or country."),
  },
  budget: {
    what: tk("How much Google may spend on this ad per day, on average. You pay for clicks and calls from the ad, not for views."),
    up: tk("A bigger budget: more clicks, and you see sooner which words work."),
    down: tk("A smaller budget: less risk, but the ad may stop showing in the middle of the day."),
    tip: tk("On some days Google may spend up to twice this amount, but never more than 30.4 daily budgets in a month."),
  },
  maxClick: {
    what: tk("The most you agree to pay for one click."),
    up: tk("A higher limit: the ad is shown more often and higher on the page."),
    down: tk("A lower limit: cheaper clicks, but fewer of them. Too low, and the ad is not shown at all."),
    tip: tk("Divide the daily budget by 5: with $25 a day, the limit is $5. If there are no views after 2–3 days, raise it."),
  },
  language: {
    what: tk("The language of the words and texts. The ad is shown to people who search in this language."),
    tip: tk("The page should be in the same language, otherwise people close it."),
  },
  hours: {
    what: tk("Show the ad around the clock, or only on some days and hours."),
    up: tk("Only working hours: more calls get answered, fewer lost customers."),
    down: tk("Fewer hours: fewer searches in which the ad takes part."),
    tip: tk("For calls choose the hours when somebody picks up the phone. For a website leave All the time."),
  },
  phone: {
    what: tk("Google puts a call button with this number into the ad."),
    tip: tk("A tap on the button costs the same as a click."),
  },
  keywords: {
    what: tk("What people type in Google. The ad is shown when a search matches one of these phrases."),
    up: tk("More phrases: more searches in which the ad takes part."),
    down: tk("Phrases that are too general bring people who only look, and money is wasted."),
    tip: tk("Keep phrases that a buyer would type: “ac repair glendale”, not “air conditioner”."),
  },
  match: {
    what: tk("How close a search must be to your phrase."),
    up: tk("“Same meaning”: more searches, including wordings you did not think of."),
    down: tk("“Only these phrases”: fewer views, but almost no accidental clicks."),
    tip: tk("Start with “Same meaning” and the stop words below."),
  },
  headlines: {
    what: tk("Google shows up to 3 of these at a time and finds out which ones people click."),
    up: tk("8–12 different headlines: Google has more to choose from, and the ad is shown more often."),
    down: tk("Headlines that say the same thing: nothing to choose from."),
    tip: tk("Up to 30 characters each. Only what is true: a price, a term, a guarantee."),
  },
  descriptions: {
    what: tk("The text under the headline. Google shows one or two at a time."),
    tip: tk("Up to 90 characters each. Say what the person gets and what to do next."),
  },
  negatives: {
    what: tk("If a search has one of these words, the ad is not shown and nothing is spent."),
    up: tk("Good stop words save money: no clicks from people who look for a job or for something free."),
    down: tk("A stop word that is too general can also hide the ad from real customers."),
    tip: tk("One per line. Check that nothing here describes your service."),
  },
  callouts: {
    what: tk("Short lines under the ad, for example “Licensed and Insured”. They make it larger at no extra cost."),
    tip: tk("Up to 25 characters each. Write only what is true. It can be left empty."),
  },
} satisfies Record<string, SettingHelp>;
export type SearchHelpId = keyof typeof SEARCH_HELP;

export const SEARCH_GOAL: Record<SearchGoal, { label: string; what: string; fit: string; up: string; down: string; need: string }> = {
  calls: {
    label: tk("Phone calls"),
    what: tk("The ad gets a call button: on a phone a person taps it and calls you. Some people will open the site instead."),
    fit: tk("repair, installation and other services people order by phone."),
    up: tk("calls from people who need the service now."),
    down: tk("the way to the customer: no need to fill in a form."),
    need: tk("a phone number and somebody who answers it."),
  },
  traffic: {
    label: tk("Visits to my website"),
    what: tk("Google brings as many clicks to your page as the budget allows."),
    fit: tk("for a start and for a new site: nothing has to be set up in advance."),
    up: tk("visits of people who searched for this themselves."),
    down: tk("the price of a click. But a visit is not a sale yet."),
    need: tk("a page that says at once what you offer and what to do next."),
  },
  conversions: {
    label: tk("Sign-ups and purchases on my website"),
    what: tk("Google looks for people who are likely to sign up or pay, and decides itself how much to offer for a click."),
    fit: tk("when the site already brings sign-ups or sales every week."),
    up: tk("sign-ups, requests and sales."),
    down: tk("empty visits. There are fewer clicks and each costs more."),
    need: tk("conversions set up in Google Ads (Goals → Conversions). Without them the ad is not created."),
  },
};
