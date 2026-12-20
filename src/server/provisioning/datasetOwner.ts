import type { Queryable } from "../db";
import type { DatasetLabels } from "../warehouse/types";

/**
 * Do the labels on a company's data space name this company? The workspace label is written once,
 * when the data space is created; a company handed over to its business owner keeps its data space,
 * so the label may name a workspace the company was in before (recorded in company_transfers).
 */
export async function datasetBelongsTo(
  db: Queryable,
  labels: Partial<DatasetLabels>,
  company: { id: string; workspace_id: string },
): Promise<boolean> {
  if (labels.mip_company !== company.id) return false;
  if (labels.mip_workspace === company.workspace_id) return true;
  if (!labels.mip_workspace) return false;
  const r = await db.query(
    `select 1 from public.company_transfers where company_id = $1 and from_workspace_id = $2 and accepted_at is not null limit 1`,
    [company.id, labels.mip_workspace],
  );
  return (r.rowCount ?? 0) > 0;
}
