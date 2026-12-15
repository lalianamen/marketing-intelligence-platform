import { getT } from "@/server/i18n";
import type { CampaignItem, PostItem } from "@/server/studio/data";
import { AREAS, GOALS, PLATFORMS } from "@/lib/studio/platforms";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { STATUS_LABEL, STATUS_TONE } from "@/components/studio/StudioTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Badge } from "@/components/ui";
import { cancelPostAction, deleteCampaignAction, retryCampaignAction, retryTargetAction, switchCampaignAction } from "@/app/app/studio/actions";

// Where one file is placed: its posts (one line per page) and its ad campaigns (switch on/off here).
export async function Placements({ posts, campaigns, manage, tz, back }: { posts: PostItem[]; campaigns: CampaignItem[]; manage: boolean; tz: string; back: string }) {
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
              {t("Ad")} · {label(c.platform)}
            </span>
            <Badge tone={STATUS_TONE[c.status] ?? "gray"}>{t(STATUS_LABEL[c.status] ?? c.status)}</Badge>
            <span className="text-gray-500">{c.account_name}</span>
          </div>
          <p className="text-gray-600">
            {c.name} · {t(GOALS[c.goal as keyof typeof GOALS]?.label ?? c.goal)} · {t("{money} a day", { money: fmtMoney(c.daily_budget, c.currency) })} ·{" "}
            {t(AREAS[c.area.id as keyof typeof AREAS]?.label ?? c.area.id)} · {t("from")} {fmtDateTime(c.start_at, tz)}
            {c.end_at ? ` ${t("to")} ${fmtDateTime(c.end_at, tz)}` : `, ${t("no end date")}`}
          </p>
          {c.error && <p className="text-red-700">{t(c.error)}</p>}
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
                lines={[t("It will spend up to about {money} a day from your ad account.", { money: fmtMoney(c.daily_budget, c.currency) }), t("The platform reviews the ad first; then it starts showing.")]}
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
