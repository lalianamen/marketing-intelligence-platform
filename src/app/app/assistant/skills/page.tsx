import { getCompanyContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { listSkillRepos, listSkills, type SkillRow } from "@/server/assistant/skills";
import { MAX_ENABLED_SKILLS, READY_SETS, parseRepoAddress, repoUrl } from "@/lib/assistant/skills";
import { Badge, Button, Card, Field, Notice } from "@/components/ui";
import { PageHelp } from "@/components/ServiceInfo";
import { SkillForm } from "@/components/SkillForm";
import { SubmitButton } from "@/components/SubmitButton";
import { getT } from "@/server/i18n";
import { addRepoAction, deleteRepoAction, deleteSkillAction, refreshRepoAction, saveRepoChoiceAction, saveSkillAction, toggleSkillAction } from "./actions";

export const dynamic = "force-dynamic";
// Reading a repository can take a while.
export const maxDuration = 90;

type Query = Partial<Record<"error" | "n" | "done" | "repo" | "total" | "on" | "new" | "changed" | "gone" | "address", string>>;

// Skills of the person's own assistant: kept on the platform, per person, used with any AI.
export default async function SkillsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getCompanyContext("assistant");
  const db = getPool();
  const [skills, repos] = await Promise.all([listSkills(db, ctx.userId), listSkillRepos(db, ctx.userId)]);
  const own = skills.filter((s) => s.repoId === null);
  const on = skills.filter((s) => s.enabled).length;
  const num = (v: string | undefined) => (v && /^\d{1,6}$/.test(v) ? v : "0");
  const added = (address: string) => {
    const a = parseRepoAddress(address);
    return repos.some((r) => a && r.host === a.host && r.repo.toLowerCase() === a.repo.toLowerCase() && r.path === a.path);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <a href="/app/assistant" className="text-sm text-brand-700 hover:underline">{t("← Back to Assistant")}</a>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Skills")}</h1>
        <p className="text-sm text-gray-600">
          {t("Teach your assistant particular tasks. These are only your settings: other people have their own, and they work with any AI you connect.")}
        </p>
      </div>
      <PageHelp id="ai_skills" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error, sp.n ? { n: num(sp.n) } : undefined)}</Notice>}
      {sp.done === "saved" && <Notice tone="green">{t("Saved. It applies from your next question.")}</Notice>}
      {sp.done === "removed" && <Notice tone="blue">{t("Removed.")}</Notice>}
      {sp.done === "added" && (
        <Notice tone="green">
          {t("Skills found: {total}, on: {on}.", { total: num(sp.total), on: num(sp.on) })} {num(sp.on) === "0" ? t("Tick the ones you need below.") : t("You can already ask the assistant.")}
        </Notice>
      )}
      {sp.done === "updated" && (
        <Notice tone="green">
          {num(sp.new) === "0" && num(sp.changed) === "0" && num(sp.gone) === "0"
            ? t("You already have the newest version.")
            : t("Updated. New: {new}, changed: {changed}, removed: {gone}. New ones are off until you tick them.", { new: num(sp.new), changed: num(sp.changed), gone: num(sp.gone) })}
        </Notice>
      )}

      {skills.length > 0 && <p className="text-sm font-medium text-gray-700" data-testid="skills-on">{t("On now: {n} of {max} possible", { n: on, max: MAX_ENABLED_SKILLS })}</p>}

      {own.length > 0 && (
        <Card title={t("Written by me")}>
          <ul className="divide-y divide-gray-100 text-sm" data-testid="own-skills">
            {own.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 basis-60">
                  <a href={`/app/assistant/skills/${s.id}`} className="font-medium text-gray-900 hover:underline">{s.name}</a> {s.enabled ? <Badge tone="green">{t("on")}</Badge> : <Badge>{t("off")}</Badge>}
                  <p className="text-xs text-gray-500">{s.description}</p>
                </div>
                <div className="flex gap-2">
                  <form action={toggleSkillAction}>
                    <input type="hidden" name="id" value={s.id} />
                    <input type="hidden" name="enabled" value={s.enabled ? "0" : "1"} />
                    <Button variant="secondary">{s.enabled ? t("Turn off") : t("Turn on")}</Button>
                  </form>
                  <form action={deleteSkillAction}>
                    <input type="hidden" name="id" value={s.id} />
                    <Button variant="danger">{t("Remove")}</Button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {repos.map((r) => {
        const list = skills.filter((s) => s.repoId === r.id);
        const active = list.filter((s) => s.enabled).length;
        return (
          <Card key={r.id} title={r.path ? `${r.repo} / ${r.path}` : r.repo}>
            <div className="space-y-4 text-sm" data-testid="skill-repo">
              <p className="text-gray-600">
                <a href={repoUrl(r)} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">{r.host === "github" ? "GitHub" : "GitLab"}</a>
                {" · "}{t("on: {on} of {total}", { on: active, total: list.length })}
                {" · "}{t("taken on {date}", { date: r.syncedAt.toISOString().slice(0, 10) })}
                {r.hasToken ? ` · ${t("private, token saved")}` : ""}
              </p>
              {/* A new key after saving, so the ticks always show what is stored. */}
              <form key={list.map((s) => (s.enabled ? 1 : 0)).join("")} action={saveRepoChoiceAction} className="space-y-3">
                <input type="hidden" name="id" value={r.id} />
                <details open={sp.repo === r.id || active === 0 || list.length <= 5}>
                  <summary className="cursor-pointer font-medium text-brand-700">{t("Choose skills")}</summary>
                  <ul className="mt-2 max-h-[32rem] divide-y divide-gray-100 overflow-y-auto rounded-xl border border-gray-200 px-3">
                    {list.map((s) => <Choice key={s.id} s={s} programs={t("Part of it is a program. Programs do not run here, only the text is used.")} read={t("Read")} />)}
                  </ul>
                  <div className="mt-3"><SubmitButton>{t("Save choice")}</SubmitButton></div>
                </details>
              </form>
              {r.connectors.length > 0 && (
                <details>
                  <summary className="cursor-pointer font-medium text-brand-700">{t("This plugin can also work with other services: {n}", { n: r.connectors.length })}</summary>
                  <p className="mt-2 text-xs text-gray-500">{t("The skills work without them. Connect one only if you use it and have its access token.")}</p>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {r.connectors.map((c) => (
                      <li key={c.url}>
                        <a className="inline-block rounded-full bg-brand-50 px-3 py-1.5 text-brand-700 hover:bg-brand-100" href={`/app/assistant/settings?${new URLSearchParams({ c_name: c.name, c_url: c.url }).toString()}#connectors`}>{c.name}</a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-4">
                <form action={refreshRepoAction}>
                  <input type="hidden" name="id" value={r.id} />
                  <SubmitButton variant="secondary" pendingText={t("Reading the repository…")}>{t("Get the newest version")}</SubmitButton>
                </form>
                <form action={deleteRepoAction}>
                  <input type="hidden" name="id" value={r.id} />
                  <SubmitButton variant="secondary">{t("Remove")}</SubmitButton>
                </form>
              </div>
            </div>
          </Card>
        );
      })}

      <Card title={t("Ready sets")}>
        <ul className="divide-y divide-gray-100 text-sm">
          {READY_SETS.map((s) => (
            <li key={s.address} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1 basis-60">
                <span className="font-medium text-gray-900">{t(s.title)}</span>
                <p className="text-xs text-gray-500">{t(s.about)}</p>
              </div>
              {added(s.address) ? (
                <Badge tone="green">{t("added")}</Badge>
              ) : (
                <form action={addRepoAction}>
                  <input type="hidden" name="address" value={s.address} />
                  <SubmitButton pendingText={t("Reading the repository…")}>{t("Add")}</SubmitButton>
                </form>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card title={t("From a repository")}>
        <form action={addRepoAction} className="space-y-4" autoComplete="off" data-testid="repo-form">
          <Field label={t("Link")} name="address" required defaultValue={sp.address} placeholder="https://github.com/…" hint={t("GitHub or GitLab: the whole repository, one folder or one skill. Plugins work too.")} />
          <details className="text-sm">
            <summary className="cursor-pointer text-brand-700">{t("The repository is private")}</summary>
            <div className="mt-3">
              <Field
                label={t("Access token")}
                name="token"
                type="password"
                autoComplete="off"
                hint={t("On GitHub: Settings → Developer settings → Fine-grained tokens, this repository, “Contents: read-only”. Stored encrypted, never shown again.")}
              />
            </div>
          </details>
          <SubmitButton pendingText={t("Reading the repository…")}>{t("Find skills")}</SubmitButton>
          <p className="text-xs text-gray-500">{t("Skills are texts by other people: add only from authors you trust. Their programs never run here, and a text changes only when you press “Get the newest version”.")}</p>
        </form>
      </Card>

      <Card title={t("Write my own")}>
        <SkillForm key={own.length} save={saveSkillAction} />
      </Card>
    </div>
  );
}

function Choice({ s, programs, read }: { s: SkillRow; programs: string; read: string }) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <input id={`s-${s.id}`} type="checkbox" name="on" value={s.id} defaultChecked={s.enabled} className="mt-1 h-4 w-4 shrink-0" />
      <label htmlFor={`s-${s.id}`} className="min-w-0 flex-1 cursor-pointer">
        <span className="font-medium text-gray-900">{s.name}</span>
        <span className="line-clamp-2 text-xs text-gray-500">{s.description}</span>
        {s.hasPrograms && <span className="block text-xs text-amber-800">{programs}</span>}
      </label>
      <a href={`/app/assistant/skills/${s.id}`} className="shrink-0 text-xs text-brand-700 hover:underline">{read}</a>
    </li>
  );
}
