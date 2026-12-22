import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n";
import { LANDING, landingLocale } from "@/lib/landing";
import { landingMetadata } from "@/lib/landing/metadata";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

/** Same fields and list lengths, whatever the words. */
const shape = (v: unknown): unknown => (Array.isArray(v) ? v.map(shape) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v);

describe("start page", () => {
  it("names a language only for language addresses", () => {
    expect(landingLocale("/ru")).toBe("ru");
    expect(landingLocale("/ru/")).toBe("ru");
    expect(landingLocale("/")).toBeNull();
    expect(landingLocale("/en")).toBeNull();
    expect(landingLocale("/app/ru")).toBeNull();
  });

  for (const { code } of LOCALES) {
    it(`${code}: page, pictures and search texts are all there`, () => {
      const { path, copy } = LANDING[code];
      expect(shape(copy)).toEqual(shape(LANDING.en.copy));
      expect(copy.flow.returned).toContain("{x}");
      expect(copy.title.length).toBeLessThanOrEqual(65);
      expect(copy.description.length).toBeLessThanOrEqual(170);
      expect(existsSync(`src/app${path === "/" ? "" : path}/page.tsx`)).toBe(true);
      expect(existsSync(`public/landing/dashboard-${code}.webp`)).toBe(true);
      expect(existsSync(`public/landing/share-${code}.png`)).toBe(true);
      const m = landingMetadata(code);
      expect(m.robots).toEqual({ index: true, follow: true });
      expect(m.alternates).toEqual({ canonical: path, languages: { en: "/", ru: "/ru", "x-default": "/" } });
    });
  }

  it("search engines get the public pages only; the app stays hidden", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    expect(urls).toEqual(["/", "/ru", "/privacy", "/terms"]);
    expect(robots().rules).toMatchObject({ disallow: expect.arrayContaining(["/app/", "/api/"]) });
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("robots: { index: false, follow: false }");
  });
});
