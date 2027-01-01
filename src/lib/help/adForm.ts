import { tk } from "../i18n";
import type { PackId } from "../packs/types";
import type { CampaignGoal } from "../studio/platforms";

// The ad form of the Media library in plain words: for every setting why it is there, what it
// raises, what it lowers and what to choose when unsure. Shown behind the "?" next to the setting.
// Sources for the Meta facts (checked 2026-12-27): 50 results a week, up to 75% over the daily
// budget and 7 daily budgets a week, no personal attributes in ad texts.

export interface SettingHelp {
  what: string;
  /** What goes up, and when. */
  up?: string;
  /** What goes down, and when. */
  down?: string;
  tip?: string;
  /** Only true for Facebook and Instagram ads. */
  meta?: string;
  /** Google Ads: replaces the lines that are different there. */
  google?: { what?: string; up?: string; down?: string; tip?: string };
  /** Where the same search ad works differently on Bing. */
  bing?: Partial<Pick<SettingHelp, "what" | "up" | "down" | "tip">>;
}

export const AD_HELP = {
  budget: {
    what: tk("How much money the platform may spend on this ad."),
    up: tk("A bigger budget: more people see the ad, more results, and the platform learns faster who responds."),
    down: tk("A smaller budget: less risk, but fewer results, and it takes longer to see whether the ad works."),
    tip: tk("Start with an amount you are ready to lose on a test, and let it run 7 days without changes: every big change makes the platform learn again."),
    meta: tk("Meta learns best with about 50 results a week. A good daily budget: the price you accept for one result × 50 ÷ 7. On some days Meta may spend up to 75% more than the daily budget, but never more than 7 daily budgets in a week."),
    google: { tip: tk("Google takes at least $5 a day. On a good day it may spend up to twice the daily budget, but never more than 30.4 daily budgets in a month. Let the ad run 2 weeks without changes: every big change makes Google learn again.") },
  },
  dates: {
    what: tk("When the ad starts and when it stops by itself."),
    up: tk("A longer run: more time to learn and to find cheaper results."),
    down: tk("A short run of 1–3 days: the ad often ends before it has learned, so a result costs more."),
    tip: tk("Give it at least 7 days. Without an end date it runs until you switch it off."),
  },
  where: {
    what: tk("Only people in this place see the ad."),
    up: tk("A bigger place: more people to choose from, usually cheaper views and clicks."),
    down: tk("A smaller place: fewer wasted views on people you cannot serve, but one view usually costs more."),
    tip: tk("If you travel to customers or they come to you, choose only where you really work. If you sell online, choose the whole state or country where your customers live."),
  },
  radius: {
    what: tk("How far from the city centre the ad is shown."),
    up: tk("A bigger radius: more people, cheaper views, but longer trips to the customer."),
    down: tk("A smaller radius: customers are closer, but there are fewer of them and the ad may get expensive."),
    tip: tk("It only matters for a city or \"Around Los Angeles\". For a state or the whole country leave it as it is."),
    google: { tip: tk("It works for \"Around Los Angeles\" and for a city typed with its state, like \"Glendale, CA\". For home visits choose how far you are ready to drive.") },
  },
  goal: {
    what: tk("The most important choice. The platform shows the ad to the people who are most likely to do exactly this."),
    tip: tk("Choose what brings you money, not what is cheaper. Likes are cheap, but people who like a post rarely buy."),
  },
  placements: {
    what: tk("On which screens the ad appears: the feed, stories, short videos and so on."),
    up: tk("Automatic: more places to choose from, so the platform can take the cheapest ones."),
    down: tk("Only one place: you know exactly where the ad is, but a result usually costs more."),
    tip: tk("Leave Automatic. Choose yourself only when the picture or video was made for one place, for example a vertical video for stories."),
  },
  age: {
    what: tk("Who sees the ad by age."),
    up: tk("A wider range: more people, cheaper views."),
    down: tk("A narrower range: less money goes to those who never buy, but one view costs more."),
    tip: tk("Cut off only the ages that surely do not buy. For repair at home, for example, start from 25–30: they own or rent a home."),
    google: { down: tk("Google knows age only in groups: 18–24, 25–34, 35–44, 45–54, 55–64, 65+. Your range is widened to the nearest groups. People whose age Google does not know will not see the ad.") },
  },
  gender: {
    what: tk("Show the ad to everyone, or only to women or only to men."),
    down: tk("One gender only: about half as many people, so one view usually costs more."),
    tip: tk("Leave All, unless the product is made only for women or only for men."),
  },
  devices: {
    what: tk("Show the ad on phones, on computers or everywhere."),
    up: tk("Phones only: more calls and messages, because one tap is enough."),
    down: tk("Computers only: far fewer people, because most scroll the feed on a phone."),
    tip: tk("For most ads leave All devices. Choose computers only when your site works badly on a phone."),
  },
  languages: {
    what: tk("Show the ad only to people who use the app in this language."),
    up: tk("The ad and the language match: more people understand it and respond."),
    down: tk("Many people keep their phone in English although they speak another language at home. They will not see the ad."),
    tip: tk("An ad in English: tick nothing. An ad in Spanish, Russian or Armenian: tick that language and make a separate variant for it."),
  },
  schedule: {
    what: tk("Show the ad around the clock, or only on some days and hours."),
    up: tk("Only working hours: more calls get answered, fewer lost customers."),
    down: tk("Fewer hours: fewer views, and the platform has less room to find cheap ones."),
    tip: tk("Limit the hours for calls, when nobody answers at night. For visits to a website leave All the time."),
  },
  button: {
    what: tk("The words on the button under the ad. They tell people what happens after the tap."),
    up: tk("A soft button like \"Learn more\": more taps, but many people are just curious."),
    down: tk("A direct button like \"Sign up\" or \"Shop now\": fewer taps, but those people are closer to buying."),
    tip: tk("The button must match the page it opens. \"Sign up\" that opens an ordinary page loses people."),
  },
  price: {
    what: tk("The average price you want to pay for one result: a click, a sign-up, a call. Meta tries to stay near it, but does not promise it."),
    up: tk("A higher limit: more views and results, each may cost more."),
    down: tk("A lower limit: cheaper results, but fewer of them. Too low, and the ad is not shown at all."),
    tip: tk("Leave it empty for the first 1–2 weeks. When you know your real price, put a limit a little above it."),
    google: { what: tk("The average price you want to pay for one click, or for one sign-up or purchase if that is the goal. Google tries to stay near it, but does not promise it.") },
  },
  pixel: {
    what: tk("A small code on your website that tells Meta who signed up or paid after the ad."),
    up: tk("With a working pixel: Meta looks for people similar to your buyers, and you see how many sales the ad brought."),
    down: tk("Without it: Meta does not know who bought, and this goal does not work."),
  },
  event: {
    what: tk("Which action on the site Meta should bring you."),
    up: tk("An early step like \"Sign-up\": more results, Meta learns faster, but not everyone pays."),
    down: tk("\"Purchase\": fewer results and each costs more, but these people pay."),
    tip: tk("Fewer than about 50 purchases a week? Start with the sign-up, switch to purchases later."),
  },
  chat: {
    what: tk("Where the chat with you opens after a tap."),
    tip: tk("Choose the app where you answer faster. A quick answer turns more chats into orders; after an hour many have already written to someone else."),
  },
  lead_question: {
    what: tk("One question in the form besides the name and phone, for example \"What needs repair?\"."),
    up: tk("With a question: you know the task before you call, and fewer people send the form by accident."),
    down: tk("Every extra question means fewer requests, and each costs more."),
    tip: tk("Ask only what you need for the first call. Empty field = the most requests."),
  },
  lead_email: {
    what: tk("Ask for the e-mail as well as the phone."),
    up: tk("You can write to those who do not answer the phone."),
    down: tk("Some people do not want to give it and do not finish the form."),
    tip: tk("For repair and urgent services the phone is enough. Turn it on if you send quotes by e-mail."),
  },
  lead_lang: {
    what: tk("The language of the form itself: its buttons, hints and the thank-you screen."),
    tip: tk("Choose the language your ad text is written in."),
  },
  interests: {
    what: tk("Show the ad to people who are interested in a topic, for example construction."),
    up: tk("With fitting interests: more of the viewers are the right people."),
    down: tk("Fewer people see the ad, and one view usually costs more. The narrower the topic, the stronger this is."),
    tip: tk("Add 2–5 close topics, not one. If you only work in a small area, leave this empty: there are few people as it is."),
    google: { what: tk("Show the ad to people from Google's own lists: \"looking to buy now\" (they compare and search for it these days) or \"keen on the topic\" (a lasting interest).") , tip: tk("For services choose \"looking to buy now\": these people need it soon. The lists are in English: type a word like \"heating\" or \"home\".") },
  },
  include: {
    what: tk("Show the ad only to people from a list: visitors of your site, past customers, or people similar to them."),
    up: tk("More sales from the same money: these people already know you."),
    down: tk("Far fewer people. A small list gets tired of the ad quickly."),
    tip: tk("To find new customers leave this empty or choose a similar (lookalike) audience."),
  },
  exclude: {
    what: tk("These people will not see the ad."),
    up: tk("More money goes to new people."),
    down: tk("Fewer views wasted on those who already bought."),
    tip: tk("Exclude customers when you look for new ones. Do not exclude them when you sell something they buy again."),
  },
  places_out: {
    what: tk("Places inside your area where the ad must not appear."),
    down: tk("Fewer clicks and calls from places you do not go to."),
    tip: tk("Useful for services with travel. If you sell online, leave it empty."),
  },
  widen: {
    what: tk("May Meta go beyond the age, interests and audiences you chose."),
    up: tk("\"As a hint\": more people, and often a cheaper result, because Meta looks for buyers itself."),
    down: tk("\"Exactly\": nobody outside your description sees the ad, but there are fewer people and the price is usually higher."),
    tip: tk("Not sure who your customer is? Choose \"As a hint\". The ad is only for certain people? Choose \"Exactly\"."),
    google: {
      what: tk("May Google go beyond the age, gender and interests you chose."),
      up: tk("\"As a hint\": more people, and often a cheaper result, because Google looks for buyers itself."),
    },
  },
  category: {
    what: tk("In the US, ads about loans, insurance, jobs and housing have special rules against discrimination."),
    down: tk("If you choose one of them, you cannot narrow by age, gender or ZIP code."),
    tip: tk("Say it honestly: an undeclared ad gets rejected, and the ad account may be blocked. Offering payment in installments counts as a loan."),
  },
  link: {
    what: tk("The page people see after they tap the ad."),
    up: tk("A page about exactly what the ad promises: more people stay, sign up and buy."),
    down: tk("The home page where people have to search: you pay for the click, and the person leaves."),
    tip: tk("Open the page on your phone first. It should load quickly and show the main thing without scrolling."),
  },
  headline: {
    what: tk("The bold line under the picture. Together with the picture it decides whether people stop."),
    up: tk("A clear benefit with a number or a date: more taps. An ad people respond to also gets cheaper views."),
    down: tk("General words like \"Best quality\": people scroll past, and each click costs more."),
    tip: tk("Up to 40 characters, the most important words first: phones cut off long headlines."),
  },
  text: {
    what: tk("What people read above the picture. It explains why they need this and what to do next."),
    up: tk("A clear offer: more taps, and from people who really need it."),
    down: tk("Name the price or the conditions: fewer empty clicks from people who would not buy anyway."),
    tip: tk("Put the main thing into the first 125 characters: the rest often hides behind \"See more\". Google keeps only the first 90 characters, TikTok 100."),
  },
  phone: {
    what: tk("The number the ad calls when the goal is Phone calls. For other goals it is not used."),
    up: tk("A number that is always answered: more calls turn into orders."),
    down: tk("A missed call is money already spent on the ad."),
  },
  name: {
    what: tk("Only you see it. It helps you tell ads apart in the reports."),
    tip: tk("Write what, where and when, for example \"Exam · California · January\"."),
  },
  variant: {
    what: tk("A second ad with the same picture but another place, audience or budget. Each has its own budget."),
    up: tk("You see which one brings cheaper results and leave only that one."),
    down: tk("The money is split: with a small budget each variant learns more slowly."),
    tip: tk("Change one thing at a time, otherwise you will not know what helped."),
  },
} satisfies Record<string, SettingHelp>;
export type AdHelpId = keyof typeof AD_HELP;

export interface GoalHelp {
  what: string;
  up: string;
  down: string;
  /** Whom this goal suits. */
  fit: string;
  /** What has to be ready, or the money is wasted. */
  need: string;
}

/** What each goal leads to; shown next to every goal, chosen or not. */
export const GOAL_HELP: Record<CampaignGoal, GoalHelp> = {
  traffic: {
    what: tk("The platform shows the ad to people who often open links. They tap and land on your page."),
    up: tk("Visits to the site."),
    down: tk("The price of one click. But many only look: a visit is not a sale yet."),
    fit: tk("For a start, for a new site, and when there is no Meta pixel."),
    need: tk("A page that says at once what you offer and what to press."),
  },
  conversions: {
    what: tk("Meta looks for people who are likely to sign up or pay, not just to look. It learns from those who already did it on your site."),
    up: tk("Sign-ups and sales."),
    down: tk("Empty visits. There are fewer clicks and each costs more, but one sale usually costs less."),
    fit: tk("For selling online: courses, subscriptions, a store."),
    need: tk("A working Meta pixel on the site. Without it this goal does not work."),
  },
  calls: {
    what: tk("The button on the ad opens the phone with your number. The person calls at once, without the site."),
    up: tk("Calls from people who need it now."),
    down: tk("Visits to the site: people call and do not open it."),
    fit: tk("For urgent work and services at home: repair, plumbing, towing."),
    need: tk("Someone who answers the phone. A missed call is wasted money."),
  },
  messages: {
    what: tk("A tap opens a chat with you in Messenger or Instagram. The person asks, you answer and agree on the order."),
    up: tk("Questions and requests, also from those who do not like to call."),
    down: tk("Visits to the site. And your free time: every chat has to be answered."),
    fit: tk("When the price depends on details or a photo is needed: body repair, renovation, custom orders."),
    need: tk("Quick answers, best within minutes. Otherwise people write to someone else."),
  },
  leads: {
    what: tk("A tap opens a short form right in Facebook or Instagram. The name and phone are already filled in, the person only presses Send. The request comes to your list \"Requests and calls\"."),
    up: tk("Requests with a phone number, also from people who would not open a website."),
    down: tk("Visits to the site. Some requests are casual: it is easy to press Send. Your own question in the form leaves out the random ones."),
    fit: tk("For services and repair: air conditioning, body shop, renovation. Also when you have no website."),
    need: tk("A call back within minutes: later the person has already found someone else. And a permission on Facebook, one button below."),
  },
  awareness: {
    what: tk("The ad is shown to as many different people in the area as possible. The platform does not check whether they tap."),
    up: tk("How many people have seen and remember your name."),
    down: tk("The price of one view. Clicks, calls and sales will be few."),
    fit: tk("For an opening, a sale or a new name in the area."),
    need: tk("A picture where the name and the offer are clear in a second. Do not expect quick orders."),
  },
  video_views: {
    what: tk("The platform finds people who watch videos and shows them yours."),
    up: tk("Views of the video."),
    down: tk("The price of one view. Few people will go to the site."),
    fit: tk("To get people acquainted with you: show your work, explain a service, answer a common question."),
    need: tk("A video file, not a picture. The main thing must be in the first 3 seconds."),
  },
  engagement: {
    what: tk("The ad goes to people who often like, comment and share."),
    up: tk("Likes, comments and shares: the page looks alive."),
    down: tk("The price of one reaction. It hardly affects sales: those who like rarely buy."),
    fit: tk("For a new page that still looks empty."),
    need: tk("A post people want to react to: before and after, a question, a funny case."),
  },
};

/** The same goals on Google Ads, where they work differently. */
export const GOOGLE_GOAL_HELP: Partial<Record<CampaignGoal, GoalHelp>> = {
  traffic: {
    what: tk("Google shows the ad on YouTube, in Gmail and in the Google app to people who are likely to tap and open your page."),
    up: tk("Visits to the site."),
    down: tk("The price of one click. But many only look: a visit is not a sale yet."),
    fit: tk("For a start and for a new site: nothing has to be set up in advance."),
    need: tk("A page that says at once what you offer, with a phone number or a form in sight."),
  },
  conversions: {
    what: tk("Google looks for people who are likely to sign up, send a request or pay. It learns from those who already did it on your site."),
    up: tk("Sign-ups, requests and sales."),
    down: tk("Empty visits. There are fewer clicks and each costs more, but one customer usually costs less."),
    fit: tk("When the site already brings requests or sales every week."),
    need: tk("Conversions set up in Google Ads (Goals → Conversions), so Google knows who became a customer. Without them the ad is not created."),
  },
};

/** Example texts that fit the company's kind of business. */
export const AD_EXAMPLES: Record<PackId, { headline: string; weak: string; better: string; name: string }> = {
  saas: {
    headline: tk("Free trial lesson today"),
    weak: tk("The best online service. High quality!"),
    better: tk("Preparing for the exam? Practice with 500 real-style questions on your phone. The first lesson is free. Sign up in 1 minute."),
    name: tk("Trial · California · January"),
  },
  local: {
    headline: tk("Same-day AC repair in LA"),
    weak: tk("Quality repair, low prices!"),
    better: tk("AC stopped cooling? We come the same day, anywhere in Los Angeles. You hear the price before work starts. Call now."),
    name: tk("AC repair · December"),
  },
  products: {
    headline: tk("Free shipping on orders over $50"),
    weak: tk("Great goods at the best prices!"),
    better: tk("A steel bottle that keeps water cold for 24 hours. $29, free returns within 30 days. Order today."),
    name: tk("Bottles · US · January"),
  },
  other: {
    headline: tk("Free consultation this week"),
    weak: tk("We are the best in our field!"),
    better: tk("Not sure where to start? A free 20-minute consultation this week, by phone or in person. Book a time."),
    name: tk("Consultation · January"),
  },
};
