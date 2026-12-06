import { reloadProblemDaysAction } from "@/app/app/actions";
import { fmtDateTime } from "@/lib/format";
import { reconnectHref } from "@/lib/reconnect";
import type { CheckView } from "@/server/checks/view";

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
}: {
  check: CheckView | undefined;
  canManage: boolean;
  connectionId: string;
  providerId: string;
  companyId: string;
  tz: string;
  back: string;
  bingOAuth?: boolean;
}) {
  if (!check) return null;
  if (check.status === "ok") {
    return (
      <p className="text-sm text-green-800" data-testid="data-check" data-status="ok" title={`Last check: ${fmtDateTime(check.checked_at, tz)}`}>
        <span aria-hidden>✅</span> Data verified <span className="text-xs text-gray-500">· {fmtDateTime(check.checked_at, tz)}</span>
      </p>
    );
  }
  const reconnect = check.problem_code === "auth_expired" ? reconnectHref(providerId, companyId, { bingOAuth }) : null;
  return (
    <div className="space-y-1.5" data-testid="data-check" data-status="problem">
      <p className="rounded-lg bg-amber-50 px-2 py-1 text-sm text-amber-900 ring-1 ring-inset ring-amber-600/30">
        <span aria-hidden>⚠️</span> {check.problem_message}
      </p>
      <p className="text-xs text-gray-500">
        Checked {fmtDateTime(check.checked_at, tz)}
        {check.auto_reload_at && check.problem_from ? " · reloaded automatically once" : ""}
      </p>
      {canManage && reconnect && (
        <a href={reconnect} className="relative z-10 inline-flex items-center rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
          Reconnect
        </a>
      )}
      {canManage && check.problem_from && check.problem_to && (
        <form action={reloadProblemDaysAction} className="relative z-10">
          <input type="hidden" name="connection_id" value={connectionId} />
          <input type="hidden" name="back" value={back} />
          <button className="inline-flex items-center rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50" data-testid="reload-days">
            Reload these days
          </button>
        </form>
      )}
    </div>
  );
}
