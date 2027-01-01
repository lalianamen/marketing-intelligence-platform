import { tk } from "../i18n";
import type { ScreenHelp } from "./types";

const FREE = tk("Nothing: this part of the platform is free to use.");

/** "What is this page for?" on every screen. */
export const SCREENS = {
  dashboard: {
    what: tk("The main numbers of your business on one screen: how much went on ads, how many people contacted you and how much money came back."),
    how: [
      tk("Choose the period at the top: every number is compared with the same length of time before it."),
      tk("Press “?” next to a number to see what it means."),
      tk("Press “Customize dashboard” to add, remove or move blocks. You cannot break anything: “Back to standard widgets” returns the usual set."),
    ],
    cost: FREE,
  },
  weekly: {
    what: tk("Last week in three numbers: how much went on ads, what the ads brought and what the whole business earned. Below is one thing to do this week."),
    how: [
      tk("Press the button on your phone once. After that the results come by themselves every Monday at 9 in the morning."),
      tk("On iPhone, first add the platform to the Home Screen: Apple only lets installed apps send notifications."),
    ],
    cost: FREE,
  },
  analytics: {
    what: tk("Charts and tables from all your sources, sorted into boards by topic: search, sales, ads."),
    how: [tk("Pick a board and a period."), tk("Press “Edit boards” to build your own: tick the numbers you want to compare, even from different services.")],
    cost: FREE,
  },
  funnel: {
    what: tk("The path of a customer step by step: came to the site, signed up, paid. You see at which step people leave."),
    how: [tk("Connect your app's database (Supabase) once."), tk("Look for the biggest drop between two steps: fixing it usually brings more than buying more ads.")],
    cost: tk("The page is free. Supabase has a free plan; Pro costs $25 a month."),
  },
  leads: {
    what: tk("Everyone who called, sent a request or wrote, in one list: from your own request page, from forms in Facebook and Instagram, from CallRail and Google Local Services. You see who still waits for an answer."),
    how: [
      tk("Put the link to your request page into Instagram, Google Maps, Yelp and on your website: each place has its own link, so you see what brings people."),
      tk("Answer with one button: Call, Text or E-mail. Then mark how it went: in progress, booked, paid."),
      tk("For a paid job write the amount. The table below then shows which channel brings money, not only calls."),
    ],
    cost: tk("The list, the request page and the e-mails are free. Ads are paid to Facebook or Google, CallRail is a separate paid service, and you can do without it."),
  },
  assistant: {
    what: tk("A chat where AI reads your numbers, answers in plain words and prepares ads. For example: “which ads bring the cheapest customers?” or “I want more calls from Glendale, $20 a day”."),
    how: [
      tk("Each AI you connect is one assistant. Choose who answers, and add more with “+ Add an AI”."),
      tk("Ask a question as you would ask a person."),
      tk("For an ad, say what you offer, where and the budget. Check the card that appears and press “Create”, then “Switch on”. Until then nothing is spent."),
    ],
    cost: tk("The platform charges nothing. You pay the AI company for each question, usually from under a cent to about 20 cents."),
  },
  ai: {
    what: tk("Here you connect AI to the platform: Claude, ChatGPT, Gemini and others, with your own account."),
    how: [
      tk("Choose an AI. One is enough to start; Gemini and OpenRouter let you begin for free."),
      tk("Open its site by the link, create a key, copy it and paste it here."),
      tk("Done: it works in the Assistant, in ads and in product texts. Add others any time."),
    ],
    cost: tk("The platform charges nothing. You pay the AI company for each question, usually from under a cent to about 20 cents."),
  },
  ai_settings: {
    what: tk("Extra abilities and rules for your AI: search the internet, make charts, remember how you like answers."),
    how: [tk("Tick what you need. Everything can be switched off later."), tk("Write your goals once in “My instructions” and the AI keeps them in mind.")],
    cost: tk("Internet search with Claude: $10 for 1,000 searches, about 1 cent each. The rest costs only the usual price of a question."),
  },
  ai_skills: {
    what: tk("Know-how for your assistant: how to answer reviews, how to write an estimate, how to check an ad. The assistant picks the right skill by itself."),
    how: [
      tk("Add a ready set with one button, paste a link to a repository, or write your own in plain words."),
      tk("Tick the skills you need."),
      tk("Ask the assistant as usual. The answer shows which skill it used."),
    ],
    cost: tk("Skills are free. Each one that is on makes a question slightly longer, so keep on only what you use."),
  },
  studio: {
    what: tk("A place for your photos and videos. From here you post them to social networks and turn them into ads."),
    how: [tk("Upload a photo or a video."), tk("Connect your pages on the “Connectors” tab."), tk("Press “Place” on a file, tick where to post it and, if you want, set an ad budget.")],
    cost: tk("Storing and posting are free. You pay only for ads, straight from the card in your ad account."),
  },
  search_ads: {
    what: tk("Contextual ads: a person types “ac repair near me” into Google and sees your ad above the usual results. These people are already looking, so they are closer to a purchase than those who see ads in a feed."),
    how: [
      tk("Fill in the page, the place and the daily budget."),
      tk("Press “Suggest words and texts”: the assistant writes the words, stop words and ad texts. You check and change them."),
      tk("Create the ad. It appears on Google switched off, and starts only when you press Switch on."),
    ],
    cost: tk("You pay Google for clicks and calls from the ad, from the card in your ad account. The platform charges nothing."),
  },
  audience: {
    what: tk("Ads for one kind of customers in several channels at once. You say who you need and where; the platform writes the search words, the ad texts and the message for Telegram."),
    how: [
      tk("Choose the customers, the city and what you offer them, then press “Prepare the ads”."),
      tk("Look through the texts, set the budget for a day and press “Create”. The ads appear switched off."),
      tk("Check each ad and press Switch on. In Telegram you send the message yourself."),
    ],
    cost: tk("The platform charges nothing. Your AI account takes a few cents for the texts. Google, Microsoft and Meta take money for ads only after you switch them on."),
  },
  telegram: {
    what: tk("One ad for many Telegram groups and channels. Your bot posts it in your own channel; every other place opens with the text already typed in, and you press Send."),
    how: [
      tk("Find groups where ads are free, or channels that sell ads, and read their rules."),
      tk("A group that allows ads goes to “My places” at once. For a channel ask the admin first and add it after a yes."),
      tk("Write the ad, tick the places and go through them one by one. Each place gets its own link, so you see which one brings buyers."),
    ],
    cost: tk("Telegram charges nothing for posts. A search costs about 2–4 cents from your DataForSEO balance. An admin may ask for money: you agree and pay them yourself."),
  },
  studio_channels: {
    what: tk("Your pages and ad accounts: where files are posted and where ads run."),
    how: [tk("Connect only the networks you use. One is enough to start."), tk("Sign in on the network's own page and tick what the platform may use. You can disconnect at any time.")],
    cost: tk("Connecting and posting are free. You pay only for ads."),
  },
  magic: {
    what: tk("Your AI turns one picture or video into a ready ad: it looks at the file and your site, chooses who sees the ad and where, and writes the text."),
    how: [
      tk("Choose what you want to achieve. Add a few words if you like: the offer, the city."),
      tk("Check the text, the city and the budget for a day. Everything can be changed."),
      tk("Press Publish and confirm the amount. The ad is built and switched on by itself."),
    ],
    cost: tk("The platform charges nothing. Your AI account takes a few cents for the setup. The ad platform takes money from the card in your ad account, up to the budget you confirm."),
  },
  place: {
    what: tk("Sends this file to the places you tick: as a free post, as a paid ad, or both."),
    how: [tk("Publish a post: tick the pages. Free. Facebook and Instagram are together in one block, other channels are below."), tk("Advertise: tick the ad account in the same block, set the budget, the place and the goal. The ad is created switched off, so you check it first."), tk("Write the text, choose now or a date, and press Place.")],
    cost: tk("Posts are free. An ad spends nothing until you press “Switch on”; then up to the budget you set."),
  },
  connections: {
    what: tk("Connectors bring numbers from other services here: ads, website, calls, payments. After that they update by themselves every night."),
    how: [
      tk("Start with the first items of the set for your kind of business."),
      tk("The label shows the price of the service itself. Many are free."),
      tk("You can disconnect a service at any time."),
    ],
    cost: tk("Connecting is free. You pay a service directly, and only if it has its own price."),
  },
  access: {
    what: tk("Who else can see this company, and which tabs they see. Useful for a client, a partner or an employee."),
    how: [tk("Enter the person's email and tick the tabs they need."), tk("“View only” lets them look. “View and change” also lets them edit and connect services.")],
    cost: FREE,
  },
  settings: {
    what: tk("The company's name and type, handing it over to another owner, and clearing or deleting its data."),
    how: [tk("The business type only changes what the platform suggests first: your data stays."), tk("Clearing and deleting cannot be undone, so the platform asks you to confirm.")],
    cost: FREE,
  },
  start: {
    what: tk("The shortest way from your website to your first ad in Google: the platform reads the site, writes the ad and leads you through the rest."),
    how: [
      tk("Type the address of the site and check what the platform understood: services, cities, phone."),
      tk("Connect your Google Ads and say how much you can spend a day. The ad is made switched off."),
      tk("Look at it once more and press Switch on. You can stop at any step and come back later."),
    ],
    cost: tk("The platform charges nothing. Google takes money for clicks, and only after you switch the ad on."),
  },
  company_new: {
    what: tk("A company is one business. Each has its own numbers, connectors and people with access."),
    how: [tk("Only the name and the kind of business are needed. The rest can wait."), tk("Several businesses? Add each as a separate company.")],
    cost: FREE,
  },
  rank: {
    what: tk("Shows your place in Google for the searches you choose, in every city or ZIP code around you."),
    how: [tk("Create a DataForSEO account and enter its login below."), tk("Write 3–5 searches your customers type, for example “ac repair”."), tk("Choose the places. Once a week is enough: places in Google change slowly.")],
    cost: tk("You pay DataForSEO: the first payment is at least $50. The monthly cost is counted below while you choose."),
  },
  csv: {
    what: tk("Brings in numbers from any service as a table file, when there is no button for that service."),
    how: [tk("Download the template and fill it in, or export a report from the service."), tk("Upload the file, check the preview and confirm.")],
    cost: FREE,
  },
  products_sales: {
    what: tk("Which products sell, in which store, and which ones come back."),
    how: [tk("Connect at least one store or marketplace."), tk("Click a store to see only its products.")],
    cost: FREE,
  },
  products_orders: {
    what: tk("All orders from all stores in one list, so you do not open each store separately."),
    how: [tk("Connect at least one store or marketplace."), tk("Orders load by themselves from the connected stores.")],
    cost: FREE,
  },
  products_profit: {
    what: tk("What is left from each product after the marketplace fee, your costs, shipping and ads."),
    how: [tk("Enter what one unit costs you and what shipping costs."), tk("Check the marketplace fees at the bottom: usual rates are filled in, change them to yours.")],
    cost: FREE,
  },
  products_catalog: {
    what: tk("Your products in one place. Fill in a product once and publish it to several stores."),
    how: [tk("Add a product by hand or upload a file."), tk("Open the product and choose where to publish it.")],
    cost: tk("The catalog is free. Marketplaces may charge for listings: Etsy $0.20 each, eBay $0.35 each after the first 250 a month."),
  },
  products_table: {
    what: tk("The same catalog as one large table, handy for changing many products at once."),
    how: [tk("Click a cell, change the value and save."), tk("Each marketplace takes only the columns it needs.")],
    cost: FREE,
  },
  products_rules: {
    what: tk("What each marketplace requires: title length, photo size, required fields."),
    how: [tk("There is nothing to set up here: the platform checks these rules before publishing.")],
    cost: FREE,
  },
  products_feed: {
    what: tk("One link with your whole catalog. Facebook, Google and others read it and make ads for each product by themselves."),
    how: [tk("Copy the link and paste it into the ad service: the steps are below."), tk("Prices and stock then stay up to date by themselves.")],
    cost: tk("The link is free. You pay only for the ads."),
  },
  products_competitors: {
    what: tk("Your place in eBay and Amazon search and the prices of others for the same search."),
    how: [tk("Enter the words buyers type and pick your product."), tk("The platform checks every day and shows changes.")],
    cost: tk("eBay checks are free. Amazon checks use your DataForSEO balance: the first payment is at least $50, one check costs a fraction of a cent."),
  },
  products_inbox: {
    what: tk("Buyers' messages, questions and reviews from all stores in one list."),
    how: [tk("Start with the ones waiting for an answer."), tk("AI can write a draft; you check it and send.")],
    cost: tk("The list is free. An AI draft costs as much as one short question to your AI."),
  },
  platform: {
    what: tk("One-time setup for the platform owner. Regular users never see this page."),
    how: [tk("Each section switches on one Connect button for everyone."), tk("Do only the ones you need now. The rest can wait.")],
    cost: tk("Saving keys here is free. What each service costs its users is on the “Guide and prices” page."),
  },
} satisfies Record<string, ScreenHelp>;

export type ScreenId = keyof typeof SCREENS;
