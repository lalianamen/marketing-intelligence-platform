import { expect, it, vi } from "vitest";
import { DEFAULT_AD_OPTIONS } from "@/lib/studio/adOptions";
import { goalFor, isLook, magicOptions, magicPrompt, parseMagic, readMagicOrder } from "@/lib/studio/magic";
import { pictureQuestion } from "@/server/listingAi";

vi.mock("server-only", () => ({}));

const x = { links: ["https://cool.example/", "https://cool.example/repair"], before: ["Tujunga Canyon"], knownCity: (q: string) => q === "Glendale, CA" };
const answer = (o: Record<string, unknown>) => `Here it is:\n${JSON.stringify({ headline: "AC not cooling?", text: "We repair it.\n\n\nCall us.", ...o })}`;

it("keeps only real places, listed pages and allowed values from the AI's answer", () => {
  const d = parseMagic(answer({ places: ["Glendale, CA", "Atlantis, CA", "Nevada", "Tujunga Canyon", "91205"], link: "https://evil.example", button: "BUY", radius: 500, age_min: 5, age_max: 40 }), x)!;
  expect(d).toMatchObject({ places: ["Glendale, CA", "Nevada", "Tujunga Canyon", "91205"], link: "https://cool.example/", button: "LEARN_MORE", radius: 50, ageMin: 18, ageMax: 40, text: "We repair it.\n\nCall us." });
  expect(parseMagic(answer({ link: "https://cool.example/repair" }), x)).toMatchObject({ link: "https://cool.example/repair", places: [], radius: 15, ageMax: 65 });
  expect(parseMagic(answer({ text: "Call 213 555 0100" }), x)).toBeNull();
  expect(parseMagic("no", x)).toBeNull();
});

it("follows Meta's rules for jobs, housing and credit", () => {
  expect(parseMagic(answer({ category: "HOUSING", places: ["91205", "Glendale, CA"], radius: 5, age_min: 30, age_max: 40 }), x)).toMatchObject({ places: ["Glendale, CA"], radius: 15, ageMin: 18, ageMax: 65 });
  const saved = { ...DEFAULT_AD_OPTIONS, excludePlaces: ["Reno"], pixelId: "7", resultPrice: 5 };
  expect(magicOptions(saved, { interests: [], button: "SIGN_UP", category: "HOUSING" })).toMatchObject({ excludePlaces: [], pixelId: "7", resultPrice: null, button: "SIGN_UP" });
});

it("gives each ad account a goal it can work for", () => {
  expect(goalFor("calls", "meta_ads", false)).toEqual({ goal: "calls", fits: true });
  expect(goalFor("calls", "google_ads", false)).toEqual({ goal: "traffic", fits: false });
  expect(goalFor("sales", "meta_ads", true).goal).toBe("conversions");
  expect(goalFor("sales", "meta_ads", false).goal).toBe("traffic");
  expect(goalFor("known", "tiktok_ads", false).goal).toBe("awareness");
});

it("tells the AI whether it sees the file, and sends the picture in each API's form", () => {
  const f = { company: "Cool", industry: "", aim: "calls" as const, wish: "Burbank", fileName: "a.jpg", kind: "image" as const, seen: false, links: [], before: { places: [], radius: null, headlines: [] }, page: null, reader: "Russian" };
  expect(magicPrompt(f)).toContain("You cannot see the picture");
  expect(magicPrompt({ ...f, seen: true, kind: "video" })).toContain("three moments");
  expect(JSON.stringify(pictureQuestion("anthropic", "q", "AAA"))).toContain('"media_type":"image/jpeg"');
  expect(JSON.stringify(pictureQuestion("openai", "q", "AAA"))).toContain("input_image");
  expect(JSON.stringify(pictureQuestion("gemini", "q", "AAA"))).toContain("data:image/jpeg;base64,AAA");
  expect([isLook("data:image/jpeg;base64,AAA="), isLook("https://x"), isLook("data:image/svg+xml;base64,AAA")]).toEqual([true, false, false]);
});

it("needs an aim, a channel and a text to publish", () => {
  const o = { aim: "calls", headline: "H", text: "T", channels: [{ account: "a", budget: "10" }, { account: "a", budget: "20" }] };
  expect(readMagicOrder(o)).toMatchObject({ ok: true, value: { channels: [{ account: "a", budget: "20" }] } });
  for (const bad of [{ ...o, aim: "x" }, { ...o, channels: [] }, { ...o, text: " " }, null]) expect(readMagicOrder(bad).ok).toBe(false);
});
