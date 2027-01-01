import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { listInbox } from "@/server/inbox";
import { listingAiProviders } from "@/server/listingAi";
import { INBOX_SOURCES, replyLimit } from "@/lib/inbox";
import { LISTING_LANGUAGES } from "@/lib/listingAi";
import { getLocale, getT } from "@/server/i18n";
import { Badge, Card, EmptyState, Notice } from "@/components/ui";
import { ProductsTabs } from "@/components/ProductsTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { draftReplyAction, markDoneAction, refreshInboxAction, replyAction } from "./actions";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Reviews and questions: buyer messages, feedback and reviews from every connected store in one list,
// the ones waiting for an answer first. Loaded by itself every 3 hours.

const input = "rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";
const KIND = { review: "Review", feedback: "Feedback", message: "Message" } as const;
const CHANNEL: Record<string, string> = { ebay: "eBay", etsy: "Etsy", woocommerce: "WooCommerce" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; kind?: string; store?: string; open?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const locale = await getLocale();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const open = sp.open !== "0";
  const [{ rows, stores, open: openCount }, ai] = await Promise.all([
    listInbox(db, ctx.company.id, { kind: sp.kind, store: sp.store, open }),
    listingAiProviders(db, ctx.userId),
  ]);
  const manage = ctx.access === "manage";
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: ctx.company.timezone });
  const keep = `?${new URLSearchParams(Object.entries({ kind: sp.kind ?? "", store: sp.store ?? "", open: open ? "" : "0" }).filter(([, v]) => v))}`;
  const stars = (r: number) => "★".repeat(Math.round(r)) + "☆".repeat(Math.max(0, 5 - Math.round(r)));
  const connected = new Set(stores.map((s) => s.channel));
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Products")}</h1>
        <p className="text-sm text-gray-600">{t("Buyer messages, feedback and reviews from all your stores in one list. The ones waiting for your answer come first. Checked every 3 hours by itself.")}</p>
      </div>
      <ProductsTabs active="inbox" />
      <PageHelp id="products_inbox" t={t} />
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}

      <Card title={t("Where it comes from")}>
        {stores.length === 0 ? (
          <p className="text-sm text-gray-600">{t("No store that gives reviews or messages is connected yet. Connect eBay, Etsy or WooCommerce in Connectors.")}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {stores.map((s) => (
              <li key={s.connectionId} className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-gray-900">{s.name}</span>
                <span className="text-gray-500">{s.lastAt ? t("Checked {when}", { when: when(s.lastAt) }) : t("Not checked yet")}</span>
                {s.needsReconnect && <Badge tone="amber">{t("Reconnect eBay once to get messages and feedback")}</Badge>}
                {s.error && !s.needsReconnect && <span className="text-red-700">{t(s.error)}</span>}
              </li>
            ))}
          </ul>
        )}
        {stores.some((s) => s.needsReconnect) && (
          <p className="mt-2 text-sm"><a href="/app/connections" className="font-medium text-brand-700 hover:underline">{t("Connectors → eBay → Reconnect")}</a></p>
        )}
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium text-brand-700">{t("What each marketplace gives")}</summary>
          <ul className="mt-2 space-y-1 text-sm text-gray-700">
            {INBOX_SOURCES.map((s) => (
              <li key={s.channel}><span className="font-medium">{s.label}</span>{connected.has(s.channel) ? " ✓" : ""}: {t(s.gives)}</li>
            ))}
          </ul>
        </details>
        {manage && stores.length > 0 && (
          <form action={refreshInboxAction} className="mt-3">
            <input type="hidden" name="return" value={keep} />
            <SubmitButton pendingText={t("Checking…")}>{t("Check now")}</SubmitButton>
          </form>
        )}
      </Card>

      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="block text-sm"><span className="font-medium text-gray-800">{t("Show")}</span>
          <select name="open" defaultValue={open ? "1" : "0"} className={`mt-1 block ${input}`}>
            <option value="1">{t("Waiting for an answer ({n})", { n: openCount })}</option>
            <option value="0">{t("All")}</option>
          </select>
        </label>
        <label className="block text-sm"><span className="font-medium text-gray-800">{t("Type")}</span>
          <select name="kind" defaultValue={sp.kind ?? ""} className={`mt-1 block ${input}`}>
            <option value="">{t("All")}</option>
            <option value="message">{t("Messages")}</option>
            <option value="feedback">{t("Feedback")}</option>
            <option value="review">{t("Reviews")}</option>
          </select>
        </label>
        {stores.length > 1 && (
          <label className="block text-sm"><span className="font-medium text-gray-800">{t("Store")}</span>
            <select name="store" defaultValue={sp.store ?? ""} className={`mt-1 block ${input}`}>
              <option value="">{t("All")}</option>
              {stores.map((s) => <option key={s.connectionId} value={s.connectionId}>{s.name}</option>)}
            </select>
          </label>
        )}
        <button className="inline-flex items-center justify-center min-h-11 rounded-xl bg-gray-900 px-4 text-[15px] font-semibold text-white">{t("Show")}</button>
      </form>

      {rows.length === 0 ? (
        <EmptyState title={open ? t("Nothing waiting for an answer") : t("Nothing here yet")}>
          <p>{t("New buyer messages and reviews appear here by themselves.")}</p>
        </EmptyState>
      ) : (
        rows.map((r) => {
          const limit = replyLimit(r.channel, r.kind);
          const url = typeof r.meta.url === "string" ? r.meta.url : typeof r.meta.adminUrl === "string" ? r.meta.adminUrl : null;
          return (
            <Card key={r.id}>
              <div id={`m-${r.id}`} className="scroll-mt-24">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={r.kind === "message" ? "blue" : "gray"}>{t(KIND[r.kind])}</Badge>
                  <span className="font-medium text-gray-900">{CHANNEL[r.channel] ?? r.channel}</span>
                  {r.rating != null && <span className={r.rating <= 3 ? "text-amber-600" : "text-green-700"} title={`${r.rating}/5`}>{stars(r.rating)}</span>}
                  {r.needsReply && <Badge tone="amber">{t("Waiting for an answer")}</Badge>}
                  <span className="text-gray-500">{when(r.postedAt)}</span>
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  {r.author && <>{r.author} · </>}
                  {r.productTitle ?? (r.productRef ? `#${r.productRef}` : "")}
                  {stores.length > 1 && <> · {r.store}</>}
                </p>
                <p className="mt-2 whitespace-pre-line text-[15px] text-gray-900">{r.body || <span className="text-gray-400">{t("(no text)")}</span>}</p>
                {r.reply && (
                  <div className="mt-2 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
                    <span className="font-medium">{t("Your answer")}{r.repliedAt && <> · {when(r.repliedAt)}</>}:</span> {r.reply}
                  </div>
                )}
                {manage && limit != null && (
                  <form action={replyAction} className="mt-3 space-y-2">
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="return" value={keep} />
                    <textarea name="text" rows={r.kind === "feedback" ? 2 : 4} maxLength={limit} defaultValue={r.draft ?? ""} placeholder={t("Your reply")} className={`block w-full ${input}`} />
                    <div className="flex flex-wrap items-center gap-3">
                      <SubmitButton pendingText={t("Sending…")}>{t("Send reply")}</SubmitButton>
                      <span className="text-xs text-gray-500">{t("Up to {n} characters.", { n: limit })}</span>
                    </div>
                  </form>
                )}
                {manage && (
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    {ai.length > 0 && (limit != null || r.needsReply) && (
                      <form action={draftReplyAction} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={r.id} />
                        <input type="hidden" name="return" value={keep} />
                        <select name="lang" aria-label={t("Language")} className={input}>
                          {LISTING_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                        </select>
                        <SubmitButton pendingText={t("Writing…")}>{t("Write a reply with AI")}</SubmitButton>
                      </form>
                    )}
                    {limit == null && r.draft && <p className="w-full whitespace-pre-line rounded-lg bg-brand-50 p-3 text-sm text-gray-800">{r.draft}</p>}
                    {limit == null && url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-brand-700 hover:underline">{t("Answer on the marketplace")}</a>}
                    <form action={markDoneAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="done" value={r.needsReply ? "1" : "0"} />
                      <input type="hidden" name="return" value={keep} />
                      <button className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">{r.needsReply ? t("Mark as answered") : t("Mark as waiting")}</button>
                    </form>
                  </div>
                )}
              </div>
            </Card>
          );
        })
      )}
    </div>
  );
}
