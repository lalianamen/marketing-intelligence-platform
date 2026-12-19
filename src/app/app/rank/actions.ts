"use server";

import { redirect } from "next/navigation";
import { getUser } from "@/server/supabase/server";
import { getPool } from "@/server/db";
import { AccessDeniedError } from "@/server/auth/authz";
import { kickJobs } from "@/server/jobs/kick";
import { checkNow, readRankKey, removeRankKey, resolveCity, resolveZip, saveRankKey, saveTracker, zipsWithin } from "@/server/rank/tracker";
import { checkDataForSeoKeys } from "@/server/platformCheck";
import { loadConfig } from "@/server/config";
import { redact } from "@/server/crypto";
import { parseCityLines, parseKeywords, parseZips, RADIUS_MILES, US_BIG_CITIES, US_STATES, US_WHOLE, type RankPlace } from "@/lib/rankPlaces";

// Google position checks: save the settings, or check now. Access (manage) is re-checked on the server.

const go = (q: Record<string, string>) => redirect(`/app/rank?${new URLSearchParams(q)}`);

export async function saveRankAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const companyId = String(form.get("company_id") ?? "");
  const rawMode = String(form.get("mode") ?? "");
  const mode = rawMode === "zips" ? "zips" : "cities";
  const unknown: string[] = [];
  const places: RankPlace[] = [];
  if (rawMode === "states") {
    const picked = new Set(form.getAll("state").map(String));
    places.push(...(picked.size ? US_STATES.filter((s) => picked.has(s.key)) : US_STATES));
  } else if (mode === "cities") {
    const picked = new Set(form.getAll("city").map(String));
    if (form.get("whole_us") === "on") places.push(US_WHOLE);
    places.push(...US_BIG_CITIES.filter((c) => picked.has(c.key)));
    for (const { city, state } of parseCityLines(String(form.get("more_cities") ?? ""))) {
      const p = await resolveCity(city, state);
      if (p) places.push(p);
      else unknown.push(state ? `${city}, ${state}` : city);
    }
  } else {
    // Radius around the business: every ZIP within the chosen miles of its ZIP, nearest first.
    const home = (String(form.get("home_zip") ?? "").match(/\b\d{5}\b/) ?? [])[0];
    const miles = Number(form.get("radius"));
    if (home && (RADIUS_MILES as readonly number[]).includes(miles)) {
      const r = await zipsWithin(home, miles);
      if (r.center) places.push(...r.places);
      else unknown.push(home);
    }
    for (const z of parseZips(String(form.get("zips") ?? ""))) {
      const p = await resolveZip(z);
      if (p) places.push(p);
      else unknown.push(z);
    }
  }
  // No place chosen: the whole country, as one overall US check plus every big US city (points on the map).
  if (places.length === 0 && unknown.length === 0) places.push(US_WHOLE, ...US_BIG_CITIES);
  const uniq = [...new Map(places.map((p) => [p.key, p])).values()].slice(0, 200);
  const savedMode = places.length && places.every((p) => !p.key.startsWith("zip:")) ? "cities" : mode;
  const keywords = parseKeywords(String(form.get("keywords") ?? ""));
  const domain = String(form.get("domain") ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]!.slice(0, 200);
  const depth = [10, 20, 30, 50, 100].includes(Number(form.get("depth"))) ? Number(form.get("depth")) : 30;
  const everyDays = [7, 14, 30].includes(Number(form.get("every_days"))) ? Number(form.get("every_days")) : 7;
  const enabled = form.get("enabled") === "on";
  if (enabled && uniq.length === 0) go({ error: "None of these places were found. Check the spelling: \"Glendale, CA\" or a 5-digit ZIP." });
  if (enabled && (!domain || keywords.length === 0)) {
    go({ error: "Fill in the site and at least one search." });
  }
  try {
    await saveTracker(getPool(), user.id, companyId, { mode: savedMode, places: uniq, keywords, domain, businessName: String(form.get("business_name") ?? "").trim().slice(0, 200), depth, everyDays, enabled });
  } catch (e) {
    if (e instanceof AccessDeniedError) go({ error: "Only the owner or an editor can change this." });
    throw e;
  }
  if (enabled) kickJobs();
  go(unknown.length ? { saved: "1", unknown: unknown.slice(0, 10).join("; ") } : { saved: "1" });
}

export async function checkRankNowAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  try {
    await checkNow(getPool(), user.id, String(form.get("company_id") ?? ""));
  } catch (e) {
    if (e instanceof AccessDeniedError) go({ error: "Only the owner or an editor can change this." });
    throw e;
  }
  kickJobs();
  go({ checking: "1" });
}

/** The company's own DataForSEO account: checked with DataForSEO before it is saved. */
export async function saveRankKeyAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  const companyId = String(form.get("company_id") ?? "");
  const cfg = loadConfig();
  if (!cfg.tokenEncryptionKey) go({ error: "TOKEN_ENCRYPTION_KEY is missing on the server, so keys cannot be stored safely." });
  const db = getPool();
  const login = String(form.get("api_login") ?? "").trim().slice(0, 200);
  let secret = String(form.get("api_password") ?? "").trim();
  if (!login) go({ error: "Paste the API login first." });
  const keepOld = !secret;
  if (keepOld) {
    const saved = await readRankKey(db, cfg.tokenEncryptionKey!, companyId);
    if (!saved) go({ error: "Paste the API password too." });
    secret = saved!.password;
  }
  const check = await checkDataForSeoKeys(login, secret);
  if (!check.ok) go({ error: redact(check.message) });
  try {
    await saveRankKey(db, cfg.tokenEncryptionKey!, user.id, companyId, login, keepOld ? null : secret, check);
  } catch (e) {
    if (e instanceof AccessDeniedError) go({ error: "Only the owner or an editor can change this." });
    throw e;
  }
  kickJobs();
  go({ key: check.message });
}

export async function removeRankKeyAction(form: FormData): Promise<void> {
  const { user } = await getUser();
  if (!user) redirect("/login");
  try {
    await removeRankKey(getPool(), user.id, String(form.get("company_id") ?? ""));
  } catch (e) {
    if (e instanceof AccessDeniedError) go({ error: "Only the owner or an editor can change this." });
    throw e;
  }
  go({ removed: "1" });
}
