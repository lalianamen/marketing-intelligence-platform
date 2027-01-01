import { redirect } from "next/navigation";
import { getAppContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { openStarts } from "@/server/start/start";
import { getUser } from "@/server/supabase/server";
import { dataSpaceStatus, type DataSpaceStatus } from "@/server/companyStatus";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Badge, Button, EmptyState, LinkButton, Notice } from "@/components/ui";
import { retryProvisioningAction } from "../actions";
import { acceptTransferAction, declineTransferAction } from "../transfer-actions";
import { profileFor } from "@/lib/businessTypes";
import { PACKS, packFor } from "@/lib/packs";
import { getT } from "@/server/i18n";
import { tk } from "@/lib/i18n";

const STATUS: Record<DataSpaceStatus, { tone: "gray" | "blue" | "green" | "red"; text: string; help: string }> = {
  pending: { tone: "gray", text: tk("Preparing"), help: tk("Waiting for the background worker to prepare the data space.") },
  preparing: { tone: "blue", text: tk("Preparing"), help: tk("Creating the company's private data space.") },
  ready: { tone: "green", text: tk("Ready"), help: tk("The data space is ready.") },
  failed: { tone: "red", text: tk("Failed"), help: tk("Preparing the data space failed. You can retry.") },
};

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ error?: string; created?: string; deleted?: string }> }) {
  const sp = await searchParams;
  const t = await getT();
  const ctx = await getAppContext();
  const { supabase } = await getUser();
  const ids = ctx.companies.map((c) => c.id);
  const [statuses, transfers, starts] = await Promise.all([dataSpaceStatus(supabase, ids), supabase.rpc("my_company_transfers", {}), openStarts(getPool(), ids)]);
  const pending = Object.values(statuses).some((s) => s.status === "pending" || s.status === "preparing");
  const canCreate = ["owner", "admin", "member"].includes(ctx.workspace.role);
  // Companies someone is handing over to this person (matched by their verified email).
  const offers = (transfers.data ?? []) as { id: string; company_name: string; from_email: string | null; keep_sender_access: boolean }[];
  // A new owner has nothing to choose from here yet: straight to the launch.
  if (ctx.companies.length === 0 && offers.length === 0 && canCreate && !sp.error && !sp.deleted) redirect("/app/start");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl">{t("Companies")}</h1>
        {canCreate && <LinkButton href="/app/start?new=1">{t("+ Add company")}</LinkButton>}
      </div>
      {sp.error && <Notice tone="red">{t(sp.error)}</Notice>}
      {sp.deleted && <Notice tone="green">{t("Company deleted. Its data space is being removed in the background.")}</Notice>}
      {sp.created && (
        <Notice tone="green">
          {t("Company added. We are preparing its private data space — this page updates automatically.")}
          {statuses[sp.created]?.status === "ready" && (
            <span className="mt-2 block"><a className="font-semibold underline" href={`/app/companies/${encodeURIComponent(sp.created)}/open?to=connections`}>{t("Next: connect the sources this business needs →")}</a></span>
          )}
        </Notice>
      )}
      <AutoRefresh active={pending} />
      {offers.map((o) => (
        <section key={o.id} className="rounded-2xl border-2 border-brand-300 bg-brand-50 p-5" data-testid="transfer-offer">
          <h2 className="text-lg font-semibold text-gray-900">{t("“{name}” is being handed over to you", { name: o.company_name })}</h2>
          <p className="mt-1 text-[15px] text-gray-700">
            {o.from_email ? t("{email} wants you to own this company on the platform.", { email: o.from_email }) : t("Its current manager wants you to own this company on the platform.")}{" "}
            {t("After you accept, it is yours with all its numbers, dashboard, connections and settings.")}{" "}
            {o.keep_sender_access ? t("They stay on as Editor; you can remove them any time in Account settings → Users and access.") : t("They will no longer have access.")}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <form action={acceptTransferAction}>
              <input type="hidden" name="transfer_id" value={o.id} />
              <Button>{t("Accept")}</Button>
            </form>
            <form action={declineTransferAction}>
              <input type="hidden" name="transfer_id" value={o.id} />
              <Button variant="secondary">{t("Decline")}</Button>
            </form>
          </div>
        </section>
      ))}
      {ctx.companies.length === 0 && offers.length > 0 ? null : ctx.companies.length === 0 ? (
        <EmptyState title={t("No companies yet")}>
          {t("Add your first company to start collecting its marketing data. If you manage several businesses, add each one separately — their data is always kept apart.")}
          {canCreate && <div className="mt-4"><LinkButton href="/app/start?new=1">{t("+ Add company")}</LinkButton></div>}
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {PACKS.map((pack) => ({ pack, list: ctx.companies.filter((c) => packFor(c.business_type).id === pack.id) }))
            .filter((g) => g.list.length > 0)
            .map(({ pack, list }) => (
              <section key={pack.id} className="space-y-2" data-testid="pack-group">
                <h2 className="text-[15px] font-semibold text-gray-600">{t(pack.label)} · {list.length}</h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((c) => {
                const s = statuses[c.id]!;
                const meta = STATUS[s.status];
                return (
                  <li key={c.id} className="relative rounded-xl border border-gray-200 bg-white transition hover:border-brand-300 hover:shadow-sm" data-testid="company-row">
                    <a href={`/app/companies/${c.id}/open`} className="block p-4" aria-label={t("Open {name}", { name: c.name })}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-lg font-semibold text-gray-900">{c.name}</p>
                          <p className="text-sm text-gray-500">{t(packFor(c.business_type).label)}{packFor(c.business_type).id !== "other" && ` · ${t(profileFor(c.business_type).label)}`}</p>
                          {c.website && <p className="truncate text-xs text-gray-400">{c.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}</p>}
                        </div>
                        <span className="text-xl text-gray-300" aria-hidden>›</span>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Badge tone={meta.tone} title={t(meta.help)}>{t(meta.text)}</Badge>
                        {s.status === "ready" && s.simulated && (
                          <Badge tone="amber" title={t("Stored in the local simulated warehouse, not in Google BigQuery.")}>{t("Simulated warehouse")}</Badge>
                        )}
                      </div>
                    </a>
                    {starts.has(c.id) && (
                      <a href={`/app/companies/${c.id}/open?to=start`} className="flex min-h-11 items-center border-t border-gray-100 px-4 py-2 text-[15px] font-semibold text-brand-700 hover:underline" data-testid="start-continue">{t("Finish the first ad →")}</a>
                    )}
                    {s.status === "failed" && (
                      <form action={retryProvisioningAction} className="border-t border-gray-100 px-4 py-3">
                        <input type="hidden" name="company_id" value={c.id} />
                        <p className="mb-2 text-xs text-gray-500">{t("Reason code:")} {s.error}</p>
                        <Button variant="secondary">{t("Retry")}</Button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
              </section>
            ))}
        </div>
      )}
    </div>
  );
}
