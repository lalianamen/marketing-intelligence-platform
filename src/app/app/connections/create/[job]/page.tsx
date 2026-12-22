import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadJob } from "@/server/oauth/googleCreateJob";
import { gaSnippet } from "@/server/connectors/googleCreate";
import { Card, LinkButton, Notice } from "@/components/ui";
import { CopyField } from "@/components/CopyField";
import { getT } from "@/server/i18n";

// Where a "create Google service" job stands: Google's terms to accept, the tag to put on the
// site, or done (with the Analytics code for the site and a link to finish the connector setup).
export default async function CreateJobPage({ params }: { params: Promise<{ job: string }> }) {
  const { job: jobId } = await params;
  const t = await getT();
  const ctx = await getManageContext("connections");
  const job = await loadJob(getPool(), jobId, ctx.userId);
  if (!job || job.company_id !== ctx.company.id) redirect("/app/connections?oauth=" + encodeURIComponent("This connection attempt expired. Please try again."));
  const isGa4 = job.provider_id === "ga4";
  const what = isGa4 ? "Google Analytics" : "Google Search Console";
  const r = job.result;
  const run = `/api/google/create/run?job=${job.id}`;

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <a href="/app/connections" className="text-sm text-brand-700 hover:underline">{t("← Connectors")}</a>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{what} · {ctx.company.name}</h1>
        <p className="text-sm text-gray-600">{job.site}</p>
      </div>
      {job.error && <Notice tone={job.status === "failed" ? "red" : "amber"}>{t(job.error)}</Notice>}

      {(job.status === "failed" || job.status === "start") && (
        <Card>
          <LinkButton href={`/app/connections/create?provider=${job.provider_id}`}>{t("Start again")}</LinkButton>
        </Card>
      )}

      {job.status === "tos" && r.tosUrl && (
        <Card title={t("Step 1 of 2: accept Google's terms")}>
          <p className="text-sm text-gray-600">{t("Google asks the account owner to accept its Analytics terms once. Press “I accept” on Google's page; you come back here and the platform finishes by itself.")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <LinkButton href={r.tosUrl}>{t("Open Google's terms")}</LinkButton>
            <LinkButton href={run} variant="secondary">{t("I accepted, continue")}</LinkButton>
          </div>
        </Card>
      )}

      {job.status === "verify" && r.metaTag && (
        <Card title={t("One step left: show Google the site is yours")}>
          <p className="text-sm text-gray-600">{t("Add this line inside <head> of the site's home page (or send it to whoever made the site). Then press “Check”.")}</p>
          <CopyField label={t("Verification tag")} value={r.metaTag} />
          <p className="mt-3 text-xs text-gray-500">{t("Already have Google Analytics or Tag Manager on the site? Press “Check”: Google may confirm it by that code.")}</p>
          <div className="mt-4">
            <LinkButton href={run}>{t("Check")}</LinkButton>
          </div>
        </Card>
      )}

      {job.status === "done" && (
        <>
          <Notice tone="green">
            {isGa4
              ? t("Done: Google Analytics is created and connected to {name}.", { name: ctx.company.name })
              : r.existing
              ? t("This site was already in your Search Console: it is now connected to {name}.", { name: ctx.company.name })
              : t("Done: the site is in Search Console, confirmed and connected to {name}.", { name: ctx.company.name })}
          </Notice>
          {r.note && <Notice tone="amber">{t(r.note)}</Notice>}
          {isGa4 && r.measurementId && (
            <Card title={t("Put this code on the site")}>
              <p className="text-sm text-gray-600">{t("Paste it inside <head> on every page (or send it to whoever made the site). Data starts coming within a day after that.")}</p>
              <CopyField label={t("Measurement ID")} value={r.measurementId} />
              <CopyField label={t("Code for the site")} value={gaSnippet(r.measurementId)} />
              <pre className="mt-2 overflow-x-auto rounded-md bg-gray-100 p-2 text-xs text-gray-800">{gaSnippet(r.measurementId)}</pre>
              <p className="mt-2 text-xs text-gray-500">{t("Site on Wix, Squarespace, WordPress or Shopify? Paste the Measurement ID in its Google Analytics setting instead.")}</p>
            </Card>
          )}
          {!isGa4 && <p className="text-sm text-gray-600">{t("Search Console starts collecting from today; the first numbers appear in 2–3 days.")}</p>}
          {r.connectionId && (
            <Card>
              <LinkButton href={`/app/connections/${r.connectionId}?setup=1`}>{t("Finish connector setup")}</LinkButton>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
