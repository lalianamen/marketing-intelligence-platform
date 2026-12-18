import type { CampaignRow, MartRow, NormalizedRow, RawRecord } from "../../lib/model";

export type WarehouseProvider = "bigquery" | "local";

/** Resolved ONLY from the analytics_resources registry, never from user input. */
export interface DatasetRef {
  provider: WarehouseProvider;
  projectId: string;
  datasetId: string;
  location: string;
}

export interface DatasetLabels {
  mip_company: string;
  mip_workspace: string;
  mip_env: string;
}

export interface QueryStats {
  bytesProcessed: number | null;
  bytesBilled: number | null;
}

export interface DateRange {
  from: string; // inclusive YYYY-MM-DD
  to: string; // inclusive YYYY-MM-DD
}

/** A JSON path into payload_json: field names and array indexes only (validated). */
export type RawPath = string[];

export interface RawPageQuery {
  syncRunIds: string[];
  source?: string;
  from?: string;
  to?: string;
  filters?: { path: RawPath; op: "contains" | "eq" | "gt" | "lt"; value: string }[];
  sort?: { by: "record_date" | "ingested_at" | RawPath; dir: "asc" | "desc" };
  limit: number;
  offset: number;
}

const SEGMENT = /^[A-Za-z0-9_]{1,64}$/;
export function assertRawPath(path: RawPath): RawPath {
  if (path.length === 0 || path.length > 4 || !path.every((p) => SEGMENT.test(p))) {
    throw new WarehouseError("invalid", "invalid raw column");
  }
  return path;
}

/** One day of a connection's dashboard rows, added up (for checks against the source). */
export interface DailyTotals {
  date: string;
  rows: number;
  sessions: number;
  conversions: number;
  attributed_revenue: number;
  billed_revenue: number;
  clicks: number;
  impressions: number;
}

export interface Warehouse {
  readonly provider: WarehouseProvider;
  /** true when this is NOT a real BigQuery dataset (local simulated warehouse). */
  readonly isSimulated: boolean;
  ensureDataset(ref: DatasetRef, labels: DatasetLabels): Promise<"created" | "exists">;
  getDatasetLabels(ref: DatasetRef): Promise<Partial<DatasetLabels> | null>;
  /** Drops the dataset and all its tables. Returns 'not_found' if it is already gone. Callers must verify labels first. */
  deleteDataset(ref: DatasetRef): Promise<"deleted" | "not_found">;
  /** Raw provider records of the given sync runs (identical payloads shown once), newest day first. */
  queryRaw(ref: DatasetRef, syncRunIds: string[], limit: number, source?: string): Promise<{ rows: RawRecord[]; stats: QueryStats }>;
  /** Raw rows with period, column filters, sorting and paging; `total` counts all matching rows. */
  queryRawPage(ref: DatasetRef, q: RawPageQuery): Promise<{ rows: RawRecord[]; total: number; stats: QueryStats }>;
  /** Most frequent values of one payload field (for filter suggestions). */
  rawValues(ref: DatasetRef, q: { syncRunIds: string[]; source?: string; path: RawPath; limit: number }): Promise<string[]>;
  /**
   * Deletes one connection's data: normalized rows matching origin / simulation flag / account (when given)
   * and raw rows of its sync runs. Returns the affected date range so the caller can rebuild the mart.
   */
  deleteConnectionData(
    ref: DatasetRef,
    scope: { origin: string; isSimulated: boolean; accountId: string | null; syncRunIds: string[]; range?: DateRange; rawSources?: string[]; skipNormalized?: boolean },
  ): Promise<{ range: DateRange | null }>;
  /** Empties the data tables (raw, normalized, mart) and keeps the dataset and schema. */
  clearData(ref: DatasetRef): Promise<void>;
  ensureSchema(ref: DatasetRef, version: number): Promise<number>;
  insertRaw(ref: DatasetRef, rows: RawRecord[]): Promise<{ written: number; stats: QueryStats }>;
  upsertNormalized(ref: DatasetRef, rows: NormalizedRow[]): Promise<{ written: number; stats: QueryStats }>;
  /**
   * Safety net against duplicate rows: in the range, keeps exactly one row per raw record_id and per
   * normalized grain (the newest) and returns how many extra copies were removed (normally 0).
   */
  removeDuplicates(ref: DatasetRef, range: DateRange): Promise<{ raw: number; normalized: number }>;
  rebuildMart(ref: DatasetRef, range: DateRange): Promise<{ stats: QueryStats }>;
  queryDaily(ref: DatasetRef, range: DateRange): Promise<{ rows: MartRow[]; stats: QueryStats }>;
  queryCampaigns(ref: DatasetRef, range: DateRange, limit: number): Promise<{ rows: CampaignRow[]; stats: QueryStats }>;
  /**
   * GA4's own BigQuery export (dataset analytics_<property>): first and last day exported,
   * or null while the dataset or its first table does not exist yet.
   */
  ga4ExportRange(exportRef: DatasetRef): Promise<{ first: string; last: string } | null>;
  /** Visits from the GA4 export added up by the chosen GA4 columns (values as strings, like the Data API). */
  queryGa4Export(
    exportRef: DatasetRef,
    q: { range: DateRange; dimensions: string[]; metrics: string[]; keyEvents: string[] },
  ): Promise<{ rows: Record<string, string>[]; stats: QueryStats }>;
  /** Dates (YYYY-MM-DD) that have at least one normalized row for an origin in the range. */
  coveredDates(ref: DatasetRef, origin: string, range: DateRange): Promise<string[]>;
  /** Per-day totals of the stored dashboard rows of one connection (origin + account, real data only). */
  connectionDailyTotals(ref: DatasetRef, q: { origin: string; accountId: string; range: DateRange }): Promise<DailyTotals[]>;
  /** Per-day sum of one numeric payload field of the raw rows of the given sync runs (e.g. Stripe "transactions"). */
  rawDailySum(ref: DatasetRef, q: { syncRunIds: string[]; source: string; field: string; range: DateRange; where?: { field: string; eq: string } }): Promise<{ date: string; value: number }[]>;
  /**
   * Raw rows of the given sync runs in the range, added up by text fields (e.g. country, region, city):
   * one row per combination with the sum of each numeric field (0 when absent). Biggest first by sums[0].
   */
  rawGroupSums(ref: DatasetRef, q: RawGroupQuery): Promise<{ keys: string[]; values: number[] }[]>;
}

export interface RawGroupQuery {
  syncRunIds: string[];
  source: string;
  range: DateRange;
  /** Top-level payload field names to group by (1–4). */
  dims: string[];
  /** Top-level payload field names to add up (1–10). */
  sums: string[];
  /** Pairs of payload fields to multiply and add up (sum(a × b)), returned after the sums; e.g. position × impressions for a weighted average. */
  products?: [string, string][];
  limit: number;
}

export type WarehouseErrorCode =
  | "timeout"
  | "quota_exceeded"
  | "rate_limited"
  | "unavailable"
  | "permission_denied"
  | "not_found"
  | "already_exists"
  | "invalid"
  | "bytes_limit_exceeded"
  | "unknown";

const RETRYABLE: ReadonlySet<WarehouseErrorCode> = new Set(["timeout", "quota_exceeded", "rate_limited", "unavailable"]);

export class WarehouseError extends Error {
  readonly code: WarehouseErrorCode;
  readonly retryable: boolean;
  constructor(code: WarehouseErrorCode, message: string) {
    super(message);
    this.name = "WarehouseError";
    this.code = code;
    this.retryable = RETRYABLE.has(code);
  }
}

/** Hard cap on dashboard date ranges (bounded queries). */
export const MAX_RANGE_DAYS = 400;

export const CURRENT_SCHEMA_VERSION = 1;
