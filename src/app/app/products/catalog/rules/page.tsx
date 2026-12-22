import { getCompanyContext } from "@/server/appContext";
import { getT } from "@/server/i18n";
import { RULES } from "@/lib/marketplaceRules";
import { CHANNEL_LABEL, PUBLISH_CHANNELS, type PublishChannel } from "@/lib/publish";
import { Card } from "@/components/ui";
import { ScrollX } from "@/components/ScrollX";
import { ProductsTabs } from "@/components/ProductsTabs";
import { RulesList } from "@/components/MarketplaceRules";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";

// Every marketplace's limits side by side. The same rules are checked before each publish.
export default async function RulesPage() {
  const t = await getT();
  await getCompanyContext("studio");
  const rows: [string, (c: PublishChannel) => string][] = [
    [t("Photos"), (c) => (RULES[c].images.min ? `${RULES[c].images.min}–${RULES[c].images.max}` : t("up to {n}", { n: RULES[c].images.max }))],
    [t("Smallest photo"), (c) => (RULES[c].images.minPx ? `${RULES[c].images.minPx} px` : "—")],
    [t("Best photo size"), (c) => (RULES[c].images.recommendedPx ? `${RULES[c].images.recommendedPx} px` : "—")],
    [t("Largest file"), (c) => (RULES[c].images.maxMB ? `${RULES[c].images.maxMB} MB` : t("set by your WordPress"))],
    [t("Title"), (c) => t("{n} characters", { n: RULES[c].titleMax })],
    [t("Tags"), (c) => (RULES[c].tags ? t("{n} × {len} characters", { n: RULES[c].tags!.max, len: RULES[c].tags!.length }) : "—")],
    [t("Lowest price"), (c) => (RULES[c].priceMin !== undefined ? `$${RULES[c].priceMin!.toFixed(2)}` : "—")],
  ];
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Marketplace rules")}</h1>
        <p className="text-sm text-gray-600">{t("What each marketplace accepts. The platform checks these before publishing and says what to fix.")}</p>
      </div>
      <ProductsTabs active="rules" />
      <PageHelp id="products_rules" t={t} />
      <Card>
        <ScrollX>
          <table className="w-full text-sm" data-testid="rules-table">
            <thead className="text-left text-gray-500">
              <tr>
                <th className="py-2 pr-4" />
                {PUBLISH_CHANNELS.map((c) => (
                  <th key={c} className="py-2 pr-4">{CHANNEL_LABEL[c]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, f]) => (
                <tr key={label} className="border-t border-gray-100">
                  <td className="py-2 pr-4 font-medium text-gray-800">{label}</td>
                  {PUBLISH_CHANNELS.map((c) => (
                    <td key={c} className="py-2 pr-4 tabular-nums">{f(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollX>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        {PUBLISH_CHANNELS.map((c) => (
          <Card key={c} title={CHANNEL_LABEL[c]}>
            <RulesList channel={c} t={t} />
            <a href={RULES[c].source} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm text-brand-700 hover:underline">
              {t("{where}'s own help page", { where: CHANNEL_LABEL[c] })} ↗
            </a>
          </Card>
        ))}
      </div>
    </div>
  );
}
