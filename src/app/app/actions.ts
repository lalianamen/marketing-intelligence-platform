"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { COMPANY_COOKIE } from "@/server/appContext";
import { storeValidatedUpload } from "@/server/ingestion/uploads";
import { AccessDeniedError } from "@/server/auth/authz";
import { CSV_LIMITS } from "@/server/ingestion/csv";
import { BUSINESS_TYPES } from "@/lib/businessTypes";
import { kickJobs } from "@/server/jobs/kick";
import { loadConfig } from "@/server/config";
import { getCompanyAccess } from "@/server/auth/authz";
import { decryptSecret } from "@/server/crypto";
import { withTransaction } from "@/server/db";
import { createLiveConnection, type LiveProvider } from "@/server/oauth/connect";
import type { MetaGrantAccount } from "@/server/oauth/metaGrant";
import { connectMetaAccounts, META_PROVIDERS } from "@/server/oauth/metaConnect";
import { forgetChannelSignIn, hasRunningCampaigns } from "@/server/studio/accounts";
import { afterMetaConnect, META_CONNECT, UUID } from "@/lib/studio/guides";
import { startLoading } from "@/server/studio/dataLink";
import { clearConnectorForReload, deleteConnection, loadConnection, setGa4Groups, updateSchedule } from "@/server/connections/manage";
import { removeGa4Export } from "@/server/ga4export/link";
import { localDate, addDays } from "@/lib/dates";
import { getWarehouse } from "@/server/warehouse";
import type { DiscoveredAccount } from "@/server/connectors/google";

// Server actions. Each action authenticates the user; writes go through
// RLS-checked RPCs (user client) or, for CSV intake, through server-side
// authorization + validation before the privileged insert.

async function requireUser() {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}

function friendly(message: string | undefined): string {
  if (!message) return "Something went wrong. Please try again.";
  if (/rate limit/i.test(message)) return "You are doing that too often. Please wait a little and try again.";
  if (/company limit/i.test(message)) return "This workspace has reached its company limit.";
  if (/invalid timezone/i.test(message)) return "Please choose a valid time zone.";
  if (/invalid business type/i.test(message)) return "Please choose a business type.";
  if (/not found/i.test(message)) return "Not found, or you do not have access.";
  if (/already provisioned/i.test(message)) return "This company's data space is already ready.";
  if (/disconnected/i.test(message)) return "This connection is disconnected.";
  if (/confirmation name/i.test(message)) return "The name you typed does not match the company name. Nothing was deleted.";
  if (/history can be loaded only/i.test(message)) return "History can be loaded only for connected sources.";
  if (/company busy/i.test(message)) return "The company is busy (its data space is being prepared or an import is running). Try again in a minute.";
  return "Something went wrong. Please try again.";
}

export async function createCompanyAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const name = String(form.get("name") ?? "").trim();
  if (!name) redirect("/app/companies/new?error=" + encodeURIComponent("Company name is required."));
  const website = String(form.get("website") ?? "").trim();
  if (website && !/^(https?:\/\/)?[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(website))
    redirect("/app/companies/new?error=" + encodeURIComponent("Website does not look like a web address."));
  const r = await supabase.rpc("create_company", {
    p_workspace_id: String(form.get("workspace_id") ?? ""),
    p_name: name.slice(0, 160),
    p_website: website || null,
    p_industry: String(form.get("industry") ?? "").trim() || null,
    p_country: String(form.get("country") ?? "").trim().toUpperCase().slice(0, 2) || null,
    p_timezone: String(form.get("timezone") ?? "UTC"),
    p_business_type: String(form.get("business_type") ?? "other"),
  });
  if (r.error) redirect("/app/companies/new?error=" + encodeURIComponent(friendly(r.error.message)));
  (await cookies()).set(COMPANY_COOKIE, r.data as string, { httpOnly: true, sameSite: "lax", path: "/" });
  kickJobs();
  redirect(`/app/companies?created=${r.data}`);
}

export async function retryProvisioningAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const r = await supabase.rpc("retry_provisioning", { p_company_id: String(form.get("company_id") ?? "") });
  if (r.error) redirect("/app/companies?error=" + encodeURIComponent(friendly(r.error.message)));
  revalidatePath("/app/companies");
  kickJobs();
  redirect("/app/companies");
}

export async function enableSampleConnectionAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const r = await supabase.rpc("enable_simulated_connection", {
    p_company_id: String(form.get("company_id") ?? ""),
    p_provider_id: String(form.get("provider_id") ?? ""),
  });
  if (r.error) redirect("/app/connections?error=" + encodeURIComponent(friendly(r.error.message)));
  await supabase.rpc("request_sync", { p_connection_id: r.data });
  kickJobs();
  redirect("/app/connections?sample=1");
}

export async function syncNowAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const backRaw = String(form.get("back") ?? "");
  const back = /^\/app\/connections\/[0-9a-f-]{36}$/i.test(backRaw) ? backRaw : "/app/connections";
  const r = await supabase.rpc("request_sync", { p_connection_id: id });
  if (r.error) redirect(`${back}?error=` + encodeURIComponent(friendly(r.error.message)));
  kickJobs();
  redirect(`${back}?queued=1`);
}

export async function disconnectAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const r = await supabase.rpc("disconnect_connection", { p_connection_id: String(form.get("connection_id") ?? "") });
  if (r.error) redirect("/app/connections?error=" + encodeURIComponent(friendly(r.error.message)));
  redirect("/app/connections");
}

export async function renameWorkspaceAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  if (name) await supabase.from("workspaces").update({ name }).eq("id", String(form.get("workspace_id") ?? ""));
  redirect("/app/account?saved=1");
}

export async function updateCompanyAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const id = String(form.get("company_id") ?? "");
  const name = String(form.get("name") ?? "").trim().slice(0, 160);
  const businessType = String(form.get("business_type") ?? "");
  const patch: Record<string, string> = {};
  if (name) patch.name = name;
  if ((BUSINESS_TYPES as readonly string[]).includes(businessType)) patch.business_type = businessType;
  if (Object.keys(patch).length) await supabase.from("companies").update(patch).eq("id", id);
  redirect("/app/settings?saved=1");
}

export interface CsvPreviewState {
  status: "idle" | "invalid" | "ready" | "duplicate";
  uploadId?: string;
  filename?: string;
  errors?: { row: number | null; column: string | null; message: string }[];
  warnings?: { row: number | null; column: string | null; message: string }[];
  summary?: {
    rowCount: number;
    dateFrom: string | null;
    dateTo: string | null;
    sources: string[];
    currencies: string[];
    columnsPresent: string[];
    totals: Record<string, number>;
  };
  preview?: string[][];
  message?: string;
}

export async function uploadCsvAction(_prev: CsvPreviewState, form: FormData): Promise<CsvPreviewState> {
  const { user } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { status: "invalid", message: "Choose a CSV file first." };
  if (file.size > CSV_LIMITS.maxBytes) return { status: "invalid", message: "The file is larger than 5 MB." };
  if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") return { status: "invalid", message: "Only .csv files are supported." };
  const text = await file.text();
  try {
    const res = await storeValidatedUpload(getPool(), { userId: user.id, companyId, filename: file.name, text, byteSize: file.size });
    const preview = text.replace(/^﻿/, "").split(/\r?\n/).slice(0, 11).map((l) => l.split(",").slice(0, 15));
    if (!res.uploadId) {
      return { status: "invalid", filename: file.name, errors: res.validation.errors, warnings: res.validation.warnings, summary: res.validation.summary as CsvPreviewState["summary"], preview };
    }
    return {
      status: res.duplicateOf ? "duplicate" : "ready",
      uploadId: res.uploadId,
      filename: file.name,
      errors: [],
      warnings: res.validation.warnings,
      summary: res.validation.summary as CsvPreviewState["summary"],
      preview,
    };
  } catch (err) {
    if (err instanceof AccessDeniedError) return { status: "invalid", message: "You do not have permission to add data to this company." };
    return { status: "invalid", message: "The file could not be processed." };
  }
}

export async function confirmCsvImportAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const r = await supabase.rpc("queue_csv_import", { p_upload_id: String(form.get("upload_id") ?? "") });
  if (r.error) redirect("/app/connections/csv?error=" + encodeURIComponent(friendly(r.error.message)));
  kickJobs();
  redirect("/app/connections?imported=1");
}

export async function deleteCompanyAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  const r = await supabase.rpc("delete_company", {
    p_company_id: companyId,
    p_confirm_name: String(form.get("confirm_name") ?? "").slice(0, 200),
  });
  if (r.error) redirect("/app/settings?error=" + encodeURIComponent(friendly(r.error.message)));
  const store = await cookies();
  if (store.get(COMPANY_COOKIE)?.value === companyId) store.delete(COMPANY_COOKIE);
  revalidatePath("/app", "layout");
  kickJobs();
  redirect("/app/companies?deleted=1");
}

export async function chooseGoogleAccountsAction(form: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const grantId = String(form.get("grant") ?? "");
  const picked = form.getAll("account").map(String).slice(0, 50);
  const back = (msg: string) => redirect("/app/connections?oauth=" + encodeURIComponent(msg));
  if (!/^[0-9a-f-]{36}$/i.test(grantId)) back("This connection attempt expired. Please try again.");
  if (picked.length === 0) redirect(`/app/connections/choose?${new URLSearchParams({ grant: grantId, error: "1", ...(form.get("media") ? { media: String(form.get("media")) } : {}) })}`);
  const cfg = loadConfig();
  const db = getPool();
  const g = (
    await db.query<{ id: string; workspace_id: string; company_id: string; provider_id: LiveProvider; ciphertext: string; scopes: string[]; accounts: DiscoveredAccount[] }>(
      `delete from public.oauth_pending_grants where id = $1 and user_id = $2 and expires_at > now() returning *`,
      [grantId, user.id],
    )
  ).rows[0];
  if (!g) back("This connection attempt expired. Please try again.");
  const grant = g!;
  if ((await getCompanyAccess(db, user.id, grant.company_id)) !== "manage") back("Not found, or you do not have access.");
  const chosen = grant.accounts.filter((a) => picked.includes(a.id));
  if (chosen.length === 0) back("Please choose at least one account.");
  const refreshToken = decryptSecret(grant.ciphertext, cfg.tokenEncryptionKey!, `pending:${grant.id}`);
  if (grant.provider_id === "meta_ads") {
    const accounts = chosen as MetaGrantAccount[];
    const r = await connectMetaAccounts({
      db, supabase, encryptionKey: cfg.tokenEncryptionKey!, userId: user.id, workspaceId: grant.workspace_id, companyId: grant.company_id, accounts, tokens: refreshToken,
    });
    if (r.connected === 0) redirect(`${META_CONNECT}?error=${encodeURIComponent("The accounts could not be saved. Please try again.")}`);
    kickJobs();
    const media = String(form.get("media") ?? "");
    redirect(afterMetaConnect({ ...r, accounts, offered: grant.accounts as MetaGrantAccount[], media: UUID.test(media) ? media : null }));
  }
  const ids = await withTransaction(async (c) => {
    const out: string[] = [];
    for (const account of chosen) {
      out.push(
        await createLiveConnection(c, {
          workspaceId: grant.workspace_id,
          companyId: grant.company_id,
          userId: user.id,
          provider: grant.provider_id,
          account,
          refreshToken,
          scopes: grant.scopes,
          encryptionKey: cfg.tokenEncryptionKey!,
        }),
      );
    }
    return out;
  }, db);
  // Nothing loads yet: each new connector is set up first (data, period, schedule).
  if (ids.length === 1) redirect(`/app/connections/${ids[0]}?setup=1`);
  redirect(`/app/connections?connected=${encodeURIComponent(chosen.map((a) => a.name).join(", "))}`);
}

export async function clearCompanyDataAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const r = await supabase.rpc("clear_company_data", {
    p_company_id: String(form.get("company_id") ?? ""),
    p_confirm_name: String(form.get("confirm_name") ?? "").slice(0, 200),
  });
  if (r.error) redirect("/app/settings?error=" + encodeURIComponent(friendly(r.error.message)));
  revalidatePath("/app", "layout");
  kickJobs();
  redirect("/app/settings?cleared=1");
}

export async function updateScheduleAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  try {
    await updateSchedule(getPool(), user.id, id, {
      frequency: String(form.get("frequency") ?? ""),
      localTime: String(form.get("local_time") ?? "").slice(0, 5),
    });
  } catch (err) {
    const m = (err as Error).message;
    redirect(`/app/connections/${id}?error=` + encodeURIComponent(/invalid time/.test(m) ? "Please choose a valid time." : friendly(m)));
  }
  redirect(`/app/connections/${id}?saved=1#schedule`);
}

/** Facebook, Instagram, X and Microsoft Ads: reports and posting are one connection, so they end together. */
async function sharedChannelOf(userId: string, connectionId: string): Promise<[companyId: string, platform: string, externalId: string] | null> {
  const c = UUID.test(connectionId) ? await loadConnection(getPool(), userId, connectionId) : null;
  if (!c?.external_account_id || c.access !== "manage" || ![...META_PROVIDERS, "x_twitter", "microsoft_ads"].includes(c.provider_id)) return null;
  if (await hasRunningCampaigns(getPool(), c.company_id, c.provider_id, c.external_account_id)) {
    redirect(`/app/connections/${connectionId}?error=` + encodeURIComponent("Switch off this account's running campaigns first."));
  }
  return [c.company_id, c.provider_id, c.external_account_id];
}

export async function disconnectConnectionAction(form: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const channel = await sharedChannelOf(user.id, id);
  const r = await supabase.rpc("disconnect_connection", { p_connection_id: id });
  if (r.error) redirect(`/app/connections/${id}?error=` + encodeURIComponent(friendly(r.error.message)));
  if (channel) await forgetChannelSignIn(getPool(), ...channel);
  redirect("/app/connections");
}

export async function deleteConnectionAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const cfg = loadConfig();
  let name = "";
  const channel = await sharedChannelOf(user.id, id);
  try {
    // GA4 export: remove the link in GA4 and the exported events before the connector goes.
    const access = await loadConnection(getPool(), user.id, id);
    if (access?.access === "manage" && access.export) await removeGa4Export(getPool(), exportRemovalDeps(cfg), id);
    ({ name } = await deleteConnection(getPool(), (p) => getWarehouse(p, cfg), user.id, id));
    if (channel) await forgetChannelSignIn(getPool(), ...channel);
  } catch (err) {
    const m = (err as Error).message;
    redirect(`/app/connections/${id}?error=` + encodeURIComponent(/busy/.test(m) ? "An update is running right now. Try again in a minute." : friendly(m)));
  }
  revalidatePath("/app", "layout");
  redirect("/app/connections?deleted=" + encodeURIComponent(name));
}

/**
 * Saves the chosen GA4 groups in one go. In setup the choice is only remembered.
 * After the first load a real change deletes all of the connector's data and
 * loads the last 30 days again with the new columns.
 */
export async function saveGa4GroupsAction(form: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const groups = form.getAll("field").map(String);
  const cfg = loadConfig();
  const db = getPool();
  const conn = (await db.query<{ activated_at: Date | null; timezone: string }>(
    `select c.activated_at, co.timezone from public.company_connections c join public.companies co on co.id = c.company_id where c.id = $1`,
    [id],
  )).rows[0];
  const back = (msg: string) => redirect(`/app/connections/${id}?error=` + encodeURIComponent(msg) + "#ga4-reports");
  let changed = false;
  try {
    changed = (await setGa4Groups(db, (p) => getWarehouse(p, cfg), user.id, id, groups)).changed;
  } catch (err) {
    const m = (err as Error).message;
    back(/GA4 allows/.test(m) ? m : friendly(m));
  }
  if (!conn?.activated_at) redirect(`/app/connections/${id}?setup=1&groups_saved=1#ga4-reports`);
  // Clarity cannot give past days: deleting them would lose history for good, so a change applies to new days only.
  const provider = (await db.query<{ provider_id: string }>(`select provider_id from public.company_connections where id = $1`, [id])).rows[0]?.provider_id;
  if (provider === "microsoft_clarity") {
    revalidatePath("/app", "layout");
    redirect(`/app/connections/${id}?groups_saved=1#ga4-reports`);
  }
  if (!changed) redirect(`/app/connections/${id}?groups_unchanged=1#ga4-reports`);
  const yesterday = addDays(localDate(new Date(), conn!.timezone), -1);
  let period: { from: string; to: string };
  try {
    period = await clearConnectorForReload(db, (p) => getWarehouse(p, cfg), user.id, id, yesterday);
  } catch (err) {
    back(/busy/.test((err as Error).message) ? "A load is running right now. Try again in a minute." : friendly((err as Error).message));
  }
  const r = await supabase.rpc("request_history", { p_connection_id: id, p_from: period!.from, p_to: period!.to });
  if (r.error) back(friendly(r.error.message));
  revalidatePath("/app", "layout");
  kickJobs();
  redirect(`/app/connections/${id}?restarted=${r.data}&rfrom=${period!.from}&rto=${period!.to}#history`);
}

export async function requestHistoryAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const from = String(form.get("from") ?? "");
  const to = String(form.get("to") ?? "");
  const r = await supabase.rpc("request_history", { p_connection_id: id, p_from: from, p_to: to });
  if (r.error) {
    const m = r.error.message;
    const msg = /invalid window/.test(m)
      ? "Choose complete past days (up to yesterday), at most 400 days back."
      : /already in progress/.test(m)
        ? "A history load is already running for this connector."
        : friendly(m);
    redirect(`/app/connections/${id}?error=` + encodeURIComponent(msg) + "#history");
  }
  kickJobs();
  redirect(`/app/connections/${id}?history=${r.data}#history`);
}

export async function startLoadingAction(form: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const from = String(form.get("from") ?? "");
  const to = String(form.get("to") ?? "");
  const back = (msg: string) => redirect(`/app/connections/${id}?setup=1&error=` + encodeURIComponent(msg) + "#setup");
  try {
    await updateSchedule(getPool(), user.id, id, {
      frequency: String(form.get("frequency") ?? "daily"),
      localTime: String(form.get("local_time") ?? "06:00").slice(0, 5),
    });
  } catch (err) {
    back(/invalid time/.test((err as Error).message) ? "Please choose a valid time." : friendly((err as Error).message));
  }
  const r = await supabase.rpc("request_history", { p_connection_id: id, p_from: from, p_to: to });
  if (r.error) back(/invalid window/.test(r.error.message) ? "Choose complete past days (up to yesterday), at most 400 days back." : friendly(r.error.message));
  await getPool().query(
    `update public.company_connections set activated_at = coalesce(activated_at, now()), updated_at = now() where id = $1`,
    [id],
  );
  kickJobs();
  redirect(`/app/connections/${id}?started=${r.data}#history`);
}

function exportRemovalDeps(cfg: ReturnType<typeof loadConfig>) {
  return {
    google: { clientId: cfg.google.clientId ?? "", clientSecret: cfg.google.clientSecret ?? "" },
    encryptionKey: cfg.tokenEncryptionKey ?? "",
    deleteExportDataset: async (project: string, dataset: string, location: string) => {
      const wh = await getWarehouse("bigquery", cfg);
      await wh.deleteDataset({ provider: "bigquery", projectId: project, datasetId: dataset, location });
    },
  };
}

/** Turns GA4's BigQuery export off for a connector (the link in GA4 and the exported events are removed). */
export async function turnOffGa4ExportAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const cfg = loadConfig();
  const c = await loadConnection(getPool(), user.id, id);
  if (!c || c.access !== "manage") redirect(`/app/connections/${id}?error=` + encodeURIComponent("Not found, or you do not have access."));
  const r = await removeGa4Export(getPool(), exportRemovalDeps(cfg), id);
  await getPool().query(
    `insert into public.audit_logs (workspace_id, company_id, actor_user_id, action, target_type, target_id)
     values ($1, $2, $3, 'connection.ga4_export_removed', 'connection', $4)`,
    [c!.workspace_id, c!.company_id, user.id, id],
  );
  revalidatePath("/app", "layout");
  redirect(`/app/connections/${id}?export_off=1${r.warning ? "&export_error=" + encodeURIComponent(r.warning) : ""}#full-data`);
}

/** Appearance (light / dark / same as the device), saved for the account and in a cookie for this browser. */
export async function setThemeAction(form: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const theme = String(form.get("theme") ?? "");
  if (!["light", "dark", "system"].includes(theme)) redirect("/app/account?error=" + encodeURIComponent("Unknown theme."));
  await supabase.auth.updateUser({ data: { theme } });
  (await cookies()).set("theme", theme, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
  revalidatePath("/", "layout");
  redirect("/app/account?saved=1#appearance");
}

/** Connects Microsoft Clarity with a project API token (checked with one API request first). */
export async function connectClarityAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");

  const token = String(form.get("token") ?? "").trim();
  const back = (msg: string) => redirect("/app/connections/clarity?error=" + encodeURIComponent(msg));
  if (token.length < 20 || token.length > 4000 || /\s/.test(token)) back("This does not look like a Clarity API token. Copy it again from Clarity → Settings → Data Export.");
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) back("Connections are not configured on this server yet.");
  const access = await getCompanyAccess(db, user.id, companyId);
  if (access !== "manage") back("Not found, or you do not have access.");
  const { fetchClarityInsights } = await import("@/server/connectors/clarity");
  try {
    // Same request shape as Microsoft's example (one breakdown).
    await fetchClarityInsights(fetch, token, ["os"]);
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error(JSON.stringify({ level: "warn", msg: "clarity.connect_check_failed", code, error: String((err as Error).message).slice(0, 300) }));
    back(
      code === "auth_expired"
        ? "Clarity did not accept this token. Check that it was copied completely and belongs to this project."
        : code === "quota_exceeded"
        ? "Clarity's limit of 10 requests a day for this project is used up. Please try again tomorrow."
        : code === "timeout"
        ? "Clarity did not answer in time. Please try again in a minute."
        : `Clarity did not accept the request (${String((err as Error).message).replace(/^clarity: /, "").slice(0, 120)}). Please try again; if it repeats, send this message to support.`,
    );
  }
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [companyId])).rows[0]!.workspace_id;
  // Clarity's key belongs to one project; the project is identified by a fingerprint of the key
  // (no project ID to type). A new key for the same project is connected with "Reconnect".
  const { sha256Hex } = await import("@/server/crypto");
  const projectId = "key-" + sha256Hex(token).slice(0, 12);
  const id = await withTransaction((c) =>
    createLiveConnection(c, {
      workspaceId: ws,
      companyId,
      userId: user.id,
      provider: "microsoft_clarity",
      account: { id: projectId, name: "Microsoft Clarity", group: null },
      refreshToken: token,
      scopes: [],
      encryptionKey: cfg.tokenEncryptionKey!,
      localTime: "00:30",
    }),
  );
  revalidatePath("/app", "layout");
  redirect(`/app/connections/${id}?setup=1`);
}

/**
 * Connects one Yelp business: the business's Yelp API key (Fusion, switched on for Reporting by
 * Yelp) plus its Yelp page link or business ID. Checked with one small report request first.
 */
export async function connectYelpAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  const key = String(form.get("key") ?? "").trim();
  const page = String(form.get("business") ?? "").trim();
  const back = (msg: string) => redirect("/app/connections/yelp?error=" + encodeURIComponent(msg));
  if (key.length < 20 || key.length > 4000 || /\s/.test(key)) back("This does not look like a Yelp API key. Copy it again from yelp.com/developers → Manage App (API Key).");
  const { yelpIdFromInput, lookupYelpBusiness, requestYelpReport } = await import("@/server/connectors/yelp");
  const ref = yelpIdFromInput(page);
  if (!ref) back("Paste the link to your business page on Yelp (it looks like yelp.com/biz/your-business-city) or the Yelp business ID.");
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) back("Connections are not configured on this server yet.");
  if ((await getCompanyAccess(db, user.id, companyId)) !== "manage") back("Not found, or you do not have access.");
  const plain = (code: string | undefined, raw: string) =>
    code === "auth_expired"
      ? "Yelp did not accept this API key. Check that it was copied completely (it is long, about 128 characters)."
      : code === "permission_denied"
      ? "The key works, but Yelp has not switched on Reports (Reporting API) for it yet. Send your Client ID to your Yelp representative and ask them to enable the Reporting API — see the steps on the right."
      : code === "rate_limited"
      ? "Yelp's request limit is reached. Please try again in a few minutes."
      : code === "timeout" || code === "unavailable"
      ? "Yelp did not answer in time. Please try again in a minute."
      : `Yelp did not accept the request (${raw.replace(/^yelp: /, "").slice(0, 140)}).`;
  let business: { id: string; name: string; city: string | null } | null = null;
  try {
    business = await lookupYelpBusiness(fetch, key, ref!);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "invalid_request") back("Yelp found no business with this link or ID. Open your page on yelp.com and copy the link from the address bar.");
    back(plain(code, String((err as Error).message)));
  }
  // A key that may not look businesses up (Reports only) needs the business ID itself (22 characters).
  const businessId = business?.id ?? (/^[A-Za-z0-9_-]{22}$/.test(ref!) ? ref! : null);
  if (!businessId) back("This key cannot look up Yelp pages by link. Paste the Yelp business ID instead (22 letters and digits; your Yelp representative or biz.yelp.com shows it).");
  const yesterday = addDays(localDate(new Date(), "America/Los_Angeles"), -1);
  try {
    await requestYelpReport(fetch, key, businessId!, yesterday, yesterday, ["num_total_page_views"]);
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error(JSON.stringify({ level: "warn", msg: "yelp.connect_check_failed", code, error: String((err as Error).message).slice(0, 300) }));
    back(plain(code, String((err as Error).message)));
  }
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [companyId])).rows[0]!.workspace_id;
  const name = business ? `${business.name}${business.city ? ` (${business.city})` : ""}` : "Yelp business";
  const id = await withTransaction((c) =>
    createLiveConnection(c, {
      workspaceId: ws,
      companyId,
      userId: user.id,
      provider: "yelp_ads",
      account: { id: businessId!, name, group: null },
      refreshToken: key,
      scopes: [],
      encryptionKey: cfg.tokenEncryptionKey!,
      // Yelp publishes a day's numbers about 1 PM Pacific the next day.
      localTime: "14:30",
    }),
  );
  revalidatePath("/app", "layout");
  redirect(`/app/connections/${id}?setup=1`);
}

/** Connects CallRail with the account's API key (checked by listing its accounts and companies first). */
export async function connectCallRailAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  const key = String(form.get("key") ?? "").trim();
  const chosen = String(form.get("target") ?? "").trim();
  const back = (msg: string) => redirect("/app/connections/callrail?error=" + encodeURIComponent(msg));
  if (key.length < 20 || key.length > 200 || /\s/.test(key)) back("This does not look like a CallRail API key. Copy it again from CallRail (your name → Profile → API keys).");
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) back("Connections are not configured on this server yet.");
  if ((await getCompanyAccess(db, user.id, companyId)) !== "manage") back("Not found, or you do not have access.");
  const { listCallRailTargets } = await import("@/server/connectors/callrail");
  let targets: { id: string; name: string }[] = [];
  try {
    targets = await listCallRailTargets(fetch, key);
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error(JSON.stringify({ level: "warn", msg: "callrail.connect_check_failed", code, error: String((err as Error).message).slice(0, 300) }));
    back(code === "auth_expired" || code === "permission_denied"
      ? "CallRail did not accept this API key. Check that it was copied completely and that the key's user can see call data."
      : code === "rate_limited" ? "CallRail's request limit is reached. Please try again in a few minutes." : "CallRail did not answer. Please try again in a minute.");
  }
  if (!targets.length) back("This CallRail key sees no account with call tracking.");
  const target = chosen ? targets.find((x) => x.id === chosen) : targets.length === 1 ? targets[0] : undefined;
  if (!target) {
    // Several companies in CallRail: ask which one belongs to this company (the key is not kept meanwhile).
    redirect("/app/connections/callrail?choose=" + encodeURIComponent(JSON.stringify(targets.slice(0, 50))));
  }
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [companyId])).rows[0]!.workspace_id;
  const id = await withTransaction((c) =>
    createLiveConnection(c, {
      workspaceId: ws,
      companyId,
      userId: user.id,
      provider: "callrail",
      account: { id: target!.id, name: target!.name.slice(0, 150), group: null },
      refreshToken: key,
      scopes: [],
      encryptionKey: cfg.tokenEncryptionKey!,
      localTime: "02:00",
    }),
  );
  revalidatePath("/app", "layout");
  redirect(`/app/connections/${id}?setup=1`);
}

/** Connects Stripe with a restricted read-only key (checked with one small request first). */
export async function connectStripeAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  const key = String(form.get("key") ?? "").trim();
  const back = (msg: string) => redirect("/app/connections/stripe?error=" + encodeURIComponent(msg));
  const { checkStripeKey, stripeKeyProblem } = await import("@/server/connectors/stripe");
  const problem = stripeKeyProblem(key);
  if (problem) back(problem);
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) back("Connections are not configured on this server yet.");
  if ((await getCompanyAccess(db, user.id, companyId)) !== "manage") back("Not found, or you do not have access.");
  let testMode = false;
  try {
    ({ testMode } = await checkStripeKey(fetch, key));
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error(JSON.stringify({ level: "warn", msg: "stripe.connect_check_failed", code, error: String((err as Error).message).slice(0, 200) }));
    back(
      code === "auth_expired"
        ? "Stripe did not accept this key. Check that it was copied completely."
        : code === "permission_denied"
        ? "The key cannot read money movements. In Stripe, edit the key and set Balance to Read."
        : "Could not reach Stripe. Please try again in a minute.",
    );
  }
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [companyId])).rows[0]!.workspace_id;
  const { sha256Hex } = await import("@/server/crypto");
  const id = await withTransaction((c) =>
    createLiveConnection(c, {
      workspaceId: ws,
      companyId,
      userId: user.id,
      provider: "stripe",
      account: { id: "key-" + sha256Hex(key).slice(0, 12), name: testMode ? "Stripe (test mode)" : "Stripe", group: null },
      refreshToken: key,
      scopes: [],
      encryptionKey: cfg.tokenEncryptionKey!,
    }),
  );
  revalidatePath("/app", "layout");
  redirect(`/app/connections/${id}?setup=1`);
}

/** Connects Bing Webmaster Tools with the user's API key (checked by listing the key's verified sites). */
export async function connectBingAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  const key = String(form.get("key") ?? "").trim();
  const wanted = String(form.get("site") ?? "").trim();
  const back = (msg: string) => redirect("/app/connections/bing?error=" + encodeURIComponent(msg));
  const { bingKeyProblem, listBingSites, sameBingSite } = await import("@/server/connectors/bing");
  const problem = bingKeyProblem(key);
  if (problem) back(problem);
  if (wanted.length > 300) back("The site address is too long.");
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) back("Connections are not configured on this server yet.");
  if ((await getCompanyAccess(db, user.id, companyId)) !== "manage") back("Not found, or you do not have access.");
  let sites: string[] = [];
  try {
    sites = await listBingSites(fetch, { key });
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error(JSON.stringify({ level: "warn", msg: "bing.connect_check_failed", code, error: String((err as Error).message).slice(0, 200) }));
    back(
      code === "auth_expired"
        ? "Bing did not accept this key. Check that it was copied completely (and that it was not regenerated since)."
        : code === "timeout"
        ? "Bing did not answer in time. Please try again in a minute."
        : "Could not reach Bing Webmaster Tools. Please try again in a minute.",
    );
  }
  if (sites.length === 0) back("This Bing account has no verified sites yet. Add and verify your site in Bing Webmaster Tools first (you can import it from Google Search Console).");
  let site: string | undefined;
  if (wanted) {
    site = sites.find((s) => sameBingSite(s, wanted));
    if (!site) back(`This key has no verified site “${wanted}”. Its sites: ${sites.slice(0, 10).join(", ")}.`);
  } else if (sites.length === 1) {
    site = sites[0];
  } else {
    back(`This Bing account has several sites. Type the one to connect in “Site”: ${sites.slice(0, 10).join(", ")}.`);
  }
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [companyId])).rows[0]!.workspace_id;
  const id = await withTransaction((c) =>
    createLiveConnection(c, {
      workspaceId: ws,
      companyId,
      userId: user.id,
      provider: "bing_webmaster",
      account: { id: site!, name: site!, group: null },
      refreshToken: key,
      scopes: [],
      encryptionKey: cfg.tokenEncryptionKey!,
    }),
  );
  revalidatePath("/app", "layout");
  redirect(`/app/connections/${id}?setup=1`);
}

// ---------------------------------------------------------------------------
// Users (Account settings → Users): owner/admin invite people to chosen companies.
// ---------------------------------------------------------------------------

async function teamContext() {
  const { user } = await requireUser();
  const { getAppContext } = await import("@/server/appContext");
  const ctx = await getAppContext();
  if (!["owner", "admin"].includes(ctx.workspace.role)) redirect("/app/account?error=" + encodeURIComponent("Only the workspace owner can manage users.") + "#users");
  return { user, workspaceId: ctx.workspace.id };
}
const usersBack = (q: string): never => redirect(`/app/account?${q}#users`);

export async function inviteUserAction(form: FormData): Promise<void> {
  const { user, workspaceId } = await teamContext();
  const { inviteUser, isMemberRole, normalizeEmail } = await import("@/server/team/team");
  const email = normalizeEmail(String(form.get("email") ?? ""));
  const role = String(form.get("role") ?? "");
  const companyIds = form.getAll("company").map(String).filter((s) => /^[0-9a-f-]{36}$/i.test(s));
  if (!email) usersBack("users_error=" + encodeURIComponent("Please enter a valid email address."));
  if (!isMemberRole(role)) usersBack("users_error=" + encodeURIComponent("Choose Viewer or Editor."));
  const rl = await getPool().query<{ ok: boolean }>("select private.rate_limit_hit($1, 30, 3600) as ok", [`invite:${user.id}`]);
  if (!rl.rows[0]?.ok) usersBack("users_error=" + encodeURIComponent("Too many invitations in an hour. Please try again later."));
  const problem = await inviteUser(getPool(), user.id, { workspaceId, email: email!, role: role as "company_viewer", companyIds });
  if (problem) usersBack("users_error=" + encodeURIComponent(problem));
  revalidatePath("/app/account");
  usersBack("invited=" + encodeURIComponent(email!));
}

export async function revokeInvitationAction(form: FormData): Promise<void> {
  const { user, workspaceId } = await teamContext();
  const { revokeInvitation } = await import("@/server/team/team");
  const id = String(form.get("invitation_id") ?? "");
  if (/^[0-9a-f-]{36}$/i.test(id)) await revokeInvitation(getPool(), user.id, workspaceId, id);
  usersBack("users_saved=1");
}

export async function setMemberAccessAction(form: FormData): Promise<void> {
  const { user, workspaceId } = await teamContext();
  const { isMemberRole, setMemberAccess } = await import("@/server/team/team");
  const userId = String(form.get("user_id") ?? "");
  const companyId = String(form.get("company_id") ?? "");
  const role = String(form.get("role") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^[0-9a-f-]{36}$/i.test(companyId)) usersBack("users_error=" + encodeURIComponent("Not found."));
  await setMemberAccess(getPool(), user.id, { workspaceId, userId, companyId, role: role === "remove" ? null : isMemberRole(role) ? role : null });
  usersBack("users_saved=1");
}

export async function removeMemberAction(form: FormData): Promise<void> {
  const { user, workspaceId } = await teamContext();
  const { removeMember } = await import("@/server/team/team");
  const userId = String(form.get("user_id") ?? "");
  if (/^[0-9a-f-]{36}$/i.test(userId)) await removeMember(getPool(), user.id, workspaceId, userId);
  usersBack("users_saved=1");
}

// ---------------------------------------------------------------------------
// Your app's database (Supabase): read-only access to the schema marketing_intel.
// ---------------------------------------------------------------------------

export async function startAppDbAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const companyId = String(form.get("company_id") ?? "");
  const back = (msg: string) => redirect("/app/connections/app-database?error=" + encodeURIComponent(msg));
  const { encodeSecret, newReaderPassword, parseSupabaseConnection } = await import("@/server/connectors/appDatabase");
  const target = parseSupabaseConnection(String(form.get("connection_string") ?? "").slice(0, 600));
  if (typeof target === "string") back(target);
  const db = getPool();
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) back("Connections are not configured on this server yet.");
  if ((await getCompanyAccess(db, user.id, companyId)) !== "manage") back("Not found, or you do not have access.");
  const t = target as Exclude<typeof target, string>;
  const ws = (await db.query<{ workspace_id: string }>(`select workspace_id from public.companies where id = $1`, [companyId])).rows[0]!.workspace_id;
  const id = await withTransaction(async (c) => {
    const connId = await createLiveConnection(c, {
      workspaceId: ws,
      companyId,
      userId: user.id,
      provider: "app_database",
      account: { id: t.projectRef, name: `Supabase project ${t.projectRef}`, group: null },
      refreshToken: encodeSecret({ target: t, password: newReaderPassword() }),
      scopes: [],
      encryptionKey: cfg.tokenEncryptionKey!,
      localTime: "01:15",
    });
    // Not usable until the customer runs the script and the check passes.
    await c.query(`update public.company_connections set status = 'pending_authorization' where id = $1`, [connId]);
    return connId;
  });
  revalidatePath("/app", "layout");
  redirect(`/app/connections/app-database?connection=${id}`);
}

export async function checkAppDbAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const back = (msg: string) => redirect(`/app/connections/app-database?connection=${id}&error=` + encodeURIComponent(msg));
  const db = getPool();
  const cfg = loadConfig();
  const c = await loadConnection(db, user.id, id);
  if (!c || c.access !== "manage" || c.provider_id !== "app_database") redirect("/app/connections?error=" + encodeURIComponent("Not found, or you do not have access."));
  const row = (await db.query<{ ciphertext: string }>(`select ciphertext from public.connection_secrets where connection_id = $1`, [id])).rows[0];
  if (!row || !cfg.tokenEncryptionKey) back("Connect again from the start.");
  const { checkAppDb, decodeSecret } = await import("@/server/connectors/appDatabase");
  const { suggestStages } = await import("@/lib/funnel");
  let found: { events: string[]; people: number };
  try {
    found = await checkAppDb(decodeSecret(decryptSecret(row!.ciphertext, cfg.tokenEncryptionKey!, id)));
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error(JSON.stringify({ level: "warn", msg: "app_db.check_failed", code: e.code, error: String(e.message ?? "").slice(0, 200) }));
    back(
      e.code === "auth_expired"
        ? "The database did not accept the platform's login yet. Run the script in Supabase → SQL Editor (all of it), then check again."
        : e.code === "permission_denied"
        ? "The login works but cannot read marketing_intel. Run the script again (it grants the access)."
        : e.code === "invalid_request" && /missing/.test(String(e.message))
        ? `Your database has no complete marketing_intel views yet (${String(e.message).replace(/^app database: /, "")}). See the guide on this page.`
        : e.code === "unavailable"
        ? "Could not reach the database. Check that you copied the Session pooler string of the right project."
        : "The check failed. Please try again in a minute.",
    );
  }
  const settings = (c!.settings as Record<string, unknown> | null) ?? {};
  await db.query(
    `update public.company_connections set status = 'connected', last_error = null,
            settings = settings || $2::jsonb, updated_at = now() where id = $1`,
    [id, JSON.stringify({ funnel_stages: settings.funnel_stages ?? suggestStages(found!.events) })],
  );
  revalidatePath("/app", "layout");
  redirect(`/app/funnel?connected=1`);
}

export async function saveFunnelStagesAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const c = await loadConnection(getPool(), user.id, id);
  if (!c || c.access !== "manage" || c.provider_id !== "app_database") redirect("/app/funnel?error=" + encodeURIComponent("Only editors can change the stages."));
  const { MAX_STAGES, sanitizeStages } = await import("@/lib/funnel");
  const raw = Array.from({ length: MAX_STAGES }, (_, i) => ({
    label: String(form.get(`label_${i}`) ?? ""),
    events: String(form.get(`events_${i}`) ?? "").split(/[\s,]+/).filter(Boolean),
  })).filter((s) => s.label.trim() && s.events.length);
  if (raw.length < 2) redirect("/app/funnel?error=" + encodeURIComponent("A funnel needs at least two stages, each with a name and an event.") + "#stages");
  await getPool().query(`update public.company_connections set settings = settings || $2::jsonb, updated_at = now() where id = $1`, [
    id,
    JSON.stringify({ funnel_stages: sanitizeStages(raw) }),
  ]);
  redirect("/app/funnel?saved=1");
}

/** "Got it" on "New in your app's data" (owner / admin / editor): clears the list, keeps the snapshot. */
export async function dismissAppDbNewsAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const c = await loadConnection(getPool(), user.id, id);
  if (!c || c.access !== "manage" || c.provider_id !== "app_database") redirect(`/app/connections/${id}?error=` + encodeURIComponent("Not found, or you do not have access."));
  await getPool().query(`update public.company_connections set settings = settings || '{"schema_news": []}'::jsonb, updated_at = now() where id = $1`, [id]);
  revalidatePath("/app", "layout");
  redirect(`/app/connections/${id}`);
}

/** "Reload these days" on a connector whose data check found a problem (owner / admin / editor). */
export async function reloadProblemDaysAction(form: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const id = String(form.get("connection_id") ?? "");
  const backRaw = String(form.get("back") ?? "");
  const back = backRaw === "/app" || backRaw === "/app/connections" || /^\/app\/connections\/[0-9a-f-]{36}$/i.test(backRaw) ? backRaw : `/app/connections/${id}`;
  const db = getPool();
  const c = await loadConnection(db, user.id, id);
  if (!c || c.access !== "manage") redirect(`${back}?error=` + encodeURIComponent("Not found, or you do not have access."));
  const check = (await db.query<{ from: string | null; to: string | null }>(
    `select to_char(problem_from, 'YYYY-MM-DD') as "from", to_char(problem_to, 'YYYY-MM-DD') as "to"
       from public.connection_checks where connection_id = $1 and status = 'problem'`,
    [id],
  )).rows[0];
  if (!check?.from || !check.to) redirect(back);
  const r = await supabase.rpc("request_history", { p_connection_id: id, p_from: check!.from, p_to: check!.to });
  if (r.error) {
    const msg = /already in progress/.test(r.error.message) ? "A reload is already running for this connector." : friendly(r.error.message);
    redirect(`${back}?error=` + encodeURIComponent(msg));
  }
  await db.query(`update public.connection_checks set auto_reload_at = coalesce(auto_reload_at, now()), updated_at = now() where connection_id = $1`, [id]);
  revalidatePath("/app", "layout");
  kickJobs();
  redirect(`${back}?reload=1`);
}

/** "Connect with Supabase": the user picked the project; set up read-only access and revoke the grant. */
export async function connectSupabaseProjectAction(form: FormData): Promise<void> {
  const { user } = await requireUser();
  const { connectSupabaseProject } = await import("@/server/oauth/supabaseConnect");
  const out = await connectSupabaseProject(getPool(), {
    userId: user.id,
    grantId: String(form.get("grant_id") ?? ""),
    projectRef: String(form.get("project_ref") ?? ""),
    cfg: loadConfig(),
  });
  revalidatePath("/app", "layout");
  if (out.kind === "connected") redirect("/app/funnel?connected=1");
  if (out.kind === "error") redirect("/app/connections/app-database?error=" + encodeURIComponent(out.message));
  const base = `/app/connections/app-database?connection=${out.connectionId}&auto=1`;
  if (out.kind === "missing_views") redirect(`${base}&missing=${encodeURIComponent(out.missing.join(","))}`);
  redirect(`${base}&error=${encodeURIComponent(out.message)}`);
}
