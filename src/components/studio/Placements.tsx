import { Suspense } from "react";
import Link from "next/link";
import { getT } from "@/server/i18n";
import type { CampaignItem, PostItem } from "@/server/studio/data";
import { canChange } from "@/server/studio/changeSearchAd";
import { AREAS, GOALS, PLATFORMS } from "@/lib/studio/platforms";
import { AGE_MAX, targetingFromStored, type Targeting } from "@/lib/studio/targeting";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { STATUS_LABEL, STATUS_TONE } from "@/components/studio/StudioTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { SearchAdInfo } from "@/components/studio/SearchAdInfo";
import { AdPath } from "@/components/studio/AdPath";
import { AdStats } from "@/components/studio/AdStats";
import { PaymentCheck } from "@/components/studio/PaymentCheck";
import { hasPaymentCheck } from "@/lib/studio/payment";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Badge } from "@/components/ui";
import { cancelPostAction, deleteCampaignAction, keepOffAction, retryCampaignAction, retryTargetAction, switchCampaignAction } from "@/app/app/studio/actions";

const SMALL = "inline-flex min-h-11 items-center rounded-xl px-4 py-2 text-[15px] font-medium text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50";
const searchAdLink = (c: CampaignItem, what: "edit" | "copy") => `/app/search-ads?${c.platform === "microsoft_ads" ? "on=bing&" : ""}${what}=${c.id}`;

/** "Los Angeles, 90028 · 25–44 · Women · en, es" for one campaign (older ones: the preset area). */
function placeLine(c: { area: { id: string; radius_miles?: number }; targeting: Record<string, unknown> | null }, t: (s: string) => string): string {
  const tg = targetingFromStored(c.area, c.targeting && Object.keys(c.targeting).length ? (c.targeting as Partial<Targeting>) : null);
  const places = tg.area === "custom" ? tg.places.map((p) => p.q).join(", ") : t(AREAS[tg.area].label);
  const age = tg.ageMin === 18 && tg.ageMax === AGE_MAX ? "" : `${tg.ageMin}–${tg.ageMax === AGE_MAX ? "65+" : tg.ageMax}`;
  const gender = tg.gender === "female" ? t("Women") : tg.gender === "male" ? t("Men") : "";
  return [places, age, gender, tg.languages.join(", ")].filter(Boolean).join(" · ");
}

// Where one file is placed: its posts (one line per page) and its ad campaigns (switch on/off here).
export async function Placements({ posts, campaigns, manage, tz, back, company }: { posts: PostItem[]; campaigns: CampaignItem[]; manage: boolean; tz: string; back: string; company: string }) {
  const t = await getT();
  const label = (p: string) => PLATFORMS[p as keyof typeof PLATFORMS]?.label ?? p;
  if (posts.length === 0 && campaigns.length === 0) return <p className="text-sm text-gray-500">{t("This file is not placed anywhere yet.")}</p>;
  return (
    <ul className="space-y-3">
      {posts.map((p) => (
        <li key={p.id} className="space-y-2 rounded-xl border border-gray-200 bg-white p-4 text-sm shadow-sm" data-testid="post-row">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-900">{t("Post")}</span>
            <Badge tone={STATUS_TONE[p.status] ?? "gray"}>{t(STATUS_LABEL[p.status] ?? p.status)}</Badge>
            <span className="text-gray-500">{fmtDateTime(p.scheduled_at, tz)}</span>
            {manage && p.status === "scheduled" && new Date(p.scheduled_at).getTime() > Date.now() && (
              <form action={cancelPostAction}>
                <input type="hidden" name="post" value={p.id} />
                <input type="hidden" name="back" value={back} />
                <button className="text-xs font-medium text-red-700 hover:underline">{t("Cancel")}</button>
              </form>
            )}
          </div>
          {(p.title || p.caption) && (
            <p className="line-clamp-2 text-gray-700">
              {p.title ? <strong>{p.title} </strong> : null}
              {p.caption}
            </p>
          )}
          <ul className="space-y-1">
            {p.targets.map((tg) => (
              <li key={tg.id} className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={STATUS_TONE[tg.status] ?? "gray"}>{t(STATUS_LABEL[tg.status] ?? tg.status)}</Badge>
                <span className="font-medium">{label(tg.platform)}</span>
                <span className="text-gray-500">{tg.account_name}</span>
                {tg.external_url && (
                  <a href={tg.external_url} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">
                    {t("Open")}
                  </a>
                )}
                {tg.error && <span className="text-red-700">{t(tg.error)}</span>}
                {manage && tg.status === "failed" && (
                  <form action={retryTargetAction}>
                    <input type="hidden" name="target" value={tg.id} />
                    <input type="hidden" name="back" value={back} />
                    <button className="font-medium text-brand-700 hover:underline">{t("Try again")}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </li>
      ))}
      {campaigns.map((c) => (
        <li key={c.id} className="space-y-1 rounded-xl border border-gray-200 bg-white p-4 text-sm shadow-sm" data-testid="campaign-row">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-900">
              {t("Ad")} · {c.search ? t(c.platform === "microsoft_ads" ? "Bing Search" : "Google Search") : label(c.platform)}
            </span>
            <Badge tone={STATUS_TONE[c.status] ?? "gray"}>{t(c.status === "creating" && c.publish_when_ready ? "Publishing…" : (STATUS_LABEL[c.status] ?? c.status))}</Badge>
            <span className="text-gray-500">{c.account_name}</span>
          </div>
          <p className="text-gray-600">
            {c.name} · {t(GOALS[c.goal as keyof typeof GOALS]?.label ?? c.goal)} · {c.budget_type === "total" ? t("{money} in total", { money: fmtMoney(c.daily_budget, c.currency) }) : t("{money} a day", { money: fmtMoney(c.daily_budget, c.currency) })} ·{" "}
            {placeLine(c, t)} · {t("from")} {fmtDateTime(c.start_at, tz)}
            {c.end_at ? ` ${t("to")} ${fmtDateTime(c.end_at, tz)}` : `, ${t("no end date")}`}
          </p>
          {c.waits_video && <p className="text-gray-600">{t("Waits until the video is on your YouTube channel. Then the ad is built by itself.")}</p>}
          {c.status === "creating" && c.publish_when_ready && (
            <div className="flex flex-wrap items-center gap-3" data-testid="publishing">
              <p className="text-gray-600">{t("The ad is being built, usually a minute or two. Then it is switched on by itself.")}</p>
              {manage && (
                <form action={keepOffAction}>
                  <input type="hidden" name="campaign" value={c.id} />
                  <input type="hidden" name="back" value={back} />
                  <button className={SMALL}>{t("Do not switch on")}</button>
                </form>
              )}
            </div>
          )}
          {c.error && <p className="text-red-700">{t(c.error)}</p>}
          {manage && hasPaymentCheck(c.platform) && c.account_status === "connected" && ["creating", "paused", "active"].includes(c.status) && (
            <PaymentCheck account={c.account_id} platform={c.platform} externalId={c.account_external_id} name={c.account_name} onlyProblems />
          )}
          {c.campaign_ref && ["active", "paused", "ended"].includes(c.status) && (
            <Suspense fallback={<p className="text-xs text-gray-500">{t("Asking Meta for the numbers…")}</p>}>
              <AdStats company={company} c={c} />
            </Suspense>
          )}
          {["active", "paused", "ended"].includes(c.status) && (
            <Suspense fallback={<p className="text-xs text-gray-500">{t("Counting who came from this ad…")}</p>}>
              <AdPath company={company} c={c} manage={manage} back={back} />
            </Suspense>
          )}
          {c.search && <SearchAdInfo company={company} c={c} />}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {c.url && (
              <a href={c.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 hover:underline">
                {t("Open on the platform")}
              </a>
            )}
            {manage && c.status === "paused" && (
              <ConfirmButton
                action={switchCampaignAction}
                fields={{ campaign: c.id, on: "1", back }}
                label={t("Switch on")}
                title={t("Switch the campaign on?")}
                lines={[c.budget_type === "total" ? t("It will spend up to about {money} in total from your ad account.", { money: fmtMoney(c.daily_budget, c.currency) }) : t("It will spend up to about {money} a day from your ad account.", { money: fmtMoney(c.daily_budget, c.currency) }), t("The platform reviews the ad first; then it starts showing.")]}
                confirmLabel={t("Switch on")}
                pendingLabel={t("Switching on…")}
                danger={false}
                triggerClassName="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
              />
            )}
            {manage && c.status === "active" && (
              <form action={switchCampaignAction}>
                <input type="hidden" name="campaign" value={c.id} />
                <input type="hidden" name="on" value="0" />
                <input type="hidden" name="back" value={back} />
                <SubmitButton pendingText={t("Switching off…")} variant="danger">
                  {t("Switch off")}
                </SubmitButton>
              </form>
            )}
            {manage && c.search && c.account_status === "connected" && canChange(c) && <Link href={searchAdLink(c, "edit")} className={SMALL} data-testid="ad-change">{t("Change")}</Link>}
            {manage && c.search && c.status !== "failed" && c.status !== "creating" && <Link href={searchAdLink(c, "copy")} className={SMALL} data-testid="ad-copy">{t("Make a copy")}</Link>}
            {manage && c.status === "failed" && (
              <form action={retryCampaignAction}>
                <input type="hidden" name="campaign" value={c.id} />
                <input type="hidden" name="back" value={back} />
                <button className="font-medium text-brand-700 hover:underline">{t("Try again")}</button>
              </form>
            )}
            {manage && ["failed", "ended", "paused"].includes(c.status) && (
              <form action={deleteCampaignAction}>
                <input type="hidden" name="campaign" value={c.id} />
                <input type="hidden" name="back" value={back} />
                <button className="text-gray-500 hover:underline" title={t("Removes it from this list only")}>
                  {t("Remove from list")}
                </button>
              </form>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
