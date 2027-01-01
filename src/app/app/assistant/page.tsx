import { getCompanyContext } from "@/server/appContext";
import { assistantHints } from "@/lib/packs";
import { getPool } from "@/server/db";
import { listAiKeys } from "@/server/assistant/credentials";
import { listSkills } from "@/server/assistant/skills";
import { PROVIDER_IDS, PROVIDERS, type ProviderInfo } from "@/lib/assistant/providers";
import { AssistantChat } from "@/components/AssistantChat";
import { Button, Card, Notice } from "@/components/ui";
import { deleteAiKeyAction, saveAiKeyAction } from "./actions";
import { getT } from "@/server/i18n";
import type { TFunction } from "@/lib/i18n";
import { PageHelp } from "@/components/ServiceInfo";
import { AiCost } from "@/components/AiCost";
import { Hint } from "@/components/Hint";

export const dynamic = "force-dynamic";

// Assistant: ask questions about this company's data in plain words. The AI is the person's
// own (their key, their account, their choice of AI and model); several can be connected and
// used in the same window. The platform gives every AI the same read-only data tools, and one that prepares ads (see prepareAds.ts).
export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string; removed?: string; change?: string; ask?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("assistant");
  const [keys, skills] = await Promise.all([listAiKeys(getPool(), ctx.userId), listSkills(getPool(), ctx.userId)]);
  const skillsOn = skills.filter((s) => s.enabled).length;
  const connected = PROVIDER_IDS.filter((p) => keys.some((k) => k.provider === p));
  const showSetup = connected.length === 0 || sp.change === "1";
  const justConnected = PROVIDER_IDS.find((p) => p === sp.connected);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Assistant")}</h1>
          <p className="text-sm text-gray-600">{t("Ask about your numbers or say what ad you need, in plain words. Your own AI reads all connected sources and prepares the ads.")}</p>
        </div>
        {!showSetup && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
            <span data-testid="ai-key-connected">{t("Connected:")} {keys.map((k) => `${PROVIDERS[k.provider].label} (…${k.hint})`).join(", ")}</span>
            <a className="text-brand-700 hover:underline" href="/app/assistant?change=1">{t("Connect or change AI")}</a>
            <a className="text-brand-700 hover:underline" href="/app/assistant/skills" data-testid="skills-link">{skillsOn ? t("Skills: {n} on", { n: skillsOn }) : t("Add skills")}</a>
          </div>
        )}
      </div>
      <PageHelp id="assistant" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {justConnected && <Notice tone="green">{t("{name} is connected. Pick it in the chat and ask your first question.", { name: PROVIDERS[justConnected].label })}</Notice>}
      {sp.removed && <Notice tone="blue">{t("The key was removed from the platform.")}</Notice>}

      {showSetup ? (
        <div className="space-y-6">
          <p className="text-sm text-gray-700">
            {t("Connect the AI you want with your own key: you pay the AI company directly, only for what you ask. You can connect several and switch between them in the chat.")}
            {connected.length > 0 && (
              <>
                {" "}
                <a href="/app/assistant" className="font-medium text-brand-700 hover:underline">{t("Back to the chat")}</a>
              </>
            )}
          </p>
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-semibold">{t("One key for many AIs")} <Hint text={t("A key is a long password for one service. You create it on the AI company's site and paste it here, and the AI starts working in this window.")} /></h2>
            <div className="grid gap-4 lg:grid-cols-2">
              {PROVIDER_IDS.filter((p) => PROVIDERS[p].kind === "aggregator").map((p) => (
                <ProviderCard key={p} info={PROVIDERS[p]} hint={keys.find((k) => k.provider === p)?.hint} t={t} />
              ))}
            </div>
          </section>
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-semibold">{t("Directly from one AI company")} <Hint text={t("You sign up with one AI company and pay it directly. Pick the one you know. You can add others later.")} /></h2>
            <div className="grid gap-4 lg:grid-cols-3">
              {PROVIDER_IDS.filter((p) => PROVIDERS[p].kind === "direct").map((p) => (
                <ProviderCard key={p} info={PROVIDERS[p]} hint={keys.find((k) => k.provider === p)?.hint} t={t} />
              ))}
            </div>
          </section>
          <p className="text-xs text-gray-500">
            {t("Keys are stored encrypted, only for you, and never shown again. Subscriptions such as Claude Pro or ChatGPT Plus cannot be used inside other apps: these companies allow only API keys here.")}
          </p>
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

function ProviderCard({ info, hint, t }: { info: ProviderInfo; hint?: string; t: TFunction }) {
  return (
    <Card title={info.label}>
      <div className="space-y-3 text-sm" data-testid={`provider-${info.id}`}>
        <p className="text-gray-700">{t(info.blurb)}</p>
        <p className="text-xs text-gray-500">{t(info.extras)}</p>
        <AiCost info={info} t={t} />
        {hint && <p className="text-xs font-medium text-green-700">{t("Connected (key …{hint})", { hint })}</p>}
        <ol className="list-decimal space-y-1 pl-5 text-xs text-gray-600">
          <li>
            {t("Open")} <a className="font-medium text-brand-700 underline" href={info.keyUrl} target="_blank" rel="noopener noreferrer">{t("{company} keys page", { company: info.company })}</a>.
          </li>
          {info.steps.map((s) => (
            <li key={s}>{t(s)}</li>
          ))}
          <li>{t("Paste it here.")}</li>
        </ol>
        <form action={saveAiKeyAction} className="flex gap-2" autoComplete="off" data-testid={`ai-key-form-${info.id}`}>
          <input type="hidden" name="provider" value={info.id} />
          <input name="key" type="password" required placeholder={info.keyPlaceholder} className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 font-mono text-xs" />
          <Button>{hint ? t("Replace") : t("Connect")}</Button>
        </form>
        {hint && (
          <form action={deleteAiKeyAction}>
            <input type="hidden" name="provider" value={info.id} />
            <Button variant="danger">{t("Remove key")}</Button>
          </form>
        )}
      </div>
    </Card>
  );
}
