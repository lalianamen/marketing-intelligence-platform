import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { Badge, Card, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { getTracker, latestRanks } from "@/server/rank/tracker";
import { DFS_PRICE_FIRST_PAGE, DFS_PRICE_PER_PAGE, monthlyCost, RADIUS_MILES, US_BIG_CITIES, US_STATES } from "@/lib/rankPlaces";
import { RankCost } from "@/components/RankCost";
import { RankKeywords } from "@/components/RankKeywords";
import { keywordLang, keywordText } from "@/lib/rankLang";
import { localDate } from "@/lib/dates";
import { checkRankNowAction, removeRankKeyAction, saveRankAction, saveRankKeyAction } from "./actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { PageHelp, ServiceInfo } from "@/components/ServiceInfo";
import { Hint } from "@/components/Hint";

// Google positions by city or ZIP: what to check (places, searches, site) and the latest results.
// Checks run in the background (weekly by default); the dashboard map only reads stored results.

export default async function RankSettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; unknown?: string; checking?: string; key?: string; removed?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("dashboard");
  const db = getPool();
  const manage = ctx.access === "manage";
  const tracker = await getTracker(db, ctx.company.id);
  const keyReady = Boolean(tracker?.keySaved);
  const today = localDate(new Date(), ctx.company.timezone);
  const { rows, pending } = await latestRanks(db, ctx.company.id, { from: today, to: today });
  const isStates = Boolean(tracker?.places.length) && tracker!.places.every((p) => p.key.startsWith("state:"));
  const mode = isStates ? "states" : (tracker?.mode ?? "cities");
  const picked = new Set((tracker?.places ?? []).map((p) => p.key));
  const bigKeys = new Set(US_BIG_CITIES.map((c) => c.key));
  const moreCities = (tracker?.places ?? []).filter((p) => p.key.startsWith("city:") && !bigKeys.has(p.key)).map((p) => p.label).join("\n");
  const zips = (tracker?.places ?? []).filter((p) => p.key.startsWith("zip:")).map((p) => p.key.slice(4)).join(", ");
  const site = tracker?.domain || (ctx.company.website ?? "").replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] || "";
  const cost = tracker ? monthlyCost(tracker.keywords.length, tracker.places.length, tracker.depth, tracker.everyDays) : 0;
  const input = "mt-1 block w-full rounded-xl border border-gray-300 min-h-11 px-3 py-2 text-[15px]";
  const band = (pos: number | null) => (pos === null ? "bg-red-100 text-red-800" : pos <= 3 ? "bg-green-100 text-green-800" : pos <= 10 ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-800");

  return (
    <div className="space-y-5">
      <div>
        <a href="/app/results#map" className="text-sm text-brand-700 hover:underline">← {t("Results")}</a>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Google positions by city")}</h1>
        <p className="text-sm text-gray-600">{t("Where the site stands in Google for chosen searches, asked as if from each city or ZIP code. Results appear on the dashboard map under Data → Google positions.")}</p>
      </div>
      <PageHelp id="rank" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.saved && <Notice tone="green">{t("Saved. The first check starts within a few minutes; results arrive in about 5–45 minutes.")}</Notice>}
      {sp.unknown && <Notice tone="amber">{t("Not found, so not added: {list}. Write cities as \"Glendale, CA\" and ZIP codes as 5 digits.", { list: sp.unknown })}</Notice>}
      {sp.checking && <Notice tone="green">{t("Checking now. Results arrive in about 5–45 minutes; the map shows them as they come.")}</Notice>}
      {sp.key && <Notice tone="green">{t(sp.key.startsWith("DataForSEO accepted") ? "DataForSEO accepted the login." : sp.key)} {sp.key.match(/Balance: \$[\d.]+/)?.[0]}</Notice>}
      {sp.removed && <Notice tone="blue">{t("The account was removed. Checks stop until a new one is saved.")}</Notice>}

      <Card
        title={
          <span className="flex items-center gap-2">
            {t("Your position data account")} {keyReady ? <Badge tone="green">{t("Connected")}</Badge> : <Badge tone="amber">{t("Not connected")}</Badge>}
          </span>
        }
      >
        <p className="text-sm text-gray-600">{t("Positions come from your own account with a data service, so you pay it directly; the platform does not charge for checks.")}</p>
        <ServiceInfo id="dataforseo" t={t} />
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <label className="flex items-center gap-2 rounded-lg border border-brand-300 bg-brand-50 px-3 py-2">
            <input type="radio" checked readOnly /> <span><b>DataForSEO</b> · {t("pay per check, from about $0.0012; minimum payment $50")}</span>
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-gray-500">
            <input type="radio" disabled /> <span><b>Semrush</b> · {t("later: needs Semrush API access (Business plan + API units)")}</span>
          </label>
        </div>
        {!keyReady && (
          <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-gray-700">
            <li>
              {t("Create a DataForSEO account and confirm the email.")}{" "}
              <a className="text-brand-700 hover:underline" href="https://app.dataforseo.com/register" target="_blank" rel="noopener noreferrer">{t("DataForSEO → Sign up")} ↗</a>
            </li>
            <li>
              {t("Add money to the balance (the minimum payment is $50; it lasts a long time at weekly checks).")}{" "}
              <a className="text-brand-700 hover:underline" href="https://app.dataforseo.com/payment" target="_blank" rel="noopener noreferrer">{t("DataForSEO → Payment")} ↗</a>
            </li>
            <li>
              {t("Open API Access and copy the API login (your email) and the API password (not your site password) below.")}{" "}
              <a className="text-brand-700 hover:underline" href="https://app.dataforseo.com/api-access" target="_blank" rel="noopener noreferrer">{t("DataForSEO → API Access")} ↗</a>
            </li>
          </ol>
        )}
        {manage && (
          <form action={saveRankKeyAction} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" data-testid="rank-key-form">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            <label className="block text-sm">
              <span className="font-medium text-gray-800">{t("API login")}</span>
              <input name="api_login" required defaultValue={tracker?.apiLogin ?? ""} autoComplete="off" className={input} />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-gray-800">{t("API password")}</span>
              <input name="api_password" type="password" autoComplete="new-password" required={!keyReady} placeholder={keyReady ? t("Saved. Leave empty to keep it") : ""} className={input} />
            </label>
            <SubmitButton pendingText={t("Checking…")}>{t("Save and check")}</SubmitButton>
          </form>
        )}
        {keyReady && (
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-gray-600">
            {tracker?.keyCheckResult && <span>{t("last check:")} {tracker.keyCheckResult.replace(/^(ok|fail): /, "")}</span>}
            {manage && (
              <ConfirmButton
                action={removeRankKeyAction}
                fields={{ company_id: ctx.company.id }}
                label={t("Remove account")}
                title={t("Remove this account?")}
                lines={[t("Position checks stop until a new account is saved. Results already stored stay.")]}
                confirmLabel={t("Remove")}
                pendingLabel={t("Removing…")}
                triggerClassName="text-xs text-red-700 hover:underline"
              />
            )}
          </div>
        )}
        <p className="mt-2 text-xs text-gray-500">{t("The password is stored encrypted and is never shown again.")}</p>
      </Card>

      <Card title={t("What to check")} actions={tracker ? <span className="text-xs text-gray-500">{t("about ${c} a month", { c: cost.toFixed(2) })}</span> : undefined}>
        <form action={saveRankAction} className="space-y-5" data-testid="rank-form">
          <input type="hidden" name="company_id" value={ctx.company.id} />
          <fieldset disabled={!manage} className="space-y-5">
            <div className="grid gap-4 lg:grid-cols-2">
              <label className="block text-sm">
                <span className="font-medium text-gray-800">{t("Your site")}</span>
                <input name="domain" defaultValue={site} placeholder="example.com" className={input} />
              </label>
              <label className="block text-sm">
                <span className="font-medium text-gray-800">{t("Business name on Google Maps")} <span className="font-normal text-gray-500">{t("(optional)")}</span></span>
                <input name="business_name" defaultValue={tracker?.businessName ?? ctx.company.name} className={input} />
              </label>
            </div>
            <div className="block text-sm">
              <span className="font-medium text-gray-800">{t("Searches")}</span>
              <span className="block text-xs text-gray-500">{t("One per line, as people type them, e.g. \"ac repair\" or \"contractor license exam\". Without the city: the city comes from the place. English, Spanish and Russian: the language is picked from the words, and you can change it below.")}</span>
              <RankKeywords initial={tracker?.keywords ?? []} className={input} />
            </div>

            <div className="space-y-2 text-sm">
              <span className="flex items-center gap-2 font-medium text-gray-800">{t("Where to check from")} <Hint text={t("Google shows different results in different places. Local business: choose ZIP codes around you. Selling across the country: choose cities or states. More places cost more.")} /></span>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2"><input type="radio" name="mode" value="cities" defaultChecked={mode === "cities"} className="peer/cities" /> {t("Cities")}</label>
                <label className="flex items-center gap-2"><input type="radio" name="mode" value="states" defaultChecked={mode === "states"} data-testid="rank-mode-states" /> {t("States")}</label>
                <label className="flex items-center gap-2"><input type="radio" name="mode" value="zips" defaultChecked={mode === "zips"} /> {t("ZIP codes (local business)")}</label>
              </div>
              <details className="rounded-lg border border-gray-200 p-3" open={mode === "states"}>
                <summary className="cursor-pointer text-xs text-gray-500">{t("States: Google is asked for the whole state, one point per state. All 50 are ticked; untick the ones you do not need.")}</summary>
                <div className="mt-2 grid gap-1 sm:grid-cols-3 lg:grid-cols-5">
                  {US_STATES.map((s) => (
                    <label key={s.key} className="flex items-center gap-2">
                      <input type="checkbox" name="state" value={s.key} defaultChecked={!isStates || picked.has(s.key)} /> {s.label}
                    </label>
                  ))}
                </div>
              </details>
              <div className="rounded-lg border border-gray-200 p-3">
                <label className="mb-2 flex items-center gap-2">
                  <input type="checkbox" name="whole_us" defaultChecked={!tracker || tracker.places.length === 0 || picked.has("country:us")} data-testid="rank-whole-us" /> {t("Whole United States: one overall check, Google without a city")}
                </label>
                <p className="text-xs text-gray-500">{t("Cities: one point at the centre of each city. US cities of a million people or more:")}</p>
                <div className="mt-2 grid gap-1 sm:grid-cols-3 lg:grid-cols-4">
                  {US_BIG_CITIES.map((c) => (
                    <label key={c.key} className="flex items-center gap-2">
                      <input type="checkbox" name="city" value={c.key} defaultChecked={picked.has(c.key)} /> {c.label}
                    </label>
                  ))}
                </div>
                <label className="mt-3 block">
                  <span className="text-xs text-gray-500">{t("More cities, one per line: \"Glendale, CA\"")}</span>
                  <textarea name="more_cities" rows={2} defaultValue={moreCities} className={input} />
                </label>
              </div>
              <div className="space-y-3 rounded-lg border border-gray-200 p-3">
                <div className="flex flex-wrap items-end gap-3">
                  <label className="block">
                    <span className="text-xs text-gray-500">{t("Your business ZIP")}</span>
                    <input name="home_zip" inputMode="numeric" maxLength={5} placeholder="91201" className="mt-1 block w-28 rounded-lg border border-gray-300 px-3 py-2 text-sm" data-testid="rank-home-zip" />
                  </label>
                  <label className="block">
                    <span className="text-xs text-gray-500">{t("Radius")}</span>
                    <select name="radius" defaultValue="" className="mt-1 block rounded-lg border border-gray-300 px-3 py-2 text-sm" data-testid="rank-radius">
                      <option value="">{t("No radius")}</option>
                      {RADIUS_MILES.map((m) => <option key={m} value={m}>{t("{n} miles", { n: m })}</option>)}
                    </select>
                  </label>
                  <p className="max-w-md text-xs text-gray-500">{t("Every ZIP code within the radius is added (up to 200, nearest first). After saving they appear in the list below, where you can remove some.")}</p>
                </div>
                <label className="block">
                  <span className="text-xs text-gray-500">{t("ZIP codes: one point at the centre of each ZIP. Separate with commas or spaces.")}</span>
                  <textarea name="zips" rows={2} defaultValue={zips} placeholder="90012, 91201, 91505" className={input} data-testid="rank-zips" />
                </label>
              </div>
              <p className="text-xs text-gray-500">{t("Only the places of the chosen mode are checked.")} {t("If you choose nothing, the whole country is checked: one overall US check plus every big city above.")}</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block text-sm">
                <span className="flex items-center gap-2 font-medium text-gray-800">{t("How often")} <Hint text={t("Once a week suits most businesses. Checking every month costs about four times less.")} /></span>
                <select name="every_days" defaultValue={String(tracker?.everyDays ?? 7)} className={input}>
                  <option value="7">{t("Every week")}</option>
                  <option value="14">{t("Every 2 weeks")}</option>
                  <option value="30">{t("Every month")}</option>
                </select>
              </label>
              <label className="block text-sm">
                <span className="flex items-center gap-2 font-medium text-gray-800">{t("How deep")} <Hint text={t("How far down the Google results to look for you. People rarely go past the first 10. Choose 30 or 100 only if you are not in the first 10 yet. Deeper costs more.")} /></span>
                <select name="depth" defaultValue={String(tracker?.depth ?? 30)} className={input}>
                  <option value="10">{t("First 10 results")}</option>
                  <option value="30">{t("First 30 results")}</option>
                  <option value="100">{t("First 100 results")}</option>
                </select>
              </label>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" name="enabled" defaultChecked={tracker?.enabled ?? true} /> {t("Checks switched on")}
              </label>
            </div>
            <p className="text-xs text-gray-500">
              {t("Price of one check of one search in one place: ${first} for the first 10 results and ${next} for each next 10 (DataForSEO standard queue).", { first: String(DFS_PRICE_FIRST_PAGE), next: String(DFS_PRICE_PER_PAGE) })}
            </p>
            <RankCost />
            {manage && <SubmitButton pendingText={t("Saving…")}>{t("Save")}</SubmitButton>}
          </fieldset>
        </form>
        {manage && tracker?.enabled && (
          <form action={checkRankNowAction} className="mt-3">
            <input type="hidden" name="company_id" value={ctx.company.id} />
            <SubmitButton pendingText={t("Starting…")}>{t("Check now")}</SubmitButton>
          </form>
        )}
      </Card>

      <Card
        title={t("Latest results")}
        actions={
          <span className="text-xs text-gray-500">
            {pending > 0 && <Badge tone="amber">{t("{n} checks waiting", { n: pending })}</Badge>}{" "}
            {tracker?.nextRunAt && t("next check {d}", { d: new Date(tracker.nextRunAt).toLocaleDateString("en-US", { timeZone: ctx.company.timezone }) })}
          </span>
        }
      >
        {rows.length === 0 ? (
          <p className="text-sm text-gray-600">{t("No results yet.")}</p>
        ) : (
          <div className="max-h-[480px] overflow-auto">
            <table className="w-full text-sm" data-testid="rank-results">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="py-1 pr-2 font-medium">{t("Search")}</th>
                  <th className="py-1 pr-2 font-medium">{t("City or area")}</th>
                  <th className="py-1 pr-2 text-right font-medium">{t("Google")}</th>
                  <th className="py-1 pr-2 text-right font-medium">{t("Maps block")}</th>
                  <th className="py-1 text-right font-medium">{t("Checked")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.keyword}|${r.placeKey}`} className="border-t border-gray-100">
                    <td className="py-1 pr-2">{keywordText(r.keyword)}{keywordLang(r.keyword) !== "en" && <span className="ml-1 rounded bg-gray-100 px-1 text-[10px] uppercase text-gray-500">{keywordLang(r.keyword)}</span>}</td>
                    <td className="py-1 pr-2">{r.placeLabel}</td>
                    <td className="py-1 pr-2 text-right"><span className={`rounded px-1.5 py-0.5 tabular-nums ${band(r.position)}`}>{r.position ?? `${r.depth}+`}</span></td>
                    <td className="py-1 pr-2 text-right tabular-nums">{r.localPosition ?? "—"}</td>
                    <td className="py-1 text-right text-xs text-gray-500">{r.checkedOn}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
