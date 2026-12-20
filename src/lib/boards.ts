import { FormulaError, parseFormula } from "./formula";
import { packFor } from "./packs";

// Analytics boards ("sets"): a board is an ordered list of blocks. Standard boards come from
// the templates below and can be kept, edited or deleted (and restored); users add their own.
// Blocks are stored as JSON and always cleaned with sanitizeBlocks before use.

/** bar: one series as columns over time, or several series as period totals side by side. columns: several series as columns per day / week / month. share: each series' part of their sum.
 * journey (universal block only): not numbers over time but the buyer journey from GA4: where people first saw the
 * business → where they came from when they bought (needs no series). channels (universal block only): purchases,
 * revenue and visits per channel (ChatGPT, Google search, Google Ads, Facebook / Instagram ads…) from the same data. */
export type ChartKind = "number" | "line" | "bar" | "columns" | "share" | "table" | "journey" | "channels";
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
 * map (reach map: where visitors, leads and buyers are).
 */
/**
 * The block's own numbers, typed or pasted in by hand (e.g. calls from Yelp, a competitor's price).
 * Used in the block's series and formulas as my.<key>. A month value (YYYY-MM) is spread evenly
 * over the month's days when the numbers are added up, and applies to each day otherwise.
 */
export interface OwnSeries {
  key: string;
  name: string;
  unit: "count" | "money" | "percent" | "number";
  /** How the period's value is found: sum of the days, average of the days with a number, the latest number. */
  agg: "sum" | "avg" | "last";
  currency?: string;
  /** [day YYYY-MM-DD or month YYYY-MM, value], sorted by date. */
  points: [string, number][];
}

export type BlockType = "metric" | "overview" | "hero" | "goal" | "note" | "sources" | "map" | "reach" | "zones";
export type BlockWidth = "quarter" | "third" | "half" | "two_thirds" | "three_quarters" | "full";

/** Widths in columns of the dashboard's 12-column grid (wide screens), narrowest first. */
export const WIDTH_COLS: Record<BlockWidth, number> = { quarter: 3, third: 4, half: 6, two_thirds: 8, three_quarters: 9, full: 12 };
export const WIDTH_ORDER: BlockWidth[] = ["quarter", "third", "half", "two_thirds", "three_quarters", "full"];

/** The allowed width closest to a number of grid columns (used while dragging a block's edge). */
export function widthForCols(cols: number): BlockWidth {
  let best: BlockWidth = "full";
  for (const w of WIDTH_ORDER) if (Math.abs(WIDTH_COLS[w] - cols) < Math.abs(WIDTH_COLS[best] - cols)) best = w;
  return best;
}

/** Puts the blocks in the given order (ids) with the given widths; blocks not named keep their order after the named ones. */
export function arrangeBlocks(blocks: Block[], layout: { id: string; width?: string }[]): Block[] {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const out: Block[] = [];
  const seen = new Set<string>();
  for (const l of layout) {
    const b = byId.get(l.id);
    if (!b || seen.has(l.id)) continue;
    seen.add(l.id);
    out.push({ ...b, width: WIDTH_ORDER.includes(l.width as BlockWidth) ? (l.width as BlockWidth) : b.width });
  }
  for (const b of blocks) if (!seen.has(b.id)) out.push(b);
  return out;
}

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
  /** Universal block: its own hand-entered numbers (present, even empty, on every universal block). */
  own?: OwnSeries[];
}

export interface BoardTemplate {
  key: string;
  name: string;
  blocks: Omit<Block, "id">[];
}

export const MAX_BLOCKS = 30;
export const MAX_SERIES = 6;
export const MAX_BOARDS = 30;
export const MAX_OWN = 6;
export const MAX_OWN_POINTS = 1000;

const CHARTS: ChartKind[] = ["number", "line", "bar", "columns", "share", "table", "journey", "channels"];
const OWN_UNITS: OwnSeries["unit"][] = ["count", "money", "percent", "number"];
const OWN_AGGS: OwnSeries["agg"][] = ["sum", "avg", "last"];
const TYPES: BlockType[] = ["metric", "overview", "hero", "goal", "note", "sources", "map", "reach", "zones"];
const WIDTHS: BlockWidth[] = ["quarter", "third", "half", "two_thirds", "three_quarters", "full"];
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
// The default set depends on the business type: a business pack (src/lib/packs/) may supply its
// own list in this same shape; otherwise the standard set below.
// ---------------------------------------------------------------------------

/** Activity map widget: where visitors, leads, buyers and ad clicks are (GA4, Meta), with filters by place. */
export const ACTIVITY_MAP_BLOCK: Omit<Block, "id"> = { type: "map", title: "Activity map", series: [], chart: "number", grain: "day", compare: false, width: "full" };
/** Reach map widget: where the business is seen in Google (positions by city or ZIP, Search Console by country). */
export const REACH_MAP_BLOCK: Omit<Block, "id"> = { type: "reach", title: "Reach map", series: [], chart: "number", grain: "day", compare: false, width: "full" };
/** Zones map (local business): where ads run, where leads and calls come from, where you rank in Google, by city. */
export const ZONES_MAP_BLOCK: Omit<Block, "id"> = { type: "zones", title: "Zones: ads, leads, calls, Google", series: [], chart: "number", grain: "day", compare: false, width: "full" };

export function dashboardTemplate(businessType?: string | null): Omit<Block, "id">[] {
  const own = businessType ? packFor(businessType).dashboard : undefined;
  if (own) return own.map((b) => ({ ...b, series: b.series.map((s) => ({ ...s })) }));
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
    ACTIVITY_MAP_BLOCK,
    REACH_MAP_BLOCK,
  ];
}

/** Ready widgets offered in the dashboard's "Add a widget" gallery (one click). */
export const WIDGET_GALLERY: { key: string; title: string; hint: string; block: Omit<Block, "id"> }[] = [
  { key: "custom", title: "Universal block", hint: "You choose what to show and compare: any numbers, your own data, formulas. As a number, lines, columns, shares or a table.", block: { type: "metric", title: "My block", series: [], chart: "line", grain: "week", compare: true, width: "half", own: [] } },
  { key: "purchases_by_channel", title: "Purchases by channel", hint: "Which channel each purchase came from: ChatGPT, Google search, Google Ads, Facebook / Instagram ads and more. Ad spend, purchases, revenue, cost per purchase and return per $1.", block: { type: "metric", title: "Purchases by channel", series: [], chart: "channels", grain: "week", compare: false, width: "full", own: [] } },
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
  { key: "map", title: "Activity map", hint: "Where visitors, leads, buyers and ad clicks are: map with filters by country, state, city.", block: ACTIVITY_MAP_BLOCK },
  { key: "reach", title: "Reach map", hint: "Where you are seen in Google: your place in search by city or ZIP, red = weak, green = strong.", block: REACH_MAP_BLOCK },
  { key: "zones", title: "Zones map (local business)", hint: "One map by city: where ads run, where leads and calls come from, where you are at the top of Google, and what to do in each zone.", block: ZONES_MAP_BLOCK },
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
    const own = type === "metric" && Array.isArray(b?.own) ? sanitizeOwn(b.own) : undefined;
    // A universal block (has `own`) may be empty while it is being set up.
    if (NEEDS_SERIES.includes(type) && series.length === 0 && own === undefined) continue;
    if (type === "hero" && series.length < 2) continue;
    const text = type === "note" ? String(b?.text ?? "").replace(/\r\n/g, "\n").slice(0, 2000) : undefined;
    const target = type === "goal" && Number.isFinite(Number(b?.target)) && Number(b?.target) > 0 ? Math.min(Number(b!.target), 1e12) : undefined;
    out.push({
      id: /^[a-z0-9]{4,16}$/.test(String(b?.id ?? "")) ? String(b!.id) : newBlockId(),
      type,
      // The first map widget (visits, leads, ads) was called "Reach map"; it is the activity map now.
      title: type === "map" && String(b?.title ?? "").trim() === "Reach map" ? "Activity map" : String(b?.title ?? "").trim().slice(0, 80) || "Untitled",
      series,
      chart: CHARTS.includes(b?.chart as ChartKind) ? (b!.chart as ChartKind) : "line",
      grain: GRAINS.includes(b?.grain as Grain) ? (b!.grain as Grain) : "day",
      compare: Boolean(b?.compare),
      width: WIDTHS.includes(b?.width as BlockWidth) ? (b!.width as BlockWidth) : "full",
      ...(text !== undefined ? { text } : {}),
      ...(target !== undefined ? { target } : {}),
      ...(own !== undefined ? { own } : {}),
    });
  }
  return out;
}

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function sanitizeOwn(value: unknown[]): OwnSeries[] {
  const out: OwnSeries[] = [];
  const keys = new Set<string>();
  for (const raw of value.slice(0, MAX_OWN)) {
    const o = raw as Partial<OwnSeries>;
    const key = String(o?.key ?? "");
    if (!/^d\d{1,2}$/.test(key) || keys.has(key)) continue;
    keys.add(key);
    const unit = OWN_UNITS.includes(o?.unit as OwnSeries["unit"]) ? (o!.unit as OwnSeries["unit"]) : "number";
    const agg = OWN_AGGS.includes(o?.agg as OwnSeries["agg"]) ? (o!.agg as OwnSeries["agg"]) : unit === "count" || unit === "money" ? "sum" : "avg";
    const byDate = new Map<string, number>();
    for (const p of Array.isArray(o?.points) ? o.points.slice(0, MAX_OWN_POINTS) : []) {
      const [d, v] = Array.isArray(p) ? p : [];
      const n = Number(v);
      if ((DAY.test(String(d)) || MONTH.test(String(d))) && Number.isFinite(n) && Math.abs(n) <= 1e12) byDate.set(String(d), n);
    }
    const currency = unit === "money" ? (/^[A-Z]{3}$/.test(String(o?.currency ?? "")) ? String(o!.currency) : "USD") : undefined;
    out.push({
      key,
      name: String(o?.name ?? "").trim().slice(0, 60) || "My data",
      unit,
      agg,
      ...(currency ? { currency } : {}),
      points: [...byDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    });
  }
  return out;
}

/** The next free key for the block's own data: d1, d2… */
export function nextOwnKey(own: OwnSeries[]): string {
  for (let i = 1; ; i++) if (!own.some((o) => o.key === `d${i}`)) return `d${i}`;
}

function parseNumber(raw: string): number | null {
  let s = raw.replace(/[\s$€£₽%\u00a0]/g, "");
  if (!s) return null;
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

function parseDate(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return day(m[1]!, m[2]!, m[3]!);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); // US: 12/31/2026
  if (m) return day(m[3]!, m[1]!, m[2]!);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s); // 31.12.2026
  if (m) return day(m[3]!, m[2]!, m[1]!);
  m = /^(\d{4})[-/.](\d{1,2})$/.exec(s);
  if (m) return month(m[1]!, m[2]!);
  m = /^(\d{1,2})[-/.](\d{4})$/.exec(s); // 12/2026, 12.2026
  if (m) return month(m[2]!, m[1]!);
  return null;
}

function day(y: string, mo: string, d: string): string | null {
  const v = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  if (!DAY.test(v)) return null;
  const dt = new Date(`${v}T00:00:00Z`);
  return dt.toISOString().slice(0, 10) === v ? v : null;
}

function month(y: string, mo: string): string | null {
  const v = `${y}-${mo.padStart(2, "0")}`;
  return MONTH.test(v) ? v : null;
}

/**
 * Reads pasted numbers: one "date value" pair per line, separated by a tab (Excel, Google Sheets),
 * semicolon, comma or spaces. Dates: 2026-12-31, 12/31/2026, 31.12.2026, or a month 2026-12.
 * Lines that are not a pair (a header row, empty lines) are skipped and counted.
 */
export function parseOwnPoints(text: string): { points: [string, number][]; skipped: number[] } {
  const points = new Map<string, number>();
  const skipped: number[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const l = line.trim();
    if (!l) return;
    let parts = l.split(/\t|;/).map((x) => x.trim()).filter(Boolean);
    if (parts.length < 2) {
      const m = /^([^\s,]+)[\s,]+(.+)$/.exec(l);
      parts = m ? [m[1]!, m[2]!] : [l];
    }
    const d = parts.length >= 2 ? parseDate(parts[0]!) : null;
    const v = parts.length >= 2 ? parseNumber(parts[parts.length - 1]!) : null;
    if (d === null || v === null) skipped.push(i + 1);
    else points.set(d, v);
  });
  return { points: [...points].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, MAX_OWN_POINTS), skipped };
}

/** The numbers back as text, one "date<tab>value" per line (what the editor shows). */
export function ownPointsText(points: [string, number][]): string {
  return points.map(([d, v]) => `${d}\t${v}`).join("\n");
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
