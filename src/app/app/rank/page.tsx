import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getT } from "@/server/i18n";
import { Badge, Card, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { getTracker, latestRanks } from "@/server/rank/tracker";
import { isPlatformAdmin, listPlatformKeyStatus } from "@/server/platformKeys";
import { DFS_PRICE_PER_PAGE, monthlyCost, US_BIG_CITIES } from "@/lib/rankPlaces";
import { localDate } from "@/lib/dates";
import { checkRankNowAction, saveRankAction } from "./actions";

// Google positions by city or ZIP: what to check (places, searches, site) and the latest results.
// Checks run in the background (weekly by default); the dashboard map only reads stored results.

export default async function RankSettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; unknown?: string; checking?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("dashboard");
  const db = getPool();
  const manage = ctx.access === "manage";
  const [tracker, keys, admin] = await Promise.all([
    getTracker(db, ctx.company.id),
    listPlatformKeyStatus(db).catch(() => []),
    isPlatformAdmin(db, ctx.userId),
  ]);
  const keyReady = keys.some((k) => k.provider === "dataforseo");
  const today = localDate(new Date(), ctx.company.timezone);
  const { rows, pending } = await latestRanks(db, ctx.company.id, { from: today, to: today });
  const mode = tracker?.mode ?? "cities";
  const picked = new Set((tracker?.places ?? []).map((p) => p.key));
  const bigKeys = new Set(US_BIG_CITIES.map((c) => c.key));
  const moreCities = (tracker?.places ?? []).filter((p) => p.key.startsWith("city:") && !bigKeys.has(p.key)).map((p) => p.label).join("\n");
  const zips = (tracker?.places ?? []).filter((p) => p.key.startsWith("zip:")).map((p) => p.key.slice(4)).join(", ");
  const site = tracker?.domain || (ctx.company.website ?? "").replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] || "";
  const cost = tracker ? monthlyCost(tracker.keywords.length, tracker.places.length, tracker.depth, tracker.everyDays) : 0;
  const input = "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
  const band = (pos: number | null) => (pos === null ? "bg-red-100 text-red-800" : pos <= 3 ? "bg-green-100 text-green-800" : pos <= 10 ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-800");

  return (
    <div className="space-y-5">
      <div>
        <a href="/app#map" className="text-sm text-brand-700 hover:underline">← {t("Dashboard")}</a>
        <h1 className="mt-1 text-2xl font-semibold">{t("Google positions by city")}</h1>
        <p className="text-sm text-gray-600">{t("Where the site stands in Google for chosen searches, asked as if from each city or ZIP code. Results appear on the dashboard map under Data → Google positions.")}</p>
      </div>
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.saved && <Notice tone="green">{t("Saved. The first check starts within a few minutes; results arrive in about 5–45 minutes.")}</Notice>}
      {sp.unknown && <Notice tone="amber">{t("Not found, so not added: {list}. Write cities as \"Glendale, CA\" and ZIP codes as 5 digits.", { list: sp.unknown })}</Notice>}
      {sp.checking && <Notice tone="green">{t("Checking now. Results arrive in about 5–45 minutes; the map shows them as they come.")}</Notice>}
      {!keyReady && (
        <Notice tone="amber">
          {admin ? (
            <>
              {t("DataForSEO is not connected to the platform yet.")}{" "}
              <a className="font-medium underline" href="/app/platform#dataforseo">{t("Connect DataForSEO (5 minutes)")}</a>
            </>
          ) : (
            t("The platform administrator has not connected DataForSEO yet. Settings can be saved now; checks start once it is connected.")
          )}
        </Notice>
      )}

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
            <label className="block text-sm">
              <span className="font-medium text-gray-800">{t("Searches")}</span>
              <span className="block text-xs text-gray-500">{t("One per line, as people type them, e.g. \"ac repair\" or \"contractor license exam\". Without the city: the city comes from the place.")}</span>
              <textarea name="keywords" rows={4} defaultValue={(tracker?.keywords ?? []).join("\n")} className={input} data-testid="rank-keywords" />
            </label>

            <div className="space-y-2 text-sm">
              <span className="font-medium text-gray-800">{t("Where to check from")}</span>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2"><input type="radio" name="mode" value="cities" defaultChecked={mode === "cities"} className="peer/cities" /> {t("Cities")}</label>
                <label className="flex items-center gap-2"><input type="radio" name="mode" value="zips" defaultChecked={mode === "zips"} /> {t("ZIP codes (local business)")}</label>
              </div>
              <div className="rounded-lg border border-gray-200 p-3">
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
              <div className="rounded-lg border border-gray-200 p-3">
                <label className="block">
                  <span className="text-xs text-gray-500">{t("ZIP codes: one point at the centre of each ZIP. Separate with commas or spaces.")}</span>
                  <textarea name="zips" rows={2} defaultValue={zips} placeholder="90012, 91201, 91505" className={input} data-testid="rank-zips" />
                </label>
              </div>
              <p className="text-xs text-gray-500">{t("Only the places of the chosen mode are checked.")}</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block text-sm">
                <span className="font-medium text-gray-800">{t("How often")}</span>
                <select name="every_days" defaultValue={String(tracker?.everyDays ?? 7)} className={input}>
                  <option value="7">{t("Every week")}</option>
                  <option value="14">{t("Every 2 weeks")}</option>
                  <option value="30">{t("Every month")}</option>
                </select>
              </label>
              <label className="block text-sm">
                <span className="font-medium text-gray-800">{t("How deep")}</span>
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
              {t("Price: searches × places × pages of 10 results × ${p} per page, per check (DataForSEO standard queue).", { p: String(DFS_PRICE_PER_PAGE) })}
            </p>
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
                    <td className="py-1 pr-2">{r.keyword}</td>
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
