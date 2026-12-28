import { tk } from "../i18n";
import type { ServiceHelp } from "./types";

/** The day the prices below were read on the services' own pages. Update it together with the prices. */
export const PRICES_CHECKED = "2026-12-22";

const S = (id: string, name: string, h: Omit<ServiceHelp, "id" | "name">): [string, ServiceHelp] => [id, { id, name, ...h }];

/** By connector id (connector_providers.id), plus the channels of the Media library and the position data service. */
export const SERVICES: Record<string, ServiceHelp> = Object.fromEntries([
  // --- Site and search ---
  S("ga4", "Google Analytics 4", {
    what: tk("Google's visitor counter for your website: how many people came, from where, and what they did."),
    why: tk("Shows which ads, searches and sites bring people. Connect it first if you have a website."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("Google does not charge for the standard version.")],
    url: "https://marketingplatform.google.com/about/analytics/",
  }),
  S("google_search_console", "Google Search Console", {
    what: tk("Google's report on how your site shows up in regular (not paid) search."),
    why: tk("Shows which words people type to find you and your place for each one, so you know what to improve on the site."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("Google does not charge for it.")],
    url: "https://developers.google.com/webmaster-tools/pricing",
  }),
  S("bing_webmaster", "Bing Webmaster Tools", {
    what: tk("The same kind of report as Search Console, for Microsoft's Bing search."),
    why: tk("Adds the people who find you through Bing. Nice to have; connect it after Google."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("Microsoft does not charge for it.")],
    url: "https://www.bing.com/webmasters/about",
  }),
  S("microsoft_clarity", "Microsoft Clarity", {
    what: tk("Watches how visitors use your pages: how far they scroll, where they click and where they get stuck."),
    why: tk("Helps when people visit the site but do not call or buy: you see what gets in their way."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("Microsoft does not charge for it.")],
    url: "https://clarity.microsoft.com/pricing",
  }),

  // --- Local business ---
  S("google_business_profile", "Google Business Profile", {
    what: tk("Your business card on Google Maps and in Google search: address, hours, phone, photos and reviews."),
    why: tk("Shows how many people saw you on the map, called, asked for directions or left a review. A must for a local business."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("Creating and running the profile is free.")],
    url: "https://business.google.com/us/business-profile/",
  }),
  S("yelp_ads", "Yelp", {
    what: tk("A site and app where people look for local services and read reviews."),
    why: tk("Shows views, calls, quote requests and reviews from Yelp, and what Yelp ads bring. Skip it if customers do not find you there."),
    kind: "ads",
    price: tk("Page free, ads from $5 a day"),
    cost: [
      tk("The business page is free."),
      tk("Yelp Ads are optional: from about $5 a day on average, no long contract when you buy them yourself."),
      tk("Yelp opens its reports only to advertisers with a certain level of spending and to partners. Ask your Yelp representative before you count on it."),
    ],
    url: "https://business.yelp.com/products/yelp-ads/",
  }),
  S("callrail", "CallRail", {
    what: tk("Gives you separate phone numbers for each ad and place, and passes the calls to your usual phone."),
    why: tk("Shows which ad or site made people call, and how many calls you missed. Useful when customers mostly phone you."),
    kind: "paid",
    price: tk("From $50 a month"),
    cost: [
      tk("Plans: $50, $95, $150 or $195 a month."),
      tk("Each includes 5 local numbers and 250 minutes; more numbers and minutes cost extra."),
      tk("The first 14 days are free."),
    ],
    url: "https://www.callrail.com/pricing",
  }),

  // --- Ads ---
  S("google_ads", "Google Ads", {
    what: tk("Paid ads in Google search, on YouTube, in Maps and on other sites."),
    why: tk("Shows how much you spent and what each click and result cost, next to the money it brought. Connect it if you advertise on Google."),
    kind: "ads",
    price: tk("You pay only for ads"),
    cost: [
      tk("Opening an account is free. You set the daily budget; in search you usually pay for each click."),
      tk("On a busy day Google may spend up to twice the daily budget, but never more than 30.4 daily budgets in a month."),
      tk("Local Services Ads: you pay for each lead (a call or message), not for clicks."),
    ],
    url: "https://business.google.com/us/google-ads/how-ads-work/",
  }),
  S("microsoft_ads", "Microsoft Ads (Bing)", {
    what: tk("Paid ads above the results of Bing search. You can also add the partner sites that search with Microsoft."),
    why: tk("Fewer people search there than in Google, but fewer businesses advertise, too. A Google search ad can be repeated here with one button, and its spend stands next to your other channels."),
    kind: "ads",
    price: tk("You pay only for ads"),
    cost: [
      tk("Opening an account is free. You set the daily budget and pay for clicks."),
      tk("On a busy day Microsoft may spend more than the daily budget, usually less than twice as much."),
    ],
    url: "https://ads.microsoft.com",
  }),
  S("meta_ads", "Meta Ads (Facebook + Instagram)", {
    what: tk("Paid ads on Facebook and Instagram, shown to people by place, age and interests."),
    why: tk("Shows spending, clicks, leads and purchases of these ads next to your other channels."),
    kind: "ads",
    price: tk("You pay only for ads"),
    cost: [
      tk("Opening an account is free. You set the budget yourself."),
      tk("Meta advises a budget of at least $5 and running the ad for more than six days."),
    ],
    url: "https://www.facebook.com/business/ads/pricing",
  }),
  S("facebook_page", "Facebook Page", {
    what: tk("Your business Page on Facebook: posts, videos, stories and followers."),
    why: tk("Shows how many people see your posts without ads, visit the Page, react and follow."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("The Page and its statistics are free.")],
    url: "https://www.facebook.com/business/pages",
  }),
  S("instagram", "Instagram", {
    what: tk("Your business profile on Instagram: posts, reels, stories and followers."),
    why: tk("Shows how many people see your posts without ads, react, follow and tap your contact buttons."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("The profile and its statistics are free. It must be a Business or Creator account linked to your Facebook Page.")],
    url: "https://business.instagram.com/",
  }),
  S("tiktok_ads", "TikTok Ads", {
    what: tk("Paid video ads on TikTok."),
    why: tk("For reaching new people with short videos. Needs a bigger daily budget than Meta or Google."),
    kind: "ads",
    price: tk("Ads from $20 a day"),
    cost: [
      tk("Opening an account is free."),
      tk("TikTok's minimum: more than $20 a day for one ad group, more than $50 when the budget is set for the whole campaign."),
    ],
    url: "https://ads.tiktok.com/help/article/budget",
  }),

  // --- Channels of the Media library ---
  S("facebook_instagram", "Facebook + Instagram", {
    what: tk("Your business Page on Facebook and your business profile on Instagram."),
    why: tk("Post photos and videos to both from here at once, now or on a schedule."),
    kind: "free",
    price: tk("Posts are free"),
    cost: [tk("The Page, the profile and posts are free."), tk("You pay only if you run ads: you set the budget yourself.")],
    url: "https://www.facebook.com/business/ads/pricing",
  }),
  S("youtube", "YouTube + Google Ads", {
    what: tk("Your video channel, and Google's ad account for showing videos and pictures as ads."),
    why: tk("Publish videos from here and see how they do. Google Ads is optional."),
    kind: "free",
    price: tk("Videos are free"),
    cost: [tk("The channel and uploading videos are free."), tk("You pay only if you run ads: you set the budget yourself.")],
    url: "https://business.google.com/us/google-ads/how-ads-work/",
  }),
  S("tiktok", "TikTok", {
    what: tk("Your TikTok account for short videos."),
    why: tk("Publish the same video to TikTok together with your other channels."),
    kind: "free",
    price: tk("Posts are free"),
    cost: [tk("The account and posts are free. Ads are separate, see TikTok ads.")],
    url: "https://ads.tiktok.com/help/article/budget",
  }),

  S("x_twitter", "X (Twitter)", {
    what: tk("Your account on X, the network that used to be called Twitter: short posts with a picture or a video."),
    why: tk("Publish there together with your other channels and see how many people saw and clicked your posts."),
    kind: "ads",
    price: tk("From 1.5¢ a post"),
    cost: [
      tk("The X account itself is free. X charges for posting through other platforms, and the owner of this platform pays it."),
      tk("A post without a link costs 1.5 cents, with a link 20 cents."),
      tk("Reading the numbers costs 0.1–0.5 cent per post."),
    ],
    url: "https://docs.x.com/x-api/getting-started/pricing",
  }),

  // --- Money and your own app ---
  S("stripe", "Stripe", {
    what: tk("A service that takes card payments on websites and by link."),
    why: tk("Shows the money you really received, so ads can be compared with income. Connect it if you already take payments with Stripe."),
    kind: "ads",
    price: tk("2.9% + 30¢ per payment"),
    cost: [tk("No monthly or setup fee."), tk("Stripe keeps 2.9% + 30¢ of each successful US card payment."), tk("Connecting it here adds no cost.")],
    url: "https://stripe.com/pricing",
  }),
  S("app_database", "Supabase", {
    what: tk("A database where many apps and online services keep their users and payments."),
    why: tk("Builds the Funnel: who came, signed up and paid. Only for businesses with their own app on Supabase."),
    kind: "ads",
    price: tk("Free plan, or $25 a month"),
    cost: [tk("Free plan: up to 500 MB of data; the project pauses after a week without use."), tk("Pro plan: $25 a month, never pauses."), tk("Connecting it here adds no cost.")],
    url: "https://supabase.com/pricing",
  }),
  S("csv", "CSV", {
    what: tk("A plain table file that Excel, Google Sheets and most services can save."),
    why: tk("The way to bring in numbers from any service that has no button here yet."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("Uploading files costs nothing.")],
    url: "/sample-marketing-data.csv",
  }),

  // --- Stores and marketplaces ---
  S("amazon_seller", "Amazon", {
    what: tk("The largest online marketplace in the US, where you sell under your own seller account."),
    why: tk("Shows Amazon orders and sales next to your other stores and lets you publish products there."),
    kind: "paid",
    price: tk("$39.99 a month + % of sales"),
    cost: [
      tk("Professional plan: $39.99 a month. Individual plan: no monthly fee, $0.99 per item sold."),
      tk("Plus a referral fee on each sale, from 3% to 45% by category."),
      tk("Amazon does not charge for the data connection."),
    ],
    url: "https://sell.amazon.com/pricing",
  }),
  S("shopify", "Shopify", {
    what: tk("A ready-made online store: website, cart, payments and orders in one place."),
    why: tk("Shows your store's orders, sales and refunds, so you see which ads bring buyers."),
    kind: "paid",
    price: tk("From $39 a month"),
    cost: [
      tk("Basic $39, Grow $105, Advanced $399 a month. Paid yearly: $29, $79 and $299 a month."),
      tk("Card payments on Basic: 2.9% + 30¢ each."),
      tk("Connecting it here adds no cost."),
    ],
    url: "https://www.shopify.com/pricing",
  }),
  S("walmart_seller", "Walmart", {
    what: tk("Walmart's marketplace: your products sold on Walmart.com."),
    why: tk("Shows Walmart orders and sales next to your other stores and lets you publish products there."),
    kind: "ads",
    price: tk("No monthly fee, 3–20% of sales"),
    cost: [tk("No setup or monthly fee."), tk("Walmart keeps from 3% to 20% of each sale, by category.")],
    url: "https://marketplace.walmart.com/pricing/",
  }),
  S("mirakl", "Home Depot, Lowe's, Best Buy, Macy's…", {
    what: tk("Marketplaces of large store chains. They all run on one system called Mirakl, so they connect the same way."),
    why: tk("Shows orders from each chain where you are approved as a seller."),
    kind: "ads",
    price: tk("Each chain sets its fee"),
    cost: [tk("The chains do not publish one common price: the commission and any monthly fee are in your seller agreement."), tk("Connecting it here adds no cost.")],
    url: "https://www.mirakl.com/",
  }),
  S("woocommerce", "WooCommerce", {
    what: tk("A free add-on that turns a WordPress website into a store."),
    why: tk("Shows your shop's paid orders and products. Connects with one button."),
    kind: "ads",
    price: tk("Free, hosting is extra"),
    cost: [tk("The add-on is free."), tk("WooCommerce estimates hosting at $25–350 a month for most stores; paid extensions cost $29–299 a year each.")],
    url: "https://woocommerce.com/pricing/",
  }),
  S("ebay", "eBay", {
    what: tk("A marketplace for new and used goods."),
    why: tk("Shows eBay orders and how often your listings are seen, and lets you publish products there."),
    kind: "ads",
    price: tk("13.6% + up to 40¢ per sale"),
    cost: [
      tk("The first 250 listings each month are free, then $0.35 each."),
      tk("In most categories eBay keeps 13.6% of the sale (up to $7,500) plus 30–40¢ per order."),
      tk("Connecting it here adds no cost."),
    ],
    url: "https://www.ebay.com/help/selling/fees-credits-invoices/selling-fees?id=4822",
  }),
  S("etsy", "Etsy", {
    what: tk("A marketplace for handmade, vintage and craft goods."),
    why: tk("Shows your Etsy shop's orders and lets you publish products there."),
    kind: "ads",
    price: tk("20¢ per listing + 9.5% of sales"),
    cost: [
      tk("$0.20 for each listing, sold or not."),
      tk("On a sale: 6.5% of the total plus 3% + 25¢ for the payment."),
      tk("Sales from Etsy's own outside ads: 12–15% more. A new shop may also pay a one-time setup fee."),
    ],
    url: "https://help.etsy.com/hc/en-us/articles/360035902374-Etsy-Fee-Basics",
  }),
  S("google_merchant_center", "Google Merchant Center", {
    what: tk("Google's list of your products: from it they appear in Google search and on the Shopping tab."),
    why: tk("Shows how often each product was seen and clicked on Google. For online stores only."),
    kind: "free",
    price: tk("Free"),
    cost: [tk("Showing products in free listings costs nothing."), tk("Shopping ads are paid separately in Google Ads.")],
    url: "https://support.google.com/merchants/answer/9199328?hl=en",
  }),

  // --- Position data ---
  S("dataforseo", "DataForSEO", {
    what: tk("A service that asks Google for a search as if from a chosen city or ZIP code and returns the results."),
    why: tk("Fills the reach map: where you are at the top of Google and where customers cannot see you."),
    kind: "paid",
    price: tk("From $50 on your balance"),
    cost: [
      tk("The smallest payment is $50. It stays on your balance until it is used up."),
      tk("One check of one search in one place: about $0.0012 for the first 10 results and $0.0006 for each next 10."),
      tk("The Google positions page counts your monthly cost before you save."),
    ],
    url: "https://dataforseo.com/pricing/google-serp/google-organic-serp-api",
  }),

  // --- Not built yet, but offered in the sets ---
  S("field_service_crm", "Housecall Pro, Jobber, ServiceTitan", {
    what: tk("Programs for service companies: calendar of jobs, estimates, invoices and payments."),
    why: tk("Will show which ads turned into paid jobs. The connection is not ready yet; until then enter jobs and money by hand."),
    kind: "paid",
    price: tk("Jobber: from $29 a month"),
    cost: [tk("Jobber: from $29 a month when paid for a year; larger plans $99–399 a month."), tk("Housecall Pro and ServiceTitan: see the prices on their sites.")],
    url: "https://www.getjobber.com/comparison/jobber-vs-housecall-pro/",
  }),
]);

/** Order and headings of the "Guide and prices" page. */
export const SERVICE_GROUPS: { title: string; ids: string[] }[] = [
  { title: tk("Website and search"), ids: ["ga4", "google_search_console", "bing_webmaster", "microsoft_clarity"] },
  { title: tk("Local business: map, calls, reviews"), ids: ["google_business_profile", "yelp_ads", "callrail", "dataforseo", "field_service_crm"] },
  { title: tk("Advertising and social networks"), ids: ["google_ads", "microsoft_ads", "meta_ads", "facebook_page", "instagram", "tiktok_ads"] },
  { title: tk("Posting photos and videos"), ids: ["facebook_instagram", "youtube", "tiktok", "x_twitter"] },
  { title: tk("Payments and your own data"), ids: ["stripe", "app_database", "csv"] },
  { title: tk("Online stores and marketplaces"), ids: ["amazon_seller", "shopify", "walmart_seller", "ebay", "etsy", "woocommerce", "mirakl", "google_merchant_center"] },
];
