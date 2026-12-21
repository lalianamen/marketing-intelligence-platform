"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { saveCosts, saveFeeRates } from "@/server/profit";
import { DEFAULT_FEES, parseMoney, type FeeRate } from "@/lib/profit";

// Profit page: the seller's unit costs and marketplace fee rates.

const back = (p: string, q: Record<string, string>) => redirect(`/app/products/profit?${new URLSearchParams({ ...(p ? { p } : {}), ...q })}`);

export async function saveCostsAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("analytics");
  const period = String(form.get("p") ?? "").slice(0, 20);
  const skus = form.getAll("sku").map(String).slice(0, 2000);
  const rows = skus.map((sku, i) => ({
    sku,
    unitCost: parseMoney(String(form.getAll("unit_cost")[i] ?? "")),
    shipCost: parseMoney(String(form.getAll("ship_cost")[i] ?? "")),
  }));
  await saveCosts(getPool(), { companyId: ctx.company.id, workspaceId: ctx.company.workspace_id }, rows);
  back(period, { ok: "Costs saved." });
}

export async function saveFeesAction(form: FormData): Promise<void> {
  const ctx = await getManageContext("analytics");
  const period = String(form.get("p") ?? "").slice(0, 20);
  const rates: Record<string, FeeRate> = {};
  for (const ch of Object.keys(DEFAULT_FEES)) {
    const pct = parseMoney(String(form.get(`pct:${ch}`) ?? ""));
    const per = parseMoney(String(form.get(`per:${ch}`) ?? ""));
    if (pct === null || pct > 100) continue;
    rates[ch] = { pct, perOrder: per !== null && per < 1000 ? per : 0 };
  }
  await saveFeeRates(getPool(), { companyId: ctx.company.id, workspaceId: ctx.company.workspace_id }, rates);
  back(period, { ok: "Fees saved." });
}
