// Formulas for the analytics builder: + − × ÷, parentheses, numbers and references to
// metrics from the catalog (e.g. "stripe.revenue / ga4.sessions"). Parsed by hand — never
// eval'd — so a formula can only ever compute a number from the given values.
//
// Values are evaluated on SUMS: a ratio such as clicks / impressions is computed from the
// period's totals, never by adding up daily ratios (that would give wrong numbers).

export type Expr =
  | { t: "num"; v: number }
  | { t: "ref"; id: string }
  | { t: "neg"; e: Expr }
  | { t: "bin"; op: "+" | "-" | "*" | "/"; a: Expr; b: Expr };

export class FormulaError extends Error {}

const REF = /^[a-z][a-z0-9_]*(\.[a-z0-9_:-]+)+/i;
const MAX_LEN = 300;

/** Parses a formula; throws FormulaError with a plain message when it is not valid. */
export function parseFormula(src: string): Expr {
  const s = src.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  if (s.length > MAX_LEN) throw new FormulaError("The formula is too long.");
  let i = 0;
  let depth = 0;
  const ws = () => {
    while (i < s.length && /\s/.test(s[i]!)) i++;
  };
  const primary = (): Expr => {
    ws();
    const c = s[i];
    if (c === undefined) throw new FormulaError("The formula ends too early.");
    if (c === "(") {
      i++;
      if (++depth > 20) throw new FormulaError("Too many brackets.");
      const e = sum();
      ws();
      if (s[i] !== ")") throw new FormulaError("A closing bracket is missing.");
      i++;
      depth--;
      return e;
    }
    if (c === "-") {
      i++;
      return { t: "neg", e: primary() };
    }
    const num = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (num) {
      i += num[0].length;
      return { t: "num", v: Number(num[0]) };
    }
    const ref = REF.exec(s.slice(i));
    if (ref) {
      i += ref[0].length;
      return { t: "ref", id: ref[0].toLowerCase() };
    }
    throw new FormulaError(`Unexpected "${s.slice(i, i + 12)}". Use metric names, numbers, + − × ÷ and brackets.`);
  };
  const product = (): Expr => {
    let a = primary();
    for (;;) {
      ws();
      const op = s[i];
      if (op !== "*" && op !== "/") return a;
      i++;
      a = { t: "bin", op, a, b: primary() };
    }
  };
  const sum = (): Expr => {
    let a = product();
    for (;;) {
      ws();
      const op = s[i];
      if (op !== "+" && op !== "-") return a;
      i++;
      a = { t: "bin", op, a, b: product() };
    }
  };
  if (!s.trim()) throw new FormulaError("The formula is empty.");
  const e = sum();
  ws();
  if (i < s.length) throw new FormulaError(`Unexpected "${s.slice(i, i + 12)}".`);
  return e;
}

/** Metric ids a formula uses. */
export function formulaRefs(e: Expr, out = new Set<string>()): Set<string> {
  if (e.t === "ref") out.add(e.id);
  else if (e.t === "neg") formulaRefs(e.e, out);
  else if (e.t === "bin") {
    formulaRefs(e.a, out);
    formulaRefs(e.b, out);
  }
  return out;
}

/**
 * Computes a formula. A missing value (no data for a metric) or a division by zero gives null —
 * "not available", never a made-up 0.
 */
export function evalFormula(e: Expr, values: (id: string) => number | null): number | null {
  switch (e.t) {
    case "num":
      return e.v;
    case "ref":
      return values(e.id);
    case "neg": {
      const v = evalFormula(e.e, values);
      return v === null ? null : -v;
    }
    case "bin": {
      const a = evalFormula(e.a, values);
      const b = evalFormula(e.b, values);
      if (a === null || b === null) return null;
      if (e.op === "+") return a + b;
      if (e.op === "-") return a - b;
      if (e.op === "*") return a * b;
      return b === 0 ? null : a / b;
    }
  }
}

/** Formula back to text (for showing and storing). */
export function formulaToString(e: Expr, parentOp?: string): string {
  if (e.t === "num") return String(e.v);
  if (e.t === "ref") return e.id;
  if (e.t === "neg") return `-${formulaToString(e.e, "neg")}`;
  const s = `${formulaToString(e.a, e.op)} ${e.op} ${formulaToString(e.b, e.op === "-" || e.op === "/" ? `${e.op}r` : e.op)}`;
  const needs =
    parentOp === "neg" ||
    ((parentOp === "*" || parentOp === "/" || parentOp === "-r" || parentOp === "/r") && (e.op === "+" || e.op === "-")) ||
    (parentOp === "/r" && (e.op === "*" || e.op === "/"));
  return needs ? `(${s})` : s;
}
