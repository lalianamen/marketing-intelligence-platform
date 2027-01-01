import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/app" }));
import { menuItems } from "@/components/AppNav";
import { makeT } from "@/lib/i18n";
import { allowedTabs, TAB_KEYS } from "@/lib/tabs";
import { adHref, arrange, connectTask, leadTasks, paymentTask, sourceTask, taskText, weekTask } from "@/lib/today";
import type { WeekAction } from "@/lib/weekly";

const NOW = new Date("2026-12-31T20:00:00Z");
const lead = (o = {}) => ({ id: "l1", name: "Maria", phone: "(818) 555-0143", phoneKey: "+18185550143", email: null, message: "AC is not\ncooling", missed: false, receivedAt: "2026-12-31T17:40:00Z", ...o });
const action = (o: Partial<WeekAction> = {}): WeekAction => ({ title: "Switch off the ad “{name}”?", why: "w", vars: { name: "A" }, button: "Open the ads", href: "/app/search-ads", tab: "studio", ...o });
const ru = makeT("ru");

describe("today: what comes first", () => {
  it("the newest person waiting is called first, the others are one line", () => {
    const [first, rest] = leadTasks([lead(), lead({ id: "l2" }), lead({ id: "l3" })], NOW);
    expect(taskText(first!, ru)).toEqual({ title: "Перезвоните: Maria", why: "AC is not cooling", button: "Позвонить" });
    expect([first!.href, first!.lead]).toEqual(["tel:+18185550143", "l1"]);
    expect(taskText(rest!, ru).title).toBe("Ещё ждут ответа: 2");
  });
  it("an e-mail is answered by e-mail; an old or contactless request only counts", () => {
    expect(leadTasks([lead({ phoneKey: null, phone: null, email: "a@b.co" })], NOW)[0]!.href).toBe("mailto:a%40b.co");
    const old = leadTasks([lead({ receivedAt: "2026-12-01T00:00:00Z" })], NOW);
    expect(old.map((x) => x.href)).toEqual(["/app/leads"]);
    expect(leadTasks([], NOW)).toEqual([]);
  });
  it("words of a stranger are shown as they are, braces included", () => {
    expect(taskText(leadTasks([lead({ name: "{text}", message: "cost {who}?" })], NOW)[0]!, ru).why).toContain("cost ");
  });
  it("tips for a quiet day show only when nothing else waits", () => {
    const tip = weekTask(action({ calm: true }));
    expect(arrange([], [tip])).toEqual({ main: tip, rest: [] });
    const broken = sourceTask({ id: "c", name: "Google Ads" });
    expect(arrange([broken], [tip])).toEqual({ main: broken, rest: [] });
    const advice = weekTask(action());
    expect(arrange([broken], [advice, tip])).toEqual({ main: broken, rest: [advice] });
    expect(arrange([], []).main).toBeNull();
  });
  it("says each thing once", () => {
    const back = weekTask(action({ tab: "leads", href: "/app/leads" }));
    expect(arrange(leadTasks([lead()], NOW), [back]).rest).toEqual([]);
    expect(arrange([connectTask()], [weekTask(action({ tab: "connections" }))]).rest).toEqual([]);
  });
  it("only a real payment problem becomes a task, and every ad has its page", () => {
    expect(paymentTask("meta_ads", "act_1", { state: "unknown" })).toBeNull();
    expect(taskText(paymentTask("meta_ads", "act_1", { state: "payment_stopped" })!, makeT("en")).title).toContain("Meta");
    expect(adHref({ platform: "microsoft_ads", search: true, media_ids: [] })).toBe("/app/search-ads?on=bing");
    expect(adHref({ platform: "meta_ads", search: false, media_ids: ["m"] })).toBe("/app/studio/place?media=m");
  });
});

describe("menu", () => {
  const all = { tabs: [...TAB_KEYS], manage: true, products: false, leads: true };
  const hrefs = (o: Parameters<typeof menuItems>[0]) => {
    const { main, sections } = menuItems(o);
    return [main.map((i) => i.href), sections.flatMap((s) => s.items.map((i) => i.href))];
  };
  it("five main items, everything else one tap away", () => {
    const [main, rest] = hrefs(all);
    expect(main).toEqual(["/app", "/app/ads", "/app/leads", "/app/results", "/app/assistant"]);
    expect(rest).toEqual(["/app/audience", "/app/studio", "/app/search-ads", "/app/telegram", "/app/weekly", "/app/analytics", "/app/funnel", "/app/connections", "/app/ai", "/app/access", "/app/settings"]);
  });
  it("a client sees only the allowed pages and never Today", () => {
    expect(hrefs({ ...all, manage: false, tabs: allowedTabs(null, ["dashboard"]) })).toEqual([["/app/results"], ["/app/weekly"]]);
    expect(hrefs({ ...all, manage: false, tabs: ["leads"] })).toEqual([["/app/leads"], []]);
  });
});
