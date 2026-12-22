import type { LandingCopy } from "./types";

export const en: LandingCopy = {
  title: "Marketing Analytics for Small Business | Marketing Intelligence",
  description:
    "See which ads bring paying customers. Marketing Intelligence puts ad spend, calls, leads and sales from Google, Yelp, Stripe and your store on one simple dashboard.",
  nav: { why: "Why it exists", who: "Who it is for", how: "How it works", faq: "Questions", login: "Log in", signup: "Create account", menu: "Page sections" },
  hero: {
    title: "See which ads bring you paying customers",
    text: "Marketing Intelligence is marketing analytics for small businesses. It collects your ad spend, calls, leads and sales in one place and shows what every dollar brought back.",
    cta: "Create an account",
    secondary: "See how it works",
    note: "Early access. The platform itself costs nothing right now.",
  },
  flow: {
    label: "Example of one month",
    spent: "Spent",
    received: "Received",
    caption: "Example of a home service company. The wider the band, the more money. Yelp took $900 and brought back $540, and here you see it at once.",
    free: "free",
    returned: "{x} per $1",
    channels: { google: "Google Ads", meta: "Facebook and Instagram", search: "Google search", yelp: "Yelp" },
  },
  what: {
    title: "What it does",
    text: "Your numbers live in ten different accounts. The platform signs in to each one with your permission, loads new data every night and puts it on one screen.",
    points: [
      { title: "Shows money in and money out", text: "How much went to ads, how much customers paid, and what each dollar returned, by channel." },
      { title: "Shows where customers come from", text: "Which site, ad or search led to a call, a request or a purchase, and in which city." },
      { title: "Shows where you lose them", text: "The path from the first visit to payment, step by step, with the weak step marked." },
      { title: "Answers in plain words", text: "Ask the AI assistant “why did calls drop last week?” and it answers from your own data." },
    ],
    shotAlt: "Dashboard of the platform: money spent on ads, money received, leads and a table of channels",
    shotCaption: "The platform's dashboard with sample data.",
  },
  why: {
    title: "Why we make it",
    text: [
      "A business owner pays Google, Yelp and Facebook every month, and each of them reports that its ads work well. Whether the phone rang because of them, no one says.",
      "We want the owner to open one page and know where to put the next dollar, without a marketing degree and without waiting for a report from an agency.",
    ],
  },
  who: {
    title: "Who it is for",
    text: "Choose your kind of business when you add a company, and the platform suggests what to connect and which numbers to watch.",
    groups: [
      { title: "Local services", examples: "Heating and air conditioning, auto body shops, plumbing, cleaning, clinics", text: "Find out which ads make the phone ring and in which neighborhoods you are on top in Google.", numbers: ["Calls and requests", "Cost per lead", "Map of your service area"] },
      { title: "Online stores", examples: "Shopify, WooCommerce, Amazon, Walmart", text: "Sales from every store and marketplace added up, with profit for each product.", numbers: ["Orders and net sales", "Profit per product", "Competitor prices"] },
      { title: "Online services", examples: "Apps, courses, subscriptions", text: "Follow people from the first visit to sign-up and payment, and see which step stops them.", numbers: ["Sign-ups and trials", "Paying customers", "Conversion of each step"] },
    ],
    agency: "Run marketing for clients? Keep every client in a separate company and let each one see only their own dashboard.",
  },
  how: {
    title: "How it works",
    steps: [
      { title: "Add your company", text: "Its name and kind of business. It takes about a minute." },
      { title: "Connect your accounts", text: "Mostly by signing in, sometimes with a key; each has step-by-step help. Or upload a spreadsheet." },
      { title: "Open the dashboard", text: "New numbers load by themselves every night. Nothing to export or add up." },
    ],
  },
  sources: {
    title: "What you can connect",
    text: "Start with one free source and add the rest when you need them.",
    now: "Available now",
    soon: "Being switched on",
    soonList: ["Google Ads", "Facebook and Instagram ads", "Google Business Profile", "eBay", "Etsy", "Google Merchant Center"],
    soonNote: "Until then, upload their reports as a spreadsheet and the numbers join the same dashboard.",
    own: "Any spreadsheet (CSV)",
  },
  about: {
    title: "Who we are",
    text: [
      "We run businesses ourselves: a heating and air conditioning company in Los Angeles and an online exam prep service. We pay for ads with our own money.",
      "We needed one honest answer to “which ads pay off?”, so we built the platform for our own companies first. Now we are opening it to other owners.",
    ],
  },
  safe: {
    title: "Your data stays yours",
    points: [
      { title: "Analytics connectors only read", text: "They load reports and change nothing in your accounts." },
      { title: "Every company is kept apart", text: "Each one has its own data space, and people you invite see only the companies you choose." },
      { title: "Keys are stored encrypted", text: "We never ask for your passwords. Disconnect a source at any time." },
      { title: "We do not sell data", text: "We do not use it for advertising or share it with other customers." },
    ],
  },
  faq: {
    title: "Common questions",
    items: [
      { q: "What is marketing analytics, in simple words?", a: "It is matching what you spent on marketing with what came of it: visits, calls, requests and paid orders. Then you know what to continue and what to stop." },
      { q: "How much does it cost?", a: "During early access the platform is free. You pay the services you connect directly, at their own prices, and we add nothing on top. Google Analytics, Search Console and Microsoft Clarity are free, so you can start at $0." },
      { q: "Do I need to understand marketing or code?", a: "No. Every screen, number and connector has a short explanation of what it is and why you need it. If you can read a bank statement, you can read the dashboard." },
      { q: "How is it different from Google Analytics?", a: "Google Analytics shows what happens on your site. Marketing Intelligence adds ad spend, phone calls, payments and store orders from other services, so you see the money next to the visits. Google Analytics is one of the sources you connect." },
      { q: "What if a service I use is not on the list?", a: "Export its report as a spreadsheet and upload it. The numbers appear next to the others, marked with their source." },
      { q: "Can I manage several businesses?", a: "Yes. Add each one as a separate company. Their data never mixes, and you choose who sees which one." },
    ],
  },
  final: { title: "Find out where your next dollar should go", text: "Add your company and connect the first source today.", cta: "Create an account" },
  footer: { privacy: "Privacy policy", terms: "Terms of service", tagline: "Marketing analytics for small business" },
};
