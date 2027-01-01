import { getAppContext } from "@/server/appContext";
import { getT } from "@/server/i18n";
import { AiCost } from "@/components/AiCost";
import { PriceBadge, ServiceDetails } from "@/components/ServiceInfo";
import { Card, Notice, PageHeader } from "@/components/ui";
import { PROVIDER_IDS, PROVIDERS } from "@/lib/assistant/providers";
import { PRICES_CHECKED, SCREENS, SERVICE_GROUPS, SERVICES, type ScreenId } from "@/lib/help";
import { TABS } from "@/lib/tabs";

// Every service the platform works with, in plain words and with prices, on one page.

const SECTION_HELP: Partial<Record<(typeof TABS)[number]["key"], ScreenId>> = {
  dashboard: "dashboard", analytics: "analytics", funnel: "funnel", leads: "leads", assistant: "assistant", studio: "studio", connections: "connections", access: "access", settings: "settings",
};

export default async function GuidePage() {
  await getAppContext();
  const t = await getT();
  const anchors = [
    { id: "sections", title: t("What is where on the platform") },
    ...SERVICE_GROUPS.map((g, i) => ({ id: `g${i}`, title: t(g.title) })),
    { id: "ai", title: t("AI for the Assistant") },
  ];
  return (
    <div className="space-y-8">
      <PageHeader title={t("Guide and prices")} subtitle={t("Every service you can connect: what it is, why you may need it and what it costs.")} />
      <Notice tone="green">
        {t("You can start for $0: Google Analytics, Search Console, Business Profile and Clarity are free. Add paid services one at a time, when you see what for.")}
      </Notice>
      <p className="text-sm text-gray-600">
        {t("You pay each service directly; the platform adds nothing on top. Prices are for the US, without taxes, read on the services' own sites on {date}. They change, so check the link before you pay.", { date: PRICES_CHECKED })}
      </p>
      <nav aria-label={t("Contents")} className="flex flex-wrap gap-2 text-sm">
        {anchors.map((a) => <a key={a.id} href={`#${a.id}`} className="flex min-h-11 items-center rounded-xl bg-white px-4 font-medium text-brand-700 ring-1 ring-gray-200 hover:bg-brand-50 text-[15px]">{a.title}</a>)}
      </nav>

      <section id="sections" className="scroll-mt-4 space-y-3">
        <h2 className="text-xl font-semibold text-gray-900">{t("What is where on the platform")}</h2>
        <dl className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white px-5 shadow-sm">
          {TABS.map((tab) => (
            <div key={tab.key} className="grid gap-1 py-3 text-sm sm:grid-cols-[12rem_1fr]">
              <dt className="font-semibold text-gray-900">{t(tab.label)}</dt>
              <dd className="text-gray-700">{t(SCREENS[SECTION_HELP[tab.key]!].what)}</dd>
            </div>
          ))}
        </dl>
      </section>

      {SERVICE_GROUPS.map((g, i) => (
        <section key={g.title} id={`g${i}`} className="scroll-mt-4 space-y-3">
          <h2 className="text-xl font-semibold text-gray-900">{t(g.title)}</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {g.ids.map((id) => (
              <Card key={id} title={t(SERVICES[id]!.name)}>
                <div className="-mt-2 mb-3"><PriceBadge id={id} t={t} /></div>
                <ServiceDetails id={id} t={t} />
              </Card>
            ))}
          </div>
        </section>
      ))}

      <section id="ai" className="scroll-mt-4 space-y-3">
        <h2 className="text-xl font-semibold text-gray-900">{t("AI for the Assistant")}</h2>
        <p className="text-sm text-gray-600">{t("One AI is enough to start. You pay for questions, not by the month.")}</p>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {PROVIDER_IDS.map((p) => (
            <Card key={p} title={PROVIDERS[p].label}>
              <p className="mb-3 text-sm text-gray-700">{t(PROVIDERS[p].blurb)}</p>
              <AiCost info={PROVIDERS[p]} t={t} />
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
