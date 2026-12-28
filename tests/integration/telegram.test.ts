import { afterAll, expect, it, vi } from "vitest";
import { encryptSecret } from "@/server/crypto";
import type { ResultsCache } from "@/server/studio/fileResults";
import { connectBot, disconnectBot, loadPlaceResults, loadTelegram, readBotToken, saveAd, savePlace, searchPlaces } from "@/server/telegram";
import { NO_TERMS } from "@/lib/telegram";
import { cfg as base, createCompany, createVerifiedUser, pool } from "./helpers";

vi.mock("server-only", () => ({}));
const cfg = { ...base, google: { ...base.google, clientId: "c", clientSecret: "s" } };
const key = cfg.tokenEncryptionKey!;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const noCache: ResultsCache = (_k, load) => load();
const TOKEN = `123456789:${"A".repeat(35)}`;
afterAll(() => pool.end());

it("connects the bot, keeps the list, searches and counts visits by place", async () => {
  const u = await createVerifiedUser("tg");
  const company = await createCompany(u, "TG Co");
  const other = await createCompany(u, "Other Co");
  const who = { userId: u.id, company: { id: company, workspace_id: u.workspaceId } };
  let member: unknown = { status: "left" };
  const bot = async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { chat_id?: string };
    if (url.includes("dataforseo")) return json({ status_code: 20000, cost: 0.02, tasks: [{ status_code: 20000, result: [{ items: ["news_la", "la_chat", "gone_chat"].map((n) => ({ type: "organic", url: `https://t.me/${n}`, title: n })) }] }] });
    if (url.endsWith("getMe")) return json({ ok: true, result: { id: 9, username: "my_ads_bot" } });
    if (url.endsWith("getChatMember")) return json({ ok: true, result: member });
    if (url.endsWith("getChatMemberCount")) return json({ ok: true, result: 50 });
    if (body.chat_id === "@gone_chat") return json({ ok: false, description: "Bad Request: chat not found" }, 400);
    const name = body.chat_id!.slice(1);
    return json({ ok: true, result: { id: -5, type: name === "la_chat" ? "supergroup" : "channel", title: name, username: name, description: name === "la_chat" ? "Бесплатные объявления" : "", permissions: { can_send_messages: true } } });
  };

  await expect(connectBot(pool, key, who, TOKEN, "mychannel", bot)).rejects.toThrow(/cannot post/);
  expect(await readBotToken(pool, key, company)).toBeNull();
  member = { status: "administrator", can_post_messages: true };
  await connectBot(pool, key, who, TOKEN, "mychannel", bot);
  expect(await readBotToken(pool, key, company)).toBe(TOKEN);
  expect(await readBotToken(pool, key, other)).toBeNull();
  const stored = await pool.query(`select token_ciphertext from public.telegram_settings where company_id = $1`, [company]);
  expect(stored.rows[0].token_ciphertext).not.toContain("AAAA");

  // A second channel replaces the first as the own one.
  await connectBot(pool, key, who, TOKEN, "newchannel", bot);
  expect((await loadTelegram(pool, company)).places.filter((p) => p.own).map((p) => p.username)).toEqual(["newchannel"]);

  await pool.query(`insert into public.rank_trackers (company_id, workspace_id, enabled, api_login, api_secret_ciphertext) values ($1, $2, false, 'l', $3)`, [company, u.workspaceId, encryptSecret("p", key, `rank-key:${company}`)]);
  const found = await searchPlaces(pool, key, company, { topic: "x", city: "", language: "ru", what: "groups" }, bot);
  expect(found.places.map((p) => p.username)).toEqual(["la_chat"]);
  await expect(searchPlaces(pool, key, other, { topic: "x", city: "", language: "ru", what: "groups" }, bot)).rejects.toThrow(/DataForSEO/);

  // Asking first, a yes later; asking again never takes a yes back.
  const place = { username: "News_LA", title: "News", kind: "channel" as const, members: 5, terms: NO_TERMS };
  await savePlace(pool, who, place, { allowed: false });
  await savePlace(pool, who, { ...place, username: "news_la" }, { allowed: true });
  await savePlace(pool, who, place, { allowed: false });
  const saved = (await loadTelegram(pool, company)).places.filter((p) => p.username.toLowerCase() === "news_la");
  expect(saved.map((p) => p.allowed)).toEqual([true]);

  await saveAd(pool, who, { text: "Ad", link: "licena.us", mediaId: null });
  await disconnectBot(pool, company);
  expect((await loadTelegram(pool, company)).settings).toEqual({ botUsername: null, adText: "Ad", adLink: "licena.us", adMediaId: null });
  expect((await loadTelegram(pool, other)).places).toEqual([]);

  await pool.query(`update public.telegram_places set posted_at = now() where id = $1`, [saved[0]!.id]);
  expect((await loadPlaceResults(pool, cfg, company, { cache: noCache })).byId[saved[0]!.id]).toEqual({ visits: null, sales: null, revenue: null });
  const ga4 = (await pool.query<{ id: string }>(`insert into public.company_connections (workspace_id, company_id, provider_id, mode, status, external_account_id) values ($1, $2, 'ga4', 'live', 'connected', '123') returning id`, [u.workspaceId, company])).rows[0]!.id;
  await pool.query(`insert into public.connection_secrets (connection_id, workspace_id, company_id, ciphertext) values ($1, $2, $3, $4)`, [ga4, u.workspaceId, company, encryptSecret("refresh", key, ga4)]);
  const google = async (url: string) =>
    url.includes("oauth2") ? json({ access_token: "a" }) : json({ rows: [{ dimensionValues: [{ value: `tg-${saved[0]!.id.slice(0, 8)}` }], metricValues: ["12", "3", "2", "98"].map((value) => ({ value })) }], metadata: { currencyCode: "USD" } });
  const r = await loadPlaceResults(pool, cfg, company, { fetch: google, cache: noCache });
  expect(r).toMatchObject({ currency: "USD", from: "ga4", byId: { [saved[0]!.id]: { visits: 12, sales: 2, revenue: 98 } } });
});
