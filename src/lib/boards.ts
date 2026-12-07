import { FormulaError, parseFormula } from "./formula";

// Analytics boards ("sets"): a board is an ordered list of blocks. Standard boards come from
// the templates below and can be kept, edited or deleted (and restored); users add their own.
// Blocks are stored as JSON and always cleaned with sanitizeBlocks before use.

export type ChartKind = "number" | "line" | "bar" | "table";
export type Grain = "day" | "week" | "month";

export interface BlockSeries {
  /** A metric id from the catalog or a formula over metric ids. */
  expr: string;
  /** Optional own name (shown instead of the metric's). */
  label?: string;
}

export interface Block {
  id: string;
  type: "metric" | "overview";
  title: string;
  series: BlockSeries[];
  chart: ChartKind;
  grain: Grain;
  /** Show the change against the previous period of the same length. */
  compare: boolean;
  width: "half" | "full";
}

export interface BoardTemplate {
  key: string;
  name: string;
  blocks: Omit<Block, "id">[];
}

export const MAX_BLOCKS = 30;
export const MAX_SERIES = 6;
export const MAX_BOARDS = 30;

const CHARTS: ChartKind[] = ["number", "line", "bar", "table"];
const GRAINS: Grain[] = ["day", "week", "month"];

function m(title: string, exprs: string[], chart: ChartKind, extra: Partial<Block> = {}): Omit<Block, "id"> {
  return { type: "metric", title, series: exprs.map((expr) => ({ expr })), chart, grain: "day", compare: chart === "number", width: chart === "number" ? "half" : "full", ...extra };
}

/** Standard boards. Blocks whose metrics are not connected are hidden when shown, not deleted. */
export const BOARD_TEMPLATES: BoardTemplate[] = [
  {
    key: "overview",
    name: "Overview",
    blocks: [
      { type: "overview", title: "Summary", series: [], chart: "number", grain: "day", compare: true, width: "full" },
      m("Visits", ["ga4.sessions"], "number"),
      m("Money received", ["stripe.revenue"], "number"),
      m("Visits per day", ["ga4.sessions"], "line"),
      m("Search clicks: Google and Bing", ["gsc.clicks", "bing.clicks"], "line"),
    ],
  },
  {
    key: "search",
    name: "Search (Google + Bing)",
    blocks: [
      m("All search clicks", ["x.search_clicks"], "number"),
      m("Google click-through rate", ["gsc.ctr"], "number"),
      m("Clicks per day", ["gsc.clicks", "bing.clicks"], "line"),
      m("Impressions per week", ["gsc.impressions", "bing.impressions"], "line", { grain: "week" }),
      m("Google vs Bing", ["gsc.clicks", "bing.clicks"], "bar"),
    ],
  },
  {
    key: "sales",
    name: "Sales",
    blocks: [
      m("Money received", ["stripe.revenue"], "number"),
      m("Revenue per visit", ["x.revenue_per_visit"], "number"),
      m("Money received per week", ["stripe.revenue"], "bar", { grain: "week" }),
      m("Revenue: Stripe vs GA4", ["stripe.revenue", "ga4.revenue"], "table", { grain: "week" }),
    ],
  },
  {
    key: "funnel",
    name: "Sign-ups and purchases",
    blocks: [
      m("Sign-ups", ["app.signups"], "number"),
      m("Sign-ups per 100 visits", ["x.signup_rate"], "number"),
      m("Purchases per 100 sign-ups", ["x.purchase_rate"], "number"),
      m("Revenue per sign-up", ["x.revenue_per_signup"], "number"),
      m("Sign-ups and purchases per week", ["app.signups", "app.purchases"], "line", { grain: "week" }),
    ],
  },
  {
    key: "ads",
    name: "Ads",
    blocks: [
      m("Ad spend (Google Ads)", ["gads.spend"], "number"),
      m("Ad spend (Meta)", ["meta.spend"], "number"),
      m("Cost per click", ["gads.cpc", "meta.cpc"], "table", { grain: "week" }),
      m("Spend per day", ["gads.spend", "meta.spend"], "line"),
    ],
  },
];

export function newBlockId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** Cleans blocks coming from storage or a form; invalid parts are dropped, never trusted. */
export function sanitizeBlocks(value: unknown): Block[] {
  if (!Array.isArray(value)) return [];
  const out: Block[] = [];
  for (const raw of value.slice(0, MAX_BLOCKS)) {
    const b = raw as Partial<Block>;
    const type = b?.type === "overview" ? "overview" : "metric";
    const series: BlockSeries[] = [];
    for (const s of Array.isArray(b?.series) ? b.series.slice(0, MAX_SERIES) : []) {
      const expr = String((s as BlockSeries)?.expr ?? "").trim().slice(0, 300);
      if (!validFormula(expr)) continue;
      const label = String((s as BlockSeries)?.label ?? "").trim().slice(0, 60);
      series.push(label ? { expr, label } : { expr });
    }
    if (type === "metric" && series.length === 0) continue;
    out.push({
      id: /^[a-z0-9]{4,16}$/.test(String(b?.id ?? "")) ? String(b!.id) : newBlockId(),
      type,
      title: String(b?.title ?? "").trim().slice(0, 80) || "Untitled",
      series,
      chart: CHARTS.includes(b?.chart as ChartKind) ? (b!.chart as ChartKind) : "line",
      grain: GRAINS.includes(b?.grain as Grain) ? (b!.grain as Grain) : "day",
      compare: Boolean(b?.compare),
      width: b?.width === "half" ? "half" : "full",
    });
  }
  return out;
}

export function validFormula(expr: string): boolean {
  try {
    parseFormula(expr);
    return true;
  } catch (err) {
    if (err instanceof FormulaError) return false;
    throw err;
  }
}

export function templateBlocks(key: string): Block[] {
  const t = BOARD_TEMPLATES.find((x) => x.key === key);
  return t ? t.blocks.map((b) => ({ ...b, id: newBlockId() })) : [];
}

/** Start of the bucket a day belongs to: the day, its week's Monday, or the month (YYYY-MM-01). */
export function bucketOf(date: string, grain: Grain): string {
  if (grain === "day") return date;
  if (grain === "month") return `${date.slice(0, 7)}-01`;
  const d = new Date(`${date}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
