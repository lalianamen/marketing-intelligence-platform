"use server";

import { redirect } from "next/navigation";
import { getManageContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { feedToken, rotateFeedToken } from "@/server/feed";

export async function makeFeedAction(): Promise<void> {
  const ctx = await getManageContext("studio");
  await feedToken(getPool(), { companyId: ctx.company.id, workspaceId: ctx.company.workspace_id }, true);
  redirect("/app/products/feed?ok=The+feed+link+is+ready.");
}

export async function rotateFeedAction(_form?: FormData): Promise<void> {
  const ctx = await getManageContext("studio");
  await rotateFeedToken(getPool(), { companyId: ctx.company.id, workspaceId: ctx.company.workspace_id });
  redirect("/app/products/feed?ok=New+link+made.+Paste+it+into+Meta+and+Merchant+Center+again.");
}
