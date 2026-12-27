import { Badge } from "./ui";
import { fmtDateTime } from "@/lib/format";
import { makeT, tk, type TFunction } from "@/lib/i18n";

const EN = makeT("en");
import { getT } from "@/server/i18n";

export interface LoadRun {
  status: string;
  attempts: number;
  error_code: string | null;
  run_after: string | Date;
}

const REASON: Record<string, string> = {
  auth_expired: tk("sign-in expired — reconnect"),
  permission_denied: tk("no access to this account"),
  rate_limited: tk("the source's request limit reached"),
  quota_exceeded: tk("the source's quota reached"),
  unavailable: tk("the source is temporarily unavailable"),
  timeout: tk("took too long"),
  incomplete_data: tk("incomplete data from the source"),
  not_configured: tk("not set up"),
  report_pending: tk("the source is still preparing the report"),
};

export function reasonText(code: string | null, t: TFunction = EN): string {
  if (!code) return t("unknown reason");
  if (code.startsWith("warehouse_")) return t("storage error");
  const known = REASON[code];
  return known ? t(known) : code.replace(/_/g, " ");
}

/** What the user sees about a connector's current or last load. */
export function loadState(run: LoadRun | undefined, position: number | undefined, tz: string, t: TFunction = EN) {
  if (!run) return { tone: "gray" as const, text: t("Not loaded yet"), detail: null as string | null };
  if (run.status === "running") return { tone: "blue" as const, text: t("Loading…"), detail: null };
  if (run.status === "queued" && run.error_code === "report_pending") {
    return { tone: "blue" as const, text: t("Waiting for the report"), detail: t("The source is preparing it; next look about {time}", { time: fmtDateTime(new Date(run.run_after).toISOString(), tz) }) };
  }
  if (run.status === "queued" && run.attempts > 0 && run.error_code) {
    return { tone: "amber" as const, text: t("Load failed — retrying"), detail: t("{reason}; next try about {time}", { reason: reasonText(run.error_code, t), time: fmtDateTime(new Date(run.run_after).toISOString(), tz) }) };
  }
  if (run.status === "queued") return { tone: "blue" as const, text: position ? t("In queue · #{n}", { n: position }) : t("In queue"), detail: null };
  if (run.status === "failed" || run.status === "dead") return { tone: "red" as const, text: t("Load failed"), detail: reasonText(run.error_code, t) };
  if (run.status === "succeeded") return { tone: "green" as const, text: t("Up to date"), detail: null };
  return { tone: "gray" as const, text: run.status, detail: null };
}

export async function LoadStatus({ run, position, tz }: { run: LoadRun | undefined; position?: number; tz: string }) {
  const s = loadState(run, position, tz, await getT());
  return (
    <span className="inline-flex flex-col items-end gap-0.5 text-right" data-testid="load-status">
      <Badge tone={s.tone}>{s.text}</Badge>
      {s.detail && <span className="text-xs text-gray-500">{s.detail}</span>}
    </span>
  );
}
