import { type TFunction, tk, type Vars } from "./i18n";
import { showPhone } from "./leads";
import type { StartStep } from "./start/facts";
import { PAYMENT_TEXT, PAYMENT_WHO, type PaymentInfo, type PaymentPlatform, paymentUrl } from "./studio/payment";
import type { WeekAction } from "./weekly";

// The screen "Today": one main thing with a big button, then the rest (no server code here).

export type TodayIcon = "leads" | "ads" | "connections" | "results";

/** Texts are English keys with values, so each person reads them in their language. */
export interface TodayTask {
  key: string;
  icon: TodayIcon;
  title: string;
  why: string;
  vars: Vars;
  /** Values of `vars` that are texts to translate themselves. */
  translate?: string[];
  button: string;
  /** /app/…, tel:, mailto: or a page of another service. */
  href: string;
  /** Since when a person waits (ISO). */
  since?: string;
  /** The request it is about: gets a second button, "Already answered". */
  lead?: string;
  /** A tip for a quiet day: shown only when nothing else waits. */
  calm?: true;
}

interface WaitingLead {
  id: string;
  name: string | null;
  phone: string | null;
  phoneKey: string | null;
  email: string | null;
  message: string | null;
  missed: boolean;
  receivedAt: string;
}

/** After two weeks a request is no longer the most important thing of the day. */
const FRESH_DAYS = 14;

/** Newest first in, so the person who wrote last (and still remembers it) is called first. */
export function leadTasks(leads: WaitingLead[], now: Date): TodayTask[] {
  const fresh = leads.find((l) => now.getTime() - new Date(l.receivedAt).getTime() < FRESH_DAYS * 86_400_000 && (l.phoneKey || l.email));
  const rest = leads.length - (fresh ? 1 : 0);
  const out: TodayTask[] = [];
  if (fresh) {
    const who = (fresh.name || showPhone(fresh.phoneKey, fresh.phone).replace(/ /g, "\u00a0").replace(/-/g, "\u2011") || fresh.email || "").slice(0, 80);
    const text = (fresh.message ?? "").replace(/\s+/g, " ").trim();
    out.push({
      key: `lead-${fresh.id}`, icon: "leads", lead: fresh.id, since: fresh.receivedAt,
      title: fresh.phoneKey ? tk("Call back: {who}") : tk("Answer: {who}"),
      why: text ? "{text}" : fresh.missed ? tk("You missed this person's call.") : tk("This person left a request."),
      vars: { who, text: text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text },
      button: fresh.phoneKey ? tk("Call") : tk("Write an e-mail"),
      href: fresh.phoneKey ? `tel:${fresh.phoneKey}` : `mailto:${encodeURIComponent(fresh.email!)}`,
    });
  }
  if (rest > 0) {
    out.push({
      key: "leads-rest", icon: "leads", title: fresh ? tk("Others waiting for an answer: {n}") : tk("Waiting for an answer: {n}"), why: tk("People usually choose whoever answers first."),
      vars: { n: rest }, button: tk("Open the list"), href: "/app/leads",
    });
  }
  return out;
}

export const sourceTask = (c: { id: string; name: string }): TodayTask => ({
  key: `source-${c.id}`, icon: "connections", title: tk("Check the connection with {source}"), why: tk("New numbers from it do not come. Usually it is enough to sign in again."),
  vars: { source: c.name }, button: tk("Fix"), href: `/app/connections/${c.id}`,
});

export const setupTask = (c: { id: string; name: string }): TodayTask => ({
  key: `setup-${c.id}`, icon: "connections", title: tk("Finish connecting {source}"), why: tk("Choose what to load, and the numbers will come by themselves."),
  vars: { source: c.name }, button: tk("Finish"), href: `/app/connections/${c.id}#setup`,
});

export const connectTask = (): TodayTask => ({
  key: "connect", icon: "connections", title: tk("Connect your ads and your website"), why: tk("There is nothing to count yet. Once they are connected, the results come by themselves."),
  vars: {}, button: tk("Connect"), href: "/app/connections",
});

/** The launch of the first ad was left half way (/app/start). */
export const startTask = (step: StartStep): TodayTask => ({
  key: "start", icon: "ads", title: tk("Finish launching your first ad"),
  why: step === "connect" ? tk("The ad is ready. What is left is to sign in to Google Ads and switch it on.") : step === "check" ? tk("The ad is created and switched off. Check it and switch it on.") : tk("Everything you entered is saved. A few steps are left."),
  vars: {}, button: tk("Continue"), href: "/app/start",
});

export const failedAdTask = (c: { name: string; platform: string; search: boolean; media_ids: string[] }): TodayTask => ({
  key: `ad-${c.platform}-${c.name}`, icon: "ads", title: tk("The ad “{name}” was not created"), why: tk("Open it to see the reason and try again."),
  vars: { name: c.name }, button: tk("Open"), href: adHref(c),
});

/** Where an ad is managed: search ads on their own page, the others next to their photo or video. */
export const adHref = (c: { platform: string; search: unknown; media_ids: string[] }): string =>
  c.search ? (c.platform === "microsoft_ads" ? "/app/search-ads?on=bing" : "/app/search-ads") : c.media_ids[0] ? `/app/studio/place?media=${c.media_ids[0]}` : "/app/studio";

export function paymentTask(platform: PaymentPlatform, externalId: string, info: PaymentInfo): TodayTask | null {
  const x = PAYMENT_TEXT[info.state];
  return x.bad ? { key: `pay-${platform}-${externalId}`, icon: "ads", title: x.title, why: x.text, vars: { who: PAYMENT_WHO[platform] }, button: x.button, href: paymentUrl(platform, externalId) } : null;
}

export const weekTask = (a: WeekAction): TodayTask => ({
  key: "week", icon: a.tab === "connections" ? "connections" : a.tab === "studio" ? "ads" : a.tab === "leads" ? "leads" : "results",
  title: a.title, why: a.why, vars: a.vars, translate: a.translate, button: a.button, href: a.href, ...(a.calm ? { calm: true as const } : {}),
});

/**
 * One main thing and the rest. Tips for a quiet day appear only alone, and "call everyone back" from
 * the weekly rules is dropped when the list of requests already answers that question.
 */
export function arrange(quick: TodayTask[], slow: TodayTask[]): { main: TodayTask | null; rest: TodayTask[] } {
  const knowsLeads = quick.some((x) => x.icon === "leads");
  const noSources = quick.some((x) => x.key === "connect");
  const extra = slow.filter((x) => !(knowsLeads && x.key === "week" && x.icon === "leads") && !(noSources && x.key === "week"));
  const urgent = [...quick, ...extra.filter((x) => !x.calm)];
  if (urgent.length === 0) return { main: extra[0] ?? null, rest: [] };
  return { main: urgent[0]!, rest: urgent.slice(1) };
}

export function taskText(x: TodayTask, t: TFunction): { title: string; why: string; button: string } {
  const vars = { ...x.vars };
  for (const k of x.translate ?? []) vars[k] = t(String(vars[k]));
  return { title: t(x.title, vars), why: t(x.why, vars), button: t(x.button) };
}
