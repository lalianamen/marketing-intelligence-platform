import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES, dictionaryFor, localeFromAcceptLanguage, makeT, translate } from "@/lib/i18n";

/** English texts passed to t("…"), tk("…") or <T>…</T> anywhere in src/. */
function sourceKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  const call = /(?<![\w.])(?:t|tk)\(\s*("(?:[^"\\]|\\.)*")/g;
  const tag = /<T>([^<{]+)<\/T>/g;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name) && !p.includes(join("lib", "i18n"))) {
        const src = readFileSync(p, "utf8");
        for (const m of src.matchAll(call)) keys.set(JSON.parse(m[1]!) as string, p);
        for (const m of src.matchAll(tag)) keys.set(m[1]!, p);
      }
    }
  };
  walk(join(process.cwd(), "src"));
  return keys;
}

const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe("i18n", () => {
  it("falls back to English and fills placeholders", () => {
    expect(translate("ru", "Not a known text {n}", { n: 3 })).toBe("Not a known text 3");
    expect(makeT("en")("{n} days", { n: 7 })).toBe("7 days");
    expect(makeT("ru")("Save")).not.toBe("Save");
  });

  it("reads the browser language", () => {
    expect(localeFromAcceptLanguage("ru-RU,ru;q=0.9,en;q=0.8")).toBe("ru");
    expect(localeFromAcceptLanguage("de-DE,fr;q=0.9")).toBeNull();
  });

  const keys = sourceKeys();
  for (const { code } of LOCALES) {
    const dict = dictionaryFor(code);
    if (!dict) continue;

    it(`${code}: every text in the app has a translation`, () => {
      const missing = [...keys].filter(([k]) => !(k in dict)).map(([k, file]) => `${k}  (${file})`);
      expect(missing).toEqual([]);
    });

    it(`${code}: translations keep {placeholders} and formatting`, () => {
      const broken = Object.entries(dict).filter(
        ([k, v]) =>
          !v.trim() ||
          placeholders(k).join() !== placeholders(v).join() ||
          k.split("**").length !== v.split("**").length ||
          k.split("`").length !== v.split("`").length,
      );
      expect(broken).toEqual([]);
    });
  }
});
