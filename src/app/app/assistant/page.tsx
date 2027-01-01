import { getCompanyContext } from "@/server/appContext";
import { assistantHints } from "@/lib/packs";
import { getPool } from "@/server/db";
import { listAiKeys } from "@/server/assistant/credentials";
import { AI_CONNECT_ORDER, PROVIDERS } from "@/lib/assistant/providers";
import { AssistantChat } from "@/components/AssistantChat";
import { ConnectAi } from "@/components/ConnectAi";
import { Card } from "@/components/ui";
import { getT } from "@/server/i18n";
import { PageHelp } from "@/components/ServiceInfo";

export const dynamic = "force-dynamic";

// Assistant: ask questions about this company's data in plain words. The AI is the person's
// own (their key, their account, their choice of AI and model), connected on "Your AI" (/app/ai):
// every connected AI is one assistant here, all in the same window. The platform gives every AI the
// same read-only data tools, and one that prepares ads (see prepareAds.ts).
export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ ask?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("assistant");
  const keys = await listAiKeys(getPool(), ctx.userId);
  const connected = AI_CONNECT_ORDER.filter((p) => keys.some((k) => k.provider === p));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Assistant")}</h1>
        <p className="text-sm text-gray-600">{t("Ask about your numbers or say what ad you need, in plain words. Your own AI reads all connected sources and prepares the ads.")}</p>
      </div>
      <PageHelp id="assistant" t={t} />

      {connected.length === 0 ? (
        <div className="max-w-3xl">
          <Card title={t("Connect your first AI")}>
            <ConnectAi />
          </Card>
        </div>
      ) : (
        <AssistantChat
          companyId={ctx.company.id}
          companyName={ctx.company.name}
          ads={ctx.access === "manage" && ctx.tabs.includes("studio")}
          ask={typeof sp.ask === "string" ? sp.ask.slice(0, 500) : ""}
          examples={assistantHints(ctx.company.business_type, ctx.company.industry).questions}
          providers={connected.map((p) => {
            const i = PROVIDERS[p];
            return { id: p, label: i.label, kind: i.kind, models: i.models, defaultModel: i.defaultModel, extras: i.extras };
          })}
        />
      )}
    </div>
  );
}
