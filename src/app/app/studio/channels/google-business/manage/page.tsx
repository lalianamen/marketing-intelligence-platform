import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getLocale, getT } from "@/server/i18n";
import { INTL_TAG } from "@/lib/i18n";
import { loadConfigWithKeys } from "@/server/platformKeys";
import { listStudioAccounts, usableAccount } from "@/server/studio/accounts";
import { loadBusinessProfile } from "@/server/studio/googleBusiness";
import { StudioError } from "@/server/studio/http";
import { DAY_LABEL, MAX_DESCRIPTION, profileChecks, simpleHours, type BusinessProfile, type ProfileCheck } from "@/lib/studio/profileCheck";
import { StudioHeader } from "@/components/studio/StudioTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { Badge, Card, Notice } from "@/components/ui";
import { replyReviewAction, saveDetailsAction, saveHoursAction } from "./actions";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";
const GOOGLE = "https://business.google.com/locations";
const FIX = {
  details: { href: "#details", label: "Fix below" },
  reviews: { href: "#reviews", label: "Answer below" },
  library: { href: "/app/studio", label: "Choose a file in the library" },
  google: { href: GOOGLE, label: "Open in Google" },
} as const;

// Google Business Profile: what is missing in it and why that matters, then the parts that can be
// put right here. Read from Google each time; nothing about reviewers is stored.
export default async function BusinessProfilePage({ searchParams }: { searchParams: Promise<{ account?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("studio");
  const db = getPool();
  const all = (await listStudioAccounts(db, ctx.company.id)).filter((a) => a.platform === "google_business");
  const a = UUID.test(sp.account ?? "") ? all.find((x) => x.id === sp.account) : all[0];
  if (!a) redirect("/app/studio/channels");
  const manage = ctx.access === "manage";

  let profile: BusinessProfile | null = null;
  let problem = "";
  try {
    profile = await loadBusinessProfile(fetch, await usableAccount(db, await loadConfigWithKeys(), ctx.company.id, a!.id));
  } catch (e) {
    problem = e instanceof StudioError ? e.message.replace(/^google business: /, "") : "Google did not answer. Please try again.";
  }
  return (
    <div className="space-y-5">
      <StudioHeader title={`Google Business Profile · ${a!.name}`} subtitle={t("Your card on Google Maps and in search. The fuller it is, the more often people choose you.")} back={{ href: "/app/studio/channels", label: "Connectors" }} />
      {all.length > 1 && (
        <nav className="flex flex-wrap gap-2 text-sm" aria-label={t("Locations")}>
          {all.map((x) => <a key={x.id} href={`?account=${x.id}`} aria-current={x.id === a!.id ? "page" : undefined} className={`rounded-lg px-3 py-2 ring-1 ${x.id === a!.id ? "bg-brand-50 font-medium ring-brand-500" : "bg-white ring-gray-300"}`}>{x.name}</a>)}
        </nav>
      )}
      {sp.ok && <Notice tone="green">{t(sp.ok)}</Notice>}
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {problem && <Notice tone="red">{t(problem)}</Notice>}
      {profile && (
        <>
          <Checks p={profile} />
          <Details p={profile} account={a!.id} manage={manage} />
          <Hours p={profile} account={a!.id} manage={manage} />
          <Reviews p={profile} account={a!.id} manage={manage} />
        </>
      )}
    </div>
  );
}

async function Checks({ p }: { p: BusinessProfile }) {
  const t = await getT();
  const checks = profileChecks(p);
  const of = (s: ProfileCheck["state"]) => checks.filter((c) => c.state === s);
  const fix = of("fix");
  const good = of("good");
  return (
    <Card title={t("How well the profile is filled in")}>
      <div className="space-y-4" data-testid="gbp-checks">
        {!p.open && <Notice tone="red">{t("The profile is marked as closed in Google. People do not see you as a working business.")}</Notice>}
        <p className="text-sm text-gray-700">
          {t("Done: {n} of {all}.", { n: good.length, all: checks.length })}{" "}
          {fix.length > 0 ? t("Start from the top: the first ones matter most.") : t("Nothing to fix now. Add a fresh photo or post every week or two.")}
        </p>
        {fix.length > 0 && (
          <ul className="space-y-2">
            {fix.map((c) => (
              <li key={c.id} className="rounded-xl border-l-4 border-amber-400 bg-gray-50 p-3 text-sm">
                <p className="font-medium text-gray-900">{t(c.title, c.vars)}</p>
                <p className="text-gray-700">{t(c.why)}</p>
                <a href={FIX[c.fix].href} {...(c.fix === "google" ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="mt-1 inline-block font-medium text-brand-700 underline">{t(FIX[c.fix].label)}</a>
              </li>
            ))}
          </ul>
        )}
        {good.length > 0 && <ul className="flex flex-wrap gap-2">{good.map((c) => <li key={c.id}><Badge tone="green">✓ {t(c.title, c.vars)}</Badge></li>)}</ul>}
        {of("unknown").length > 0 && <p className="text-xs text-gray-500">{t("Google did not answer about: {list}.", { list: of("unknown").map((c) => t(c.title, c.vars)).join(", ") })}</p>}
        {p.mapsUrl && <a href={p.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-medium text-brand-700 underline">{t("See the profile on Google Maps")}</a>}
      </div>
    </Card>
  );
}

function Field({ name, label, hint, value, children }: { name: string; label: string; hint: string; value: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={name} className="text-sm font-medium text-gray-800">{label}</label>
      <input type="hidden" name={`was_${name}`} value={value} />
      {children}
      <span className="mt-1 block text-xs text-gray-500">{hint}</span>
    </div>
  );
}

async function Details({ p, account, manage }: { p: BusinessProfile; account: string; manage: boolean }) {
  const t = await getT();
  return (
    <section id="details" className="scroll-mt-20">
      <Card title={t("Description, phone and website")}>
        <form action={saveDetailsAction} className="space-y-4" data-testid="gbp-details">
          <input type="hidden" name="account" value={account} />
          <Field name="description" label={t("Description")} value={p.description} hint={t("Up to 750 characters; people see the first 250 at once. Say what you do, in which cities, since when, and what makes you different. No links, prices or discounts: Google rejects them.")}>
            <textarea id="description" name="description" rows={6} maxLength={MAX_DESCRIPTION} defaultValue={p.description} disabled={!manage} className={input} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="phone" label={t("Phone number")} value={p.phone} hint={t("The number behind the Call button. Choose one that is always answered.")}>
              <input id="phone" name="phone" type="tel" maxLength={40} defaultValue={p.phone} disabled={!manage} className={input} />
            </Field>
            <Field name="website" label={t("Website")} value={p.website} hint={t("The page that opens from the profile. Best is a page with your services and phone.")}>
              <input id="website" name="website" maxLength={500} defaultValue={p.website} disabled={!manage} className={input} />
            </Field>
          </div>
          {manage && <SubmitButton pendingText={t("Saving…")}>{t("Save to Google")}</SubmitButton>}
        </form>
      </Card>
    </section>
  );
}

async function Hours({ p, account, manage }: { p: BusinessProfile; account: string; manage: boolean }) {
  const t = await getT();
  const days = simpleHours(p.periods);
  return (
    <Card title={t("Opening hours")}>
      {!days ? (
        <p className="text-sm text-gray-700">
          {t("Your hours have breaks or go past midnight. Change them in Google, so that nothing is lost.")}{" "}
          <a href={GOOGLE} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 underline">{t("Open in Google")}</a>
        </p>
      ) : (
        <form action={saveHoursAction} className="space-y-3" data-testid="gbp-hours">
          <input type="hidden" name="account" value={account} />
          <ul className="space-y-2">
            {days.map((d) => (
              <li key={d.day} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <label className="flex w-24 items-center gap-2">
                  <input type="checkbox" name={`open_${d.day}`} value="1" defaultChecked={!d.closed} disabled={!manage} /> {t(DAY_LABEL[d.day])}
                </label>
                <span className="flex items-center gap-2">
                  <input type="time" name={`from_${d.day}`} defaultValue={d.open} aria-label={`${t(DAY_LABEL[d.day])}: ${t("from")}`} disabled={!manage} className="rounded-lg border border-gray-300 px-2 py-1.5" />
                  –
                  <input type="time" name={`to_${d.day}`} defaultValue={d.close === "24:00" ? "23:59" : d.close} aria-label={`${t(DAY_LABEL[d.day])}: ${t("to")}`} disabled={!manage} className="rounded-lg border border-gray-300 px-2 py-1.5" />
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">{t("No tick means closed that day. Longer hours show you to more people, but only if somebody answers the phone. Holidays are set in Google.")}</p>
          {manage && <SubmitButton pendingText={t("Saving…")}>{t("Save to Google")}</SubmitButton>}
        </form>
      )}
    </Card>
  );
}

async function Reviews({ p, account, manage }: { p: BusinessProfile; account: string; manage: boolean }) {
  const t = await getT();
  const tag = INTL_TAG[await getLocale()];
  // Those waiting for an answer come first.
  const list = [...(p.reviews ?? [])].sort((a, b) => Number(Boolean(a.reply)) - Number(Boolean(b.reply)));
  return (
    <section id="reviews" className="scroll-mt-20">
      <Card title={t("Reviews")}>
        <div className="space-y-3" data-testid="gbp-reviews">
          {p.rating !== null && <p className="text-sm text-gray-700">{t("Rating {rating} from {n} reviews.", { rating: p.rating.toFixed(1), n: p.reviewCount ?? 0 })}</p>}
          {p.reviewUrl && (
            <p className="text-sm text-gray-700">
              {t("Send this link to a happy customer right after the job:")} <a href={p.reviewUrl} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-brand-700 underline">{p.reviewUrl}</a>
            </p>
          )}
          {p.reviews === null && <p className="text-sm text-amber-800">{t("Google did not send the reviews. Please try again later.")}</p>}
          {p.reviews?.length === 0 && <p className="text-sm text-gray-500">{t("No reviews yet.")}</p>}
          <ul className="divide-y divide-gray-100">
            {list.map((r) => (
              <li key={r.name} className="space-y-2 py-3 text-sm">
                <p className="text-xs text-gray-500">
                  <span className="text-amber-700" role="img" aria-label={t("{n} of 5 stars", { n: r.stars })}>{"★".repeat(r.stars)}{"☆".repeat(5 - r.stars)}</span> <b className="text-gray-800">{r.author}</b>
                  {r.at && ` · ${new Date(r.at).toLocaleDateString(tag, { dateStyle: "medium" })}`}
                </p>
                {r.text && <p className="whitespace-pre-line text-gray-900">{r.text}</p>}
                {r.reply && <p className="whitespace-pre-line border-l-2 border-gray-200 pl-3 text-gray-700"><b className="text-xs">{t("Your answer:")}</b> {r.reply}</p>}
                {!r.reply && manage && (
                  <form action={replyReviewAction} className="space-y-2">
                    <input type="hidden" name="account" value={account} />
                    <input type="hidden" name="review" value={r.name} />
                    <textarea
                      name="text"
                      required
                      rows={2}
                      maxLength={4000}
                      aria-label={t("Your answer")}
                      placeholder={r.stars >= 4 ? t("Thank them and name the work you did.") : t("Stay calm: thank them, say you are sorry, offer to call and solve it. Everybody reads this.")}
                      className={input}
                    />
                    <SubmitButton pendingText={t("Sending…")}>{t("Publish the answer")}</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </section>
  );
}
