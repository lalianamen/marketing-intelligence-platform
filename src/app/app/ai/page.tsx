import { getAppContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { listAiKeys } from "@/server/assistant/credentials";
import { listSkills } from "@/server/assistant/skills";
import { PROVIDER_IDS, PROVIDERS } from "@/lib/assistant/providers";
import { ConnectAi } from "@/components/ConnectAi";
import { PageHelp } from "@/components/ServiceInfo";
import { Button, Card, LinkButton, Notice } from "@/components/ui";
import { getT } from "@/server/i18n";
import { deleteAiKeyAction } from "./actions";

export const dynamic = "force-dynamic";

// Your AI: the one place where a person connects AIs for the whole platform. Personal, so it needs
// no company and no tab: everybody has their own keys.
export default async function YourAiPage({ searchParams }: { searchParams: Promise<{ removed?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getAppContext();
  const [keys, skills] = await Promise.all([listAiKeys(getPool(), ctx.userId), listSkills(getPool(), ctx.userId)]);
  const skillsOn = skills.filter((s) => s.enabled).length;
  const have = PROVIDER_IDS.filter((p) => keys.some((k) => k.provider === p));
  const chat = ctx.company && ctx.tabs.includes("assistant");

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Your AI")}</h1>
        <p className="mt-1 text-[15px] text-gray-600">{t("Connect it once, and it works everywhere here: answers your questions, writes ads and product texts. Each AI you connect becomes one more assistant.")}</p>
      </div>
      <PageHelp id="ai" t={t} />
      {sp.removed && have.length === keys.length && <Notice tone="blue">{t("The key was removed from the platform.")}</Notice>}

      {have.length > 0 && (
        <Card title={t("Connected: {n}", { n: have.length })} actions={chat ? <LinkButton href="/app/assistant">{t("Open the assistants")}</LinkButton> : undefined}>
          <ul className="divide-y divide-gray-100" data-testid="ai-connected">
            {have.map((p) => (
              <li key={p} className="py-3 first:pt-0 last:pb-0" data-testid={`ai-${p}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[17px] font-semibold text-gray-900">{PROVIDERS[p].label}</p>
                    <p className="text-sm text-green-700">{t("Works, key …{hint}", { hint: keys.find((k) => k.provider === p)!.hint })}</p>
                  </div>
                  <form action={deleteAiKeyAction}>
                    <input type="hidden" name="provider" value={p} />
                    <Button variant="danger">{t("Disconnect")}</Button>
                  </form>
                </div>
                <details className="text-sm">
                  <summary className="flex min-h-11 cursor-pointer items-center font-medium text-brand-700">{t("Replace the key")}</summary>
                  <div className="pb-2 pt-1"><ConnectAi only={p} /></div>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {have.length < PROVIDER_IDS.length && (
        <Card title={have.length ? t("Add another AI") : t("Connect your first AI")}>
          <ConnectAi have={have} />
        </Card>
      )}

      <Card title={t("Set it up for yourself")}>
        <ul className="space-y-4">
          <li className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-60 text-[15px] text-gray-700">{t("Know-how for particular tasks: write your own, or bring them from a repository.")}</p>
            <LinkButton href="/app/ai/skills" variant="secondary">{skillsOn ? t("Skills: {n} on", { n: skillsOn }) : t("Add skills")}</LinkButton>
          </li>
          <li className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-60 text-[15px] text-gray-700">{t("Your goals and how you like answers, search on the internet, your own tools.")}</p>
            <LinkButton href="/app/ai/settings" variant="secondary">{t("AI settings")}</LinkButton>
          </li>
        </ul>
      </Card>
    </div>
  );
}
