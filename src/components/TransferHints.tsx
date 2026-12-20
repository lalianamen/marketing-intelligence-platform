import { Button, Notice } from "@/components/ui";
import { PROVIDER_LABEL } from "@/server/companyStatus";
import { PLATFORMS, type StudioPlatform } from "@/lib/studio/platforms";
import { dismissTransferHintsAction } from "@/app/app/transfer-actions";
import type { TFunction } from "@/lib/i18n";

export interface TransferHint {
  kind: "connection" | "studio" | "rank";
  ref_id: string;
  provider: string;
  name: string | null;
}

/**
 * After a company was handed over: sign-ins saved before the handover may be the previous manager's
 * own Google, Meta… accounts. They keep working; the new owner reconnects them with their own accounts
 * (or hides the note if they are the business's own accounts already).
 */
export function TransferHints({ companyId, hints, t }: { companyId: string; hints: TransferHint[]; t: TFunction }) {
  if (hints.length === 0) return null;
  const label = (h: TransferHint) =>
    h.kind === "studio" ? (PLATFORMS[h.provider as StudioPlatform]?.label ?? h.provider) : h.kind === "rank" ? t("Google positions (rank checks)") : (PROVIDER_LABEL[h.provider] ?? h.provider);
  const href = (h: TransferHint) => (h.kind === "studio" ? "/app/studio/channels" : h.kind === "rank" ? "/app/rank" : `/app/connections/${h.ref_id}`);
  return (
    <section data-testid="transfer-hints">
      <Notice tone="amber">
        <p className="font-semibold">{t("Reconnect with your own accounts")}</p>
        <p className="mt-1">{t("These were connected before the company was handed over to you, possibly with the previous manager's own accounts. They keep working for now. Open each one and connect it again with your own account (Reconnect), so the data does not depend on someone else.")}</p>
        <ul className="mt-2 space-y-1">
          {hints.map((h) => (
            <li key={`${h.kind}:${h.ref_id}`}>
              <a className="font-medium underline" href={href(h)}>{label(h)}</a>
              {h.kind !== "rank" && h.name && h.name !== h.provider && <span className="text-sm"> · {h.name}</span>}
            </li>
          ))}
        </ul>
        <form action={dismissTransferHintsAction} className="mt-3">
          <input type="hidden" name="company_id" value={companyId} />
          <Button variant="secondary">{t("These are already our own accounts, hide")}</Button>
        </form>
      </Notice>
    </section>
  );
}
