import type { TFunction } from "@/lib/i18n";
import { AI_PRICES_CHECKED, questionCost, type ProviderInfo } from "@/lib/assistant/providers";

/** "≈ 10¢", or "less than 1¢" for the cheapest models. */
export function centsText(usd: number, t: TFunction): string {
  const cents = usd * 100;
  return cents < 1 ? t("less than 1¢") : t("about {n}¢", { n: Math.round(cents) });
}

/** Next to every AI: who should pick it, how it is paid, and what one question costs with each model. */
export function AiCost({ info, t }: { info: ProviderInfo; t: TFunction }) {
  const priced = info.models.filter((m) => m.price);
  return (
    <div className="space-y-2 rounded-xl bg-gray-50 p-3 text-sm ring-1 ring-gray-200" data-testid={`ai-cost-${info.id}`}>
      <p className="text-gray-700">{t(info.why)}</p>
      <div>
        <p className="font-semibold text-gray-900">{t("What it costs")}</p>
        <p className="text-gray-700">{t(info.cost)}</p>
      </div>
      {priced.length > 0 && (
        <table className="w-full">
          <thead><tr className="text-left text-xs text-gray-500"><th className="font-medium">{t("Model")}</th><th className="text-right font-medium">{t("One question")}</th></tr></thead>
          <tbody>
            {priced.map((m) => (
              <tr key={m.id}><td className="pr-2 text-gray-700">{m.label}</td><td className="whitespace-nowrap text-right font-medium tabular-nums text-gray-900">{centsText(questionCost(m.price!), t)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-xs text-gray-500">
        {priced.length > 0 && <>{t("A rough estimate for a usual question; long talks and discussions of several AIs cost more.")} </>}
        <a href={info.priceUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 underline">{t("On the service's site")} ↗</a> · {t("prices checked {date}", { date: AI_PRICES_CHECKED })}
      </p>
    </div>
  );
}
