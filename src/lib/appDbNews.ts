// "New in your app's data": what appeared in the customer's database since the last load.
// Pure functions (no database): the snapshot is read by the App database connector,
// compared here, and the result is kept in company_connections.settings.
//
// - schema_snapshot: event names (from marketing_intel.events) and the names of tables
//   and their columns (names only, from the Postgres catalog; no rows are read);
// - schema_news: what is new since the snapshot was first taken, until someone presses "Got it".

export interface AppDbSnapshot {
  v: 1;
  /** Event names seen in marketing_intel.events. */
  events: string[];
  /** "schema.table" → column names. */
  tables: Record<string, string[]>;
}

export type AppDbNewsKind = "event" | "table" | "column";

export interface AppDbNewsItem {
  kind: AppDbNewsKind;
  /** Event name, "schema.table" or "schema.table.column". */
  name: string;
  /** YYYY-MM-DD: the event's first day, or the day the table / column was found. */
  since: string;
}

export const MAX_NEWS = 50;

/** Schemas that are Supabase's or Postgres's own, never the customer's data. */
export const SYSTEM_SCHEMAS = [
  "information_schema", "auth", "storage", "realtime", "_realtime", "graphql", "graphql_public", "extensions",
  "vault", "pgsodium", "pgsodium_masks", "supabase_functions", "supabase_migrations", "net", "cron", "pgbouncer",
  "_analytics", "pgmq", "pgtle",
];

export function asSnapshot(raw: unknown): AppDbSnapshot | null {
  const s = raw as Partial<AppDbSnapshot> | null | undefined;
  if (!s || s.v !== 1 || !Array.isArray(s.events) || !s.tables || typeof s.tables !== "object") return null;
  return { v: 1, events: s.events.filter((e): e is string => typeof e === "string"), tables: s.tables as Record<string, string[]> };
}

export function asNews(raw: unknown): AppDbNewsItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (x): x is AppDbNewsItem =>
      !!x && typeof x === "object" && ["event", "table", "column"].includes((x as AppDbNewsItem).kind) &&
      typeof (x as AppDbNewsItem).name === "string" && /^\d{4}-\d{2}-\d{2}$/.test(String((x as AppDbNewsItem).since)),
  );
}

/**
 * What is in `next` and was not in `prev`. The first snapshot (prev = null) is only the
 * starting point: nothing is reported. A whole new table is one item (its columns are not
 * listed separately). Things that disappeared are not reported.
 */
export function diffSnapshots(
  prev: AppDbSnapshot | null,
  next: AppDbSnapshot,
  today: string,
  eventFirstDay: Record<string, string> = {},
): AppDbNewsItem[] {
  if (!prev) return [];
  const out: AppDbNewsItem[] = [];
  const known = new Set(prev.events);
  for (const e of next.events) if (!known.has(e)) out.push({ kind: "event", name: e, since: eventFirstDay[e] ?? today });
  for (const [table, cols] of Object.entries(next.tables)) {
    const before = prev.tables[table];
    if (!before) {
      out.push({ kind: "table", name: table, since: today });
      continue;
    }
    const had = new Set(before);
    for (const col of cols) if (!had.has(col)) out.push({ kind: "column", name: `${table}.${col}`, since: today });
  }
  return out;
}

/** Adds new items to the list already shown (no repeats), newest first, at most MAX_NEWS. */
export function mergeNews(existing: AppDbNewsItem[], added: AppDbNewsItem[]): AppDbNewsItem[] {
  const seen = new Set(existing.map((n) => `${n.kind}:${n.name}`));
  const fresh = added.filter((n) => !seen.has(`${n.kind}:${n.name}`) && (seen.add(`${n.kind}:${n.name}`), true));
  return [...fresh, ...existing].slice(0, MAX_NEWS);
}

/** "public.quiz_results" → "quiz_results" (the usual schema is not worth showing). */
export function shortName(name: string): string {
  return name.startsWith("public.") ? name.slice("public.".length) : name;
}
