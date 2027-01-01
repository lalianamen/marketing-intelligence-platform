import { reloadProblemDaysAction } from "@/app/app/actions";
import { fmtDateTime } from "@/lib/format";
import { reconnectHref } from "@/lib/reconnect";
import type { CheckView } from "@/server/checks/view";
import { makeT, type TFunction } from "@/lib/i18n";

// The result of the automatic data check on a connector card: green "Data verified" with the date,
// or a yellow label with a plain reason and (for owner/admin/editor) a button to reload those days.
export function DataCheck({
  check,
  canManage,
  connectionId,
  providerId,
  companyId,
  tz,
  back,
  bingOAuth,
  t = makeT("en"),
}: {
  check: CheckView | undefined;
  canManage: boolean;
  connectionId: string;
  providerId: string;
  companyId: string;
  tz: string;
  back: string;
  bingOAuth?: boolean;
  /** Translator of the page (English when left out). */
  t?: TFunction;
}) {
  if (!check) return null;
  if (check.status === "ok") {
    return (
      <p className="text-sm text-green-800" data-testid="data-check" data-status="ok" title={t("Last check: {time}", { time: fmtDateTime(check.checked_at, tz) })}>
        <span aria-hidden>✅</span> {t("Data verified")} <span className="text-xs text-gray-500">· {fmtDateTime(check.checked_at, tz)}</span>
      </p>
    );
  }
  const reconnect = check.problem_code === "auth_expired" ? reconnectHref(providerId, companyId, { bingOAuth }) : null;
  return (
    <div className="space-y-1.5" data-testid="data-check" data-status="problem">
      <p className="rounded-lg bg-amber-50 px-2 py-1 text-sm text-amber-900 ring-1 ring-inset ring-amber-600/30">
        <span aria-hidden>⚠️</span> {check.problem_message ? t(check.problem_message) : null}
      </p>
      <p className="text-xs text-gray-500">
        {t("Checked {time}", { time: fmtDateTime(check.checked_at, tz) })}
        {check.auto_reload_at && check.problem_from ? ` · ${t("reloaded automatically once")}` : ""}
      </p>
      {canManage && reconnect && (
        <a href={reconnect} className="relative z-10 inline-flex items-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700 min-h-11">
          {t("Reconnect")}
        </a>
      )}
      {canManage && check.problem_from && check.problem_to && (
        <form action={reloadProblemDaysAction} className="relative z-10">
          <input type="hidden" name="connection_id" value={connectionId} />
          <input type="hidden" name="back" value={back} />
          <button className="min-h-11 inline-flex items-center rounded-xl bg-white px-4 py-2 text-[15px] font-medium text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50" data-testid="reload-days">
            {t("Reload these days")}
          </button>
        </form>
      )}
    </div>
  );
}
