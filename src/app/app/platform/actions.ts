"use server";

import { redirect } from "next/navigation";
import { getAppContext } from "@/server/appContext";
import { getPool } from "@/server/db";
import { loadConfig } from "@/server/config";
import { redact } from "@/server/crypto";
import {
  deletePlatformKey,
  isPlatformAdmin,
  PLATFORM_KEY_PROVIDERS,
  readPlatformKeys,
  recordPlatformCheck,
  savePlatformKey,
  type PlatformKeyProvider,
} from "@/server/platformKeys";
import { checkGoogleClient, checkMetaKeys, checkTikTokAdsKeys, checkTikTokKeys, type CheckResult } from "@/server/platformCheck";

// Platform setup actions: only platform administrators (table platform_admins) may use them.

const go = (q: Record<string, string>, anchor: string) => redirect(`/app/platform?${new URLSearchParams(q)}#${anchor}`);

async function admin(): Promise<string> {
  const ctx = await getAppContext();
  if (!(await isPlatformAdmin(getPool(), ctx.userId))) redirect("/app/companies");
  return ctx.userId;
}

function provider(form: FormData): PlatformKeyProvider {
  const p = String(form.get("provider") ?? "") as PlatformKeyProvider;
  if (!PLATFORM_KEY_PROVIDERS.includes(p)) redirect("/app/platform");
  return p;
}

async function check(p: PlatformKeyProvider, clientId: string, secret: string): Promise<CheckResult> {
  const cfg = loadConfig();
  if (p === "meta") return checkMetaKeys(clientId, secret, cfg.meta.apiVersion);
  if (p === "tiktok") return checkTikTokKeys(clientId, secret);
  return checkTikTokAdsKeys(clientId, secret);
}

/** Save the pasted keys after the platform confirms them. Wrong keys are not saved. */
export async function savePlatformKeyAction(form: FormData): Promise<void> {
  const userId = await admin();
  const p = provider(form);
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) go({ error: "TOKEN_ENCRYPTION_KEY is missing on the server, so keys cannot be stored safely." }, p);
  const db = getPool();
  const clientId = String(form.get("client_id") ?? "").trim();
  let secret = String(form.get("secret") ?? "").trim();
  if (!clientId) go({ error: "Paste the ID first." }, p);
  const keepOld = !secret;
  if (keepOld) {
    const saved = (await readPlatformKeys(db, cfg.tokenEncryptionKey!))[p];
    if (!saved) go({ error: "Paste the secret too." }, p);
    secret = saved!.secret;
  }
  const result = await check(p, clientId, secret);
  if (!result.ok) go({ error: redact(result.message) }, p);
  try {
    await savePlatformKey(db, cfg.tokenEncryptionKey!, p, clientId, keepOld ? null : secret, userId, result);
  } catch (e) {
    go({ error: e instanceof Error ? e.message : "Could not save." }, p);
  }
  go({ ok: result.message }, p);
}

/** Ask the platform again whether the saved keys still work. */
export async function checkPlatformKeyAction(form: FormData): Promise<void> {
  await admin();
  const p = provider(form);
  const cfg = loadConfig();
  const db = getPool();
  const saved = cfg.tokenEncryptionKey ? (await readPlatformKeys(db, cfg.tokenEncryptionKey))[p] : undefined;
  if (!saved) go({ error: "Nothing saved yet." }, p);
  const result = await check(p, saved!.clientId, saved!.secret);
  await recordPlatformCheck(db, p, result);
  go(result.ok ? { ok: result.message } : { error: redact(result.message) }, p);
}

export async function removePlatformKeyAction(form: FormData): Promise<void> {
  await admin();
  const p = provider(form);
  await deletePlatformKey(getPool(), p);
  go({ ok: "The keys were removed. People can no longer connect this platform until new keys are saved." }, p);
}

/** Google's sign-in client lives in the server settings; this only checks it. */
export async function checkGoogleAction(): Promise<void> {
  await admin();
  const cfg = loadConfig();
  if (!cfg.google.clientId || !cfg.google.clientSecret) go({ error: "The Google sign-in client is not in the server settings." }, "google");
  const result = await checkGoogleClient(cfg.google.clientId!, cfg.google.clientSecret!, cfg.studio.googleRedirectUri);
  go(result.ok ? { ok: result.message } : { error: redact(result.message) }, "google");
}

/**
 * Google Ads on/off for the whole platform. Since 2026-09 Google ties Google Ads API access to the
 * Cloud project (no developer token needed), so switching on is a stored flag; an optional legacy
 * developer token can be pasted and is sent as a header (Google ignores it).
 */
export async function switchGoogleAdsAction(form: FormData): Promise<void> {
  const userId = await admin();
  const cfg = loadConfig();
  const db = getPool();
  if (String(form.get("on") ?? "") !== "1") {
    await deletePlatformKey(db, "google_ads");
    go({ ok: "Google Ads is switched off. People can no longer connect Google Ads accounts." }, "google-ads");
  }
  if (!cfg.tokenEncryptionKey) go({ error: "TOKEN_ENCRYPTION_KEY is missing on the server, so keys cannot be stored safely." }, "google-ads");
  if (!cfg.google.clientId || !cfg.google.clientSecret) go({ error: "The Google sign-in client is not in the server settings." }, "google-ads");
  const token = String(form.get("developer_token") ?? "").trim();
  if (token && !/^[A-Za-z0-9_-]{10,60}$/.test(token)) go({ error: "This does not look like a developer token. Leave the field empty: it is not needed." }, "google-ads");
  await savePlatformKey(db, cfg.tokenEncryptionKey!, "google_ads", "enabled", token || "-", userId, { ok: true, message: "Google Ads is switched on." });
  go({ ok: "Google Ads is switched on. Now connect a Google Ads account in a company: Connectors → Add a connector → Google Ads." }, "google-ads");
}
