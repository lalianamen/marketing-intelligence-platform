import { fmtDateTime } from "@/lib/format";
import { makeT, type TFunction } from "@/lib/i18n";

// Google gave a sign-in that ends on a known date (its app is still in "Testing"): say so while
// everything still works, instead of letting the connector stop by surprise a week later.
// Facebook sign-ins can end after about 60 days by design: the reminder starts two weeks before.
const META_WARN_DAYS = 14;
// Bing sign-ins stopped after 30 days in practice. The day is an estimate: once it has passed and the
// connector still loads, the sign-in renewed itself and there is nothing to remind about.
const BING_WARN_DAYS = 5;

export function TemporarySignIn({ until, reconnect, tz, provider, now = new Date(), t = makeT("en") }: { until: string | null | undefined; reconnect: string | null; tz: string; provider?: string; now?: Date; t?: TFunction }) {
  if (!until) return null;
  const meta = provider === "meta_ads";
  const bing = provider === "bing_webmaster";
  const daysLeft = (Date.parse(until) - now.getTime()) / 86_400_000;
  if (meta && daysLeft > META_WARN_DAYS) return null;
  if (bing && (daysLeft > BING_WARN_DAYS || daysLeft <= 0)) return null;
  const date = fmtDateTime(until, tz);
  return (
    <div className="mt-2 space-y-1.5" data-testid="temporary-sign-in">
      <p className="rounded-lg bg-amber-50 px-2 py-1 text-sm text-amber-900 ring-1 ring-inset ring-amber-600/30">
        <span aria-hidden>⏳</span> {meta
          ? t("The Facebook sign-in works until {date}. Press Reconnect before then so the numbers keep coming.", { date })
          : bing
            ? t("Bing may end a sign-in after about 30 days: this one could stop around {date}. Press Reconnect before then so the numbers keep coming.", { date })
            : t("Google gave only a temporary sign-in: it stops on {date}. The platform administrator sets the Google app to “In production”; after that press Reconnect once.", { date })}
      </p>
      {reconnect && (
        <a href={reconnect} className="relative z-10 inline-flex items-center rounded-xl bg-brand-600 px-4 py-2 text-[15px] font-semibold text-white hover:bg-brand-700 min-h-11">
          {t("Reconnect")}
        </a>
      )}
    </div>
  );
}
