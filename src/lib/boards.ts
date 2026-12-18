import { FormulaError, parseFormula } from "./formula";

// Analytics boards ("sets"): a board is an ordered list of blocks. Standard boards come from
// the templates below and can be kept, edited or deleted (and restored); users add their own.
// Blocks are stored as JSON and always cleaned with sanitizeBlocks before use.

/** bar: one series as columns over time, or several series as period totals side by side. columns: several series as columns per day / week / month. */
export type ChartKind = "number" | "line" | "bar" | "columns" | "table";
export type Grain = "day" | "week" | "month";

export interface BlockSeries {
  /** A metric id from the catalog or a formula over metric ids. */
  expr: string;
  /** Optional own name (shown instead of the metric's). */
  label?: string;
}

/**
 * Block kinds. metric: numbers / charts from series. overview: the classic summary cards.
 * Dashboard widgets: hero ("spent on ads → money back", series[0] = spent, series[1] = got back),
 * goal (series[0] against `target`), note (the agency's own text), sources (channels table),
 * map (reach map: where visitors, leads and buyers are), journey (where buyers first saw the
 * business → where they came from when they bought).
 */
export type BlockType = "metric" | "overview" | "hero" | "goal" | "note" | "sources" | "map" | "journey";
export type BlockWidth = "quarter" | "third" | "half" | "full";

export interface Block {
  id: string;
  type: BlockType;
  title: string;
  series: BlockSeries[];
  chart: ChartKind;
  grain: Grain;
  /** Show the change against the previous period of the same length. */
  compare: boolean;
  width: BlockWidth;
  /** note: the text (plain, up to 2000 characters). */
  text?: string;
  /** goal: the target for the period (same unit as series[0]). */
  target?: number;
}

export interface BoardTemplate {
  key: string;
  name: string;
  blocks: Omit<Block, "id">[];
}

export const MAX_BLOCKS = 30;
export const MAX_SERIES = 6;
export const MAX_BOARDS = 30;

const CHARTS: ChartKind[] = ["number", "line", "bar", "columns", "table"];
const TYPES: BlockType[] = ["metric", "overview", "hero", "goal", "note", "sources", "map", "journey"];
const WIDTHS: BlockWidth[] = ["quarter", "third", "half", "full"];
/** Blocks that need at least one valid series. */
const NEEDS_SERIES: BlockType[] = ["metric", "hero", "goal"];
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

// ---------------------------------------------------------------------------
// Company dashboard: one board per company (kind = 'dashboard'), built from widgets.
// The default set depends on the business type; business packs (src/lib/packs/, planned)
// will supply their own list in this same shape.
// ---------------------------------------------------------------------------

/** Reach map widget: where visitors, leads and buyers are, with filters by place. */
export const REACH_MAP_BLOCK: Omit<Block, "id"> = { type: "map", title: "Reach map", series: [], chart: "number", grain: "day", compare: false, width: "full" };

/** Buyer journey widget: where buyers first saw the business → where they came from when they bought. */
export const JOURNEY_BLOCK: Omit<Block, "id"> = { type: "journey", title: "Where they saw you → where they bought", series: [], chart: "table", grain: "day", compare: false, width: "full" };

export function dashboardTemplate(_businessType?: string | null): Omit<Block, "id">[] {
  return [
    { type: "hero", title: "Spent on ads → money back", series: [{ expr: "x.ad_spend" }, { expr: "x.revenue" }], chart: "number", grain: "day", compare: true, width: "full" },
    m("Leads and calls", ["x.leads"], "number", { width: "quarter" }),
    m("Sales", ["x.sales"], "number", { width: "quarter" }),
    m("Cost per lead", ["x.cost_per_lead"], "number", { width: "quarter" }),
    m("Cost per sale", ["x.cost_per_sale"], "number", { width: "quarter" }),
    m("Spent and got back per week", ["x.ad_spend", "x.revenue"], "columns", { grain: "week", width: "full" }),
    m("Visits per day", ["ga4.sessions"], "line", { width: "half" }),
    m("Search clicks: Google and Bing", ["gsc.clicks", "bing.clicks"], "line", { width: "half" }),
    { type: "sources", title: "Where the money came from", series: [], chart: "table", grain: "day", compare: false, width: "half" },
    { type: "note", title: "What we did this month", series: [], chart: "number", grain: "day", compare: false, width: "half", text: "" },
    REACH_MAP_BLOCK,
    JOURNEY_BLOCK,
  ];
}

/** Ready widgets offered in the dashboard's "Add a widget" gallery (one click). */
export const WIDGET_GALLERY: { key: string; title: string; hint: string; block: Omit<Block, "id"> }[] = [
  { key: "hero", title: "Spent → got back", hint: "Ad spend, money back and what each $1 returned (ROAS).", block: dashboardTemplate()[0]! },
  { key: "roas", title: "Return on ad spend", hint: "Money back ÷ ad spend.", block: m("Each $1 of ads returned", ["x.roas"], "number", { width: "quarter" }) },
  { key: "roi", title: "ROI", hint: "(Money back − ad spend) ÷ ad spend.", block: m("ROI", ["x.roi"], "number", { width: "quarter" }) },
  { key: "spend", title: "Ad spend", hint: "All ad platforms together.", block: m("Ad spend", ["x.ad_spend"], "number", { width: "quarter" }) },
  { key: "revenue", title: "Money back", hint: "Payments and sales entered by hand.", block: m("Money back", ["x.revenue"], "number", { width: "quarter" }) },
  { key: "sales", title: "Sales", hint: "Purchases or closed jobs.", block: m("Sales", ["x.sales"], "number", { width: "quarter" }) },
  { key: "leads", title: "Leads and calls", hint: "Sign-ups, leads, calls.", block: m("Leads and calls", ["x.leads"], "number", { width: "quarter" }) },
  { key: "cpl", title: "Cost per lead", hint: "Ad spend ÷ leads.", block: m("Cost per lead", ["x.cost_per_lead"], "number", { width: "quarter" }) },
  { key: "cps", title: "Cost per sale", hint: "Ad spend ÷ sales.", block: m("Cost per sale", ["x.cost_per_sale"], "number", { width: "quarter" }) },
  { key: "spend_vs_revenue", title: "Spent and got back per week", hint: "Columns side by side.", block: dashboardTemplate()[5]! },
  { key: "spend_day", title: "Ad spend per day", hint: "Line chart.", block: m("Ad spend per day", ["x.ad_spend"], "line", { width: "half" }) },
  { key: "sales_week", title: "Sales per week", hint: "Columns.", block: m("Sales per week", ["x.sales"], "bar", { grain: "week", width: "half" }) },
  { key: "visits", title: "Website visits", hint: "GA4 visits per day.", block: dashboardTemplate()[6]! },
  { key: "search", title: "Search clicks", hint: "Google and Bing.", block: dashboardTemplate()[7]! },
  { key: "sources", title: "Channels table", hint: "Spend, leads and money back by channel.", block: dashboardTemplate()[8]! },
  { key: "map", title: "Reach map", hint: "Where visitors, leads and buyers are: map with filters by country, state, city.", block: REACH_MAP_BLOCK },
  { key: "journey", title: "Where they saw you → where they bought", hint: "First channel that brought each buyer, and the channel they came from when they bought.", block: JOURNEY_BLOCK },
  { key: "note", title: "Agency note", hint: "Your text: what was done, plans.", block: dashboardTemplate()[9]! },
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
    const type: BlockType = TYPES.includes(b?.type as BlockType) ? (b!.type as BlockType) : "metric";
    const series: BlockSeries[] = [];
    for (const s of Array.isArray(b?.series) ? b.series.slice(0, MAX_SERIES) : []) {
      const expr = String((s as BlockSeries)?.expr ?? "").trim().slice(0, 300);
      if (!validFormula(expr)) continue;
      const label = String((s as BlockSeries)?.label ?? "").trim().slice(0, 60);
      series.push(label ? { expr, label } : { expr });
    }
    if (NEEDS_SERIES.includes(type) && series.length === 0) continue;
    if (type === "hero" && series.length < 2) continue;
    const text = type === "note" ? String(b?.text ?? "").replace(/\r\n/g, "\n").slice(0, 2000) : undefined;
    const target = type === "goal" && Number.isFinite(Number(b?.target)) && Number(b?.target) > 0 ? Math.min(Number(b!.target), 1e12) : undefined;
    out.push({
      id: /^[a-z0-9]{4,16}$/.test(String(b?.id ?? "")) ? String(b!.id) : newBlockId(),
      type,
      title: String(b?.title ?? "").trim().slice(0, 80) || "Untitled",
      series,
      chart: CHARTS.includes(b?.chart as ChartKind) ? (b!.chart as ChartKind) : "line",
      grain: GRAINS.includes(b?.grain as Grain) ? (b!.grain as Grain) : "day",
      compare: Boolean(b?.compare),
      width: WIDTHS.includes(b?.width as BlockWidth) ? (b!.width as BlockWidth) : "full",
      ...(text !== undefined ? { text } : {}),
      ...(target !== undefined ? { target } : {}),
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
