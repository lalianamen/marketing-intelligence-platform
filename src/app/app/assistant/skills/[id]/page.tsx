import { notFound } from "next/navigation";
import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { getSkill } from "@/server/assistant/skills";
import { Card } from "@/components/ui";
import { SkillForm } from "@/components/SkillForm";
import { getT } from "@/server/i18n";
import { saveSkillAction } from "../actions";

export const dynamic = "force-dynamic";

// One skill: the person's own can be changed here, one from a repository can be read.
export default async function SkillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getT();
  const ctx = await getCompanyContext("assistant");
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  const s = await getSkill(getPool(), ctx.userId, id);
  if (!s) notFound();
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <a href="/app/assistant/skills" className="text-sm text-brand-700 hover:underline">{t("← All skills")}</a>
        <h1 className="mt-1 break-words text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{s.name}</h1>
        {s.repoId && <p className="text-sm text-gray-600">{s.description}</p>}
      </div>
      {s.repoId ? (
        <Card title={t("What the assistant reads")}>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words font-sans text-sm text-gray-800" data-testid="skill-text">{s.body}</pre>
          {s.files.map((f) => (
            <details key={f.path} className="mt-3 border-t border-gray-100 pt-3 text-sm">
              <summary className="cursor-pointer font-medium text-brand-700">{f.path}</summary>
              <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-gray-800">{f.text}</pre>
            </details>
          ))}
        </Card>
      ) : (
        <Card>
          <SkillForm initial={{ id: s.id, name: s.name, description: s.description, body: s.body }} save={saveSkillAction} />
        </Card>
      )}
    </div>
  );
}
