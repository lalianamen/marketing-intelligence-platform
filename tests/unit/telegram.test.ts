import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { adFor, askAdmin, openWithText, placeName, placeRank, placesFromResults, postWay, readTerms, searchQuery, toHtml, typedPlaces, NO_TERMS } from "@/lib/telegram";
import { touchChannel } from "@/lib/channelMoney";
import { dfsLiveSearch } from "@/server/rank/dataforseo";
import { lookUpPlace, postToChannel } from "@/server/telegram";
import type { StudioMedia } from "@/server/studio/types";

const ID = "1a2b3c4d-0000-4000-8000-000000000000";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe("Telegram: names and search results", () => {
  it("reads public names from links and refuses what is not a group or channel", () => {
    expect(["https://t.me/s/la_russkie/15", "t.me/la_russkie", "@la_russkie", "la_russkie", "https://t.me/la_russkie?before=1"].map(placeName)).toEqual(Array(5).fill("la_russkie"));
    expect(["https://t.me/+AbCdEf", "t.me/joinchat/xyz", "t.me/share/url?url=x", "t.me/addstickers/cats", "helper_bot", "a b", "ab"].map(placeName)).toEqual(Array(7).fill(null));
    expect(typedPlaces("t.me/One1\n@one1, t.me/+secret")).toEqual({ names: ["one1"], bad: ["t.me/+secret"] });
  });
  it("keeps each place once and cleans the titles", () => {
    const r = placesFromResults([
      { url: "https://t.me/s/la_chat", title: "Чат ЛА – Telegram", description: "Объявления" },
      { url: "https://t.me/la_chat/55", title: "Telegram: View @la_chat" },
      { url: "https://t.me/work_usa", title: "Telegram: Contact @work_usa" },
      { url: "https://example.com/t.me/x", title: "x" },
    ]);
    expect(r.map((p) => [p.username, p.title])).toEqual([["la_chat", "Чат ЛА"], ["work_usa", "@work_usa"]]);
    expect(searchQuery("стройка", "", "ru", "groups")).toBe("site:t.me стройка чат объявления");
  });
});

describe("Telegram: what a place says about ads", () => {
  const terms = (s: string) => readTerms(s, "self_name", true);
  it("finds a price only next to words about ads", () => {
    expect(terms("Новости Лос-Анджелеса\nРеклама: $50 за пост\nПисать @boss_la")).toMatchObject({ stance: "paid", prices: ["Реклама: $50 за пост"], contacts: ["boss_la"] });
    expect(terms("Прайс на рекламу:\n1/24 — 3000 руб\n2/48 — 5000 руб")).toMatchObject({ stance: "paid", prices: ["1/24 — 3000 руб", "2/48 — 5000 руб"] });
    expect(terms("Сдаю комнату $900, звоните").stance).toBe("unknown");
    expect(terms("Реклама в канале, 3 разных формата").stance).not.toBe("paid");
  });
  it("tells free, ask and forbidden apart", () => {
    expect(terms("Бесплатные объявления для русских в США").stance).toBe("free");
    expect(terms("Anuncios gratis para latinos").stance).toBe("free");
    expect(terms("Free ads for everyone").stance).toBe("free");
    expect(terms("По рекламе: @ads_man, канал t.me/self_name")).toMatchObject({ stance: "ask", contacts: ["ads_man"] });
    for (const s of ["Реклама запрещена", "Общаемся без рекламы", "No ads, no spam", "Prohibida la publicidad", "Advertising is not allowed"]) expect(terms(s).stance, s).toBe("no");
  });
  it("puts places where one can post now first", () => {
    const p = (kind: "group" | "channel", stance: "free" | "unknown" | "no", canWrite: boolean | null = true) => placeRank({ kind, terms: { ...NO_TERMS, stance, canWrite } });
    expect(p("group", "free")).toBeLessThan(p("group", "unknown"));
    expect(p("group", "unknown")).toBeLessThan(p("channel", "unknown", false));
    expect(p("group", "unknown", false)).toBeLessThan(p("group", "no"));
  });
});

describe("Telegram: the ad for one place", () => {
  it("marks links to the own site, or adds one", () => {
    const tag = "utm_source=telegram&utm_medium=social&utm_content=tg-1a2b3c4d&src=tg-1a2b3c4d";
    expect(adFor("Готовим к экзамену: licena.us/ru.", "licena.us", ID, true)).toBe(`Готовим к экзамену: https://licena.us/ru?${tag}.`);
    expect(adFor("Готовим к экзамену", "https://licena.us", ID, true)).toBe(`Готовим к экзамену\n\nhttps://licena.us/?${tag}`);
    // Mail addresses and other sites stay as they are.
    expect(adFor("a@licena.us, notlicena.us, licena.us.com", "licena.us", ID, false)).toMatch(/^a@licena\.us, notlicena\.us, licena\.us\.com\n\nhttps:\/\/licena\.us\/\?/);
    expect(adFor("Без сайта", "", ID, true)).toBe("Без сайта");
  });
  it("opens the chat with the text; a channel goes through its admin", () => {
    expect(openWithText("la_chat", "Привет & пока")).toBe(`https://t.me/la_chat?text=${encodeURIComponent("Привет & пока")}`);
    expect(postWay({ kind: "group", terms: NO_TERMS })).toBe("group");
    expect(postWay({ kind: "channel", terms: { ...NO_TERMS, contacts: ["boss"] } })).toBe("admin");
    expect(postWay({ kind: "channel", terms: NO_TERMS })).toBe("open");
    expect(askAdmin("Текст", "ЛА")).toMatch(/^Здравствуйте.*«ЛА».*Текст:\n\nТекст$/s);
    expect(askAdmin("", "LA news")).not.toMatch(/Text:/);
  });
  it("counts a buyer who came with the tag as a social network", () => {
    expect(touchChannel({ src: "tg-1a2b3c4d", medium: "social", content: null, clid: null, ref: null })).toBe("Other social networks");
  });
  it("hides the long tagged address under a short link in the own channel", () => {
    expect(toHtml("A < B https://licena.us/ru?utm_content=tg-1a2b3c4d&src=x")).toBe('A &lt; B <a href="https://licena.us/ru?utm_content=tg-1a2b3c4d&amp;src=x">licena.us/ru</a>');
  });
});

describe("Telegram: calls", () => {
  it("looks a place up; people and unknown names are not places", async () => {
    const answers: Record<string, unknown> = { getChat: { id: -1, type: "supergroup", title: "Чат ЛА", username: "la_chat", description: "Объявления бесплатно", permissions: { can_send_messages: true } }, getChatMemberCount: 1200 };
    const f = async (u: string) => json({ ok: true, result: answers[u.split("/").at(-1)!] });
    expect(await lookUpPlace(f, "1:t", "la_chat")).toMatchObject({ kind: "group", members: 1200, terms: { stance: "free", canWrite: true } });
    expect(await lookUpPlace(async () => json({ ok: true, result: { id: 5, type: "private" } }), "1:t", "somebody")).toBeNull();
    expect(await lookUpPlace(async () => json({ ok: false, description: "Bad Request: chat not found" }, 400), "1:t", "nobody")).toBeNull();
    await expect(lookUpPlace(async () => json({ ok: false, description: "Unauthorized" }, 401), "1:secret", "x")).rejects.toThrow(/key/);
  });
  it("posts text or a video, and checks Telegram's limits before sending", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ ok: true, result: { message_id: 7 } }));
    const read = async () => Buffer.from("x");
    expect(await postToChannel("1:t", "mine", "Hi", null, read, f)).toBe("https://t.me/mine/7");
    expect(JSON.parse(String(f.mock.calls[0]![1]!.body))).toEqual({ chat_id: "@mine", text: "Hi", parse_mode: "HTML" });
    const video = { id: "v", kind: "video", mime: "video/mp4", size_bytes: 10, file_name: "a.mp4", width: 720, height: 1280 } as StudioMedia;
    await postToChannel("1:t", "mine", "Hi", video, read, f);
    expect(f.mock.calls[1]![0]).toMatch(/sendVideo$/);
    expect((f.mock.calls[1]![1]!.body as FormData).get("height")).toBe("1280");
    await expect(postToChannel("1:t", "mine", "x".repeat(1025), video, read, f)).rejects.toThrow(/1024/);
    await expect(postToChannel("1:t", "mine", "Hi", { ...video, size_bytes: 60 * 1024 * 1024 }, read, f)).rejects.toThrow(/50 MB/);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("one live search returns results and its price; nothing found is not an error", async () => {
    const key = { login: "l", password: "p" };
    const q = { keyword: "site:t.me x", language: "ru", depth: 20 };
    const ok = async () => json({ status_code: 20000, cost: 0.02, tasks: [{ status_code: 20000, result: [{ items: [{ type: "organic", url: "https://t.me/a_b_c_d" }] }] }] });
    expect(await dfsLiveSearch(key, q, ok)).toMatchObject({ cost: 0.02, items: [{ url: "https://t.me/a_b_c_d" }] });
    expect((await dfsLiveSearch(key, q, async () => json({ status_code: 20000, tasks: [{ status_code: 40102, status_message: "No Search Results." }] }))).items).toEqual([]);
    await expect(dfsLiveSearch(key, q, async () => json({ status_code: 20000, tasks: [{ status_code: 40200, status_message: "Payment Required." }] }))).rejects.toThrow(/Payment/);
  });
});
