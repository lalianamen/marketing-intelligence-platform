import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig, supabaseOAuthConfigured } from "@/server/config";
import { decryptSecret } from "@/server/crypto";
import { decodeSecret, readerScript } from "@/server/connectors/appDatabase";
import { Button, Card, LinkButton, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { checkAppDbAction, connectSupabaseProjectAction, startAppDbAction } from "../../actions";
import { getT } from "@/server/i18n";
import { Rich } from "@/components/Rich";
import type { TFunction } from "@/lib/i18n";
import { ServiceInfo } from "@/components/ServiceInfo";

// Your app's database (Supabase). Step 1: paste the pooler connection string (it has no
// password). Step 2: run the generated script in Supabase → SQL Editor; it creates a
// login that can only read the schema marketing_intel. Step 3: check.
export default async function AppDatabasePage({ searchParams }: { searchParams: Promise<{ error?: string; connection?: string; grant?: string; auto?: string; missing?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getManageContext("connections");
  const cfg = loadConfig();
  let pending: { id: string; ref: string; script: string } | null = null;
  if (sp.connection && /^[0-9a-f-]{36}$/i.test(sp.connection) && cfg.tokenEncryptionKey) {
    const r = (
      await getPool().query<{ id: string; ciphertext: string }>(
        `select c.id, s.ciphertext from public.company_connections c join public.connection_secrets s on s.connection_id = c.id
          where c.id = $1 and c.company_id = $2 and c.provider_id = 'app_database' and c.status = 'pending_authorization'`,
        [sp.connection, ctx.company.id],
      )
    ).rows[0];
    if (r) {
      const secret = decodeSecret(decryptSecret(r.ciphertext, cfg.tokenEncryptionKey, r.id));
      pending = { id: r.id, ref: secret.target.projectRef, script: readerScript(secret.password) };
    }
  }

  const oauth = supabaseOAuthConfigured(cfg);
  // After t("Connect with Supabase"): the projects to choose from (the grant waits at most 30 minutes).
  const grant =
    sp.grant && /^[0-9a-f-]{36}$/i.test(sp.grant)
      ? (
          await getPool().query<{ id: string; accounts: { id: string; name: string }[] }>(
            `select id, accounts from public.oauth_pending_grants
              where id = $1 and user_id = $2 and company_id = $3 and provider_id = 'app_database' and expires_at > now()`,
            [sp.grant, ctx.userId, ctx.company.id],
          )
        ).rows[0]
      : undefined;
  const auto = Boolean(pending && sp.auto);

  return (
    <div className="max-w-3xl space-y-4">
      <a href="/app/connections/new" className="text-sm text-brand-700 hover:underline">{t("← Add a connector")}</a>
      <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Connect Supabase")}</h1>
      <p className="text-sm text-gray-600">
        <Rich text={t("For apps built on Supabase. The platform gets a login that can **only read** one folder (schema) in your database, `marketing_intel`, and nothing else. It powers the **Funnel**: where people came from, which steps they took and whether they paid.")} />
      </p>
      <ServiceInfo id="app_database" t={t} />
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}

      {grant ? (
        <Card title={t("Choose the project")}>
          <p className="mb-3 text-sm text-gray-600">
            <Rich text={t("In the project you choose, the platform creates the folder `marketing_intel` (if it is not there yet) and a login that can only read it. Then it gives back the access you just allowed — it does not keep it.")} />
          </p>
          <form action={connectSupabaseProjectAction} className="space-y-2 text-sm" data-testid="supabase-projects">
            <input type="hidden" name="grant_id" value={grant.id} />
            {grant.accounts.map((p, i) => (
              <label key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
                <input type="radio" name="project_ref" value={p.id} defaultChecked={i === 0} required />
                <span className="font-medium">{p.name}</span>
                <span className="font-mono text-xs text-gray-500">{p.id}</span>
              </label>
            ))}
            <SubmitButton pendingText={t("Setting up…")}>{t("Connect this project")}</SubmitButton>
          </form>
        </Card>
      ) : auto && pending ? (
        <Card title={t("Almost done")}>
          <p className="text-sm text-gray-700">
            <Rich text={t("The read-only login for project `{ref}` is ready, and the Supabase access was given back.", { ref: pending.ref })} />
          </p>
          {sp.missing && (
            <div className="mt-3">
              <Notice tone="amber">
                <Rich text={t("The folder `marketing_intel` is there, but it does not have what the Funnel reads yet: {missing}. Add those views (see “What must be inside” below), then press Check connection.", { missing: sp.missing.split(",").join(", ") })} />
              </Notice>
            </div>
          )}
          <form action={checkAppDbAction} className="mt-3 text-sm">
            <input type="hidden" name="connection_id" value={pending.id} />
            <SubmitButton pendingText={t("Checking…")}>{t("Check connection")}</SubmitButton>
          </form>
        </Card>
      ) : !pending ? (
        <>
          {oauth && (
            <Card title={t("Connect with one click")}>
              <p className="mb-3 text-sm text-gray-600">
                {t("Sign in to Supabase and choose your project. The platform sets everything up by itself and then gives the access back. No passwords, no scripts.")}
              </p>
              <LinkButton href={`/api/oauth/supabase/start?company=${ctx.company.id}`}>{t("Connect with Supabase")}</LinkButton>
            </Card>
          )}
          {oauth ? (
            <details className="rounded-xl border border-gray-200 bg-white p-5 text-sm" data-testid="appdb-manual">
              <summary className="cursor-pointer font-semibold">{t("Or do it yourself in 3 steps (the platform never gets more than read access)")}</summary>
              <div className="mt-3">
                <ManualStep1 companyId={ctx.company.id} t={t} />
              </div>
            </details>
          ) : (
            <Card title={t("Step 1 of 3 — Your database's address")}>
              <ManualStep1 companyId={ctx.company.id} t={t} />
            </Card>
          )}
        </>
      ) : (
        <>
          <Card title={t("Step 2 of 3 — Run this script once in Supabase")}>
            <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-gray-700">
              <li>
                {t("Open")}{" "}
                <a className="font-medium text-brand-700 underline" href={`https://supabase.com/dashboard/project/${pending.ref}/sql/new`} target="_blank" rel="noopener noreferrer">
                  {t("SQL Editor of project {ref}", { ref: pending.ref })}
                </a>
                .
              </li>
              <li><Rich text={t("Paste the whole script below and click **Run**.")} /></li>
            </ol>
            <textarea readOnly rows={18} value={pending.script} className="block w-full rounded-lg border border-gray-300 bg-gray-50 p-3 font-mono text-xs" data-testid="appdb-script" />
            <p className="mt-2 text-xs text-gray-500">
              <Rich text={t("It creates the login `mi_reader` that can only read `marketing_intel` (read-only, 20-second limit per query). The password inside is the platform's own and is stored encrypted. To cut access at any time run `drop role mi_reader;`")} />
            </p>
          </Card>
          <Card title={t("Step 3 of 3 — Check")}>
            <form action={checkAppDbAction} className="text-sm">
              <input type="hidden" name="connection_id" value={pending.id} />
              <SubmitButton pendingText={t("Checking…")}>{t("Check connection")}</SubmitButton>
            </form>
          </Card>
        </>
      )}

      <details className="rounded-xl border border-gray-200 bg-white p-5 text-sm" data-testid="appdb-guide">
        <summary className="cursor-pointer font-semibold">{t("What must be inside marketing_intel (for developers)")}</summary>
        <div className="mt-3 space-y-2 text-gray-700">
          <p>{t("Views with these columns (names matter, order does not). No names or emails are needed — use ids.")}</p>
          <ul className="list-disc space-y-1 pl-5 font-mono text-xs">
            <li>events(id, at timestamptz, device_id text, person_id uuid, event text, src text, ref_host text, amount numeric, currency text, livemode boolean)</li>
            <li>page_views(id, at timestamptz, device_id text, person_id uuid, path text, ref_host text)</li>
            <li>identities(device_id text, person_id uuid) — {t("which device belongs to which signed-up person")}</li>
            <li>people(person_id uuid, signed_up_at timestamptz, is_tester boolean)</li>
          </ul>
          <p>
            <Rich text={t("`ref_host` is the site the visitor came from (e.g. google.com), `src` your own campaign label. Purchases: event `purchase` with `amount` in normal units (dollars).")} />
          </p>
        </div>
      </details>
    </div>
  );
}

function ManualStep1({ companyId, t }: { companyId: string; t: TFunction }) {
  return (
    <form action={startAppDbAction} className="space-y-3 text-sm" data-testid="appdb-form">
      <input type="hidden" name="company_id" value={companyId} />
      <label className="block">
        <span className="font-medium text-gray-800">{t("Connection string")}</span>
        <textarea
          name="connection_string"
          required
          rows={3}
          placeholder="postgresql://postgres.abcdefghijklmnopqrst:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres"
          className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-xs"
        />
        <span className="mt-1 block text-xs text-gray-500">
          <Rich text={t("In Supabase open your project → **Connect** (top of the page) → **Session pooler** → copy the string. Leave [YOUR-PASSWORD] as it is: the platform never needs your password.")} />
        </span>
      </label>
      <Button>{t("Next")}</Button>
    </form>
  );
}
