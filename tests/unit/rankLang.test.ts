import { describe, expect, it } from "vitest";
import { detectLang, joinLang, splitLang } from "@/lib/rankLang";
import { parseKeywords } from "@/lib/rankPlaces";
import { dfsPostTasks } from "@/server/rank/dataforseo";
import { filterOptions, totalsByPlace } from "@/lib/reachMap";

describe("search language", () => {
  it("guesses the language from the words", () => {
    expect(detectLang("ремонт кондиционеров")).toBe("ru");
    expect(detectLang("reparación de aire acondicionado")).toBe("es");
    expect(detectLang("aire acondicionado cerca")).toBe("es");
    expect(detectLang("los angeles ac repair")).toBe("en");
    expect(detectLang("hvac repair el monte")).toBe("en");
  });

  it("keeps a hand-picked language as a prefix only when the guess differs", () => {
    expect(joinLang("es", "ac repair")).toBe("es: ac repair");
    expect(joinLang("en", "ac repair")).toBe("ac repair");
    expect(joinLang("ru", "ремонт")).toBe("ремонт");
    expect(splitLang("ES: ac repair")).toEqual({ lang: "es", text: "ac repair" });
    expect(parseKeywords("en: ac repair\nes: ac repair\nремонт кондиционеров\nru:")).toEqual(["ac repair", "es: ac repair", "ремонт кондиционеров"]);
  });

  it("asks Google in the search's language", async () => {
    let body: { keyword: string; language_code: string }[] = [];
    const f = (async (_u: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ status_code: 20000, tasks: body.map((_, i) => ({ status_code: 20100, id: `id-${i}`, data: { tag: String(i) } })) }));
    }) as unknown as typeof fetch;
    await dfsPostTasks({ login: "a", password: "b" }, [
      { keyword: "ремонт", language: "ru", lat: 34, lng: -118, depth: 10, tag: "0" },
      { keyword: "ac repair", lat: 34, lng: -118, depth: 10, tag: "1" },
    ], f);
    expect(body.map((b) => b.language_code)).toEqual(["ru", "en"]);
  });

  it("filters the reach map by language", () => {
    const data = {
      places: [{ country: "United States", region: "California", city: "", lat: 36, lng: -119, precision: "region" as const }],
      rows: [
        { p: 0, src: "rank" as const, campaign: "ac repair", m: { rankW: 3, rankN: 1 } },
        { p: 0, src: "rank" as const, campaign: "ремонт кондиционеров", m: { rankW: 9, rankN: 1 } },
      ],
    };
    expect(filterOptions(data as never, {}).langs).toEqual(["en", "ru"]);
    expect(totalsByPlace(data as never, { lang: "ru" }, "rankPos")[0]!.m.rankPos).toBe(9);
  });
});
