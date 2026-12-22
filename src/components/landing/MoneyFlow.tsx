import { EXAMPLE_FLOW, type LandingCopy } from "@/lib/landing";

// The picture of the whole product: money goes into a channel on the left and comes back on the
// right. Band width = dollars, on the same scale at both ends.

const COLOR = { google: "#6d8bff", search: "#4fd1a5", meta: "#ffb81c", yelp: "#ff7a6b" } as const;
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

interface Layout {
  width: number;
  /** Pixels per $1,000. */
  scale: number;
  gapLeft: number;
  gapRight: number;
  bandFrom: number;
  bandTo: number;
  top: number;
  fontName: number;
  fontMoney: number;
}

const WIDE: Layout = { width: 1120, scale: 13, gapLeft: 40, gapRight: 24, bandFrom: 250, bandTo: 890, top: 44, fontName: 17, fontMoney: 26 };
const NARROW: Layout = { width: 350, scale: 11, gapLeft: 46, gapRight: 30, bandFrom: 118, bandTo: 238, top: 36, fontName: 13, fontMoney: 19 };

function Flow({ copy, l, className }: { copy: LandingCopy["flow"]; l: Layout; className: string }) {
  const h = (n: number) => Math.max(2.5, (n / 1000) * l.scale);
  const total = (k: "spent" | "received", gap: number) => EXAMPLE_FLOW.reduce((s, c) => s + h(c[k]), 0) + gap * (EXAMPLE_FLOW.length - 1);
  const leftH = total("spent", l.gapLeft);
  const rightH = total("received", l.gapRight);
  const inner = Math.max(leftH, rightH);
  const height = l.top + inner + 30;
  let yl = l.top + (inner - leftH) / 2;
  let yr = l.top + (inner - rightH) / 2;
  const mid = (l.bandFrom + l.bandTo) / 2;
  const bands = EXAMPLE_FLOW.map((c) => {
    const [a, b] = [h(c.spent), h(c.received)];
    const band = { ...c, l0: yl, l1: yl + a, r0: yr, r1: yr + b };
    yl += a + l.gapLeft;
    yr += b + l.gapRight;
    return band;
  });
  const narrow = l === NARROW;
  return (
    <svg viewBox={`0 0 ${l.width} ${height}`} className={`w-full ${className}`} aria-hidden>
      <text x="0" y="16" fontSize={l.fontName} className="fill-on-ink/70">{copy.spent}</text>
      <text x={l.bandTo + 14} y="16" fontSize={l.fontName} className="fill-on-ink/70">{copy.received}</text>
      <g>
        {bands.map((b) => (
          <path
            key={b.key}
            fill={COLOR[b.key]}
            d={`M${l.bandFrom} ${b.l0} C${mid} ${b.l0} ${mid} ${b.r0} ${l.bandTo} ${b.r0} L${l.bandTo} ${b.r1} C${mid} ${b.r1} ${mid} ${b.l1} ${l.bandFrom} ${b.l1} Z`}
          />
        ))}
      </g>
      {/* A cover in the panel's colour slides off to the right once, so the bands seem to flow. */}
      <rect x={l.bandFrom - 1} y={l.top - 4} width={l.bandTo - l.bandFrom + 2} height={inner + 8} className="flow-cover fill-ink" />
      {bands.map((b) => {
        const yL = (b.l0 + b.l1) / 2;
        const yR = (b.r0 + b.r1) / 2;
        const name = copy.channels[b.key];
        const [first, ...rest] = narrow && name.length > 14 ? name.split(/ (?=\S+ \S+$)/) : [name];
        return (
          <g key={b.key} className="fill-on-ink">
            <text x="0" y={yL - (rest.length ? 16 : 4)} fontSize={l.fontName} fontWeight={500}>{first}</text>
            {rest.length > 0 && <text x="0" y={yL - 1} fontSize={l.fontName} fontWeight={500}>{rest.join(" ")}</text>}
            <text x="0" y={yL + l.fontMoney * 0.72 + (rest.length ? 2 : 0)} fontSize={narrow ? 15 : 20} fontWeight={700}>{b.spent ? usd(b.spent) : copy.free}</text>
            <text x={l.bandTo + 14} y={yR + (b.spent ? 1 : l.fontMoney * 0.34)} fontSize={l.fontMoney} fontWeight={700}>{usd(b.received)}</text>
            {b.spent > 0 && (
              <text x={l.bandTo + 14} y={yR + l.fontName + 3} fontSize={narrow ? 12.5 : 15} className="fill-on-ink/75">
                {copy.returned.replace("{x}", `$${(b.received / b.spent).toFixed(2)}`)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** `compact`: always the narrow drawing, for places that are never as wide as the page. */
export function MoneyFlow({ copy, compact = false }: { copy: LandingCopy["flow"]; compact?: boolean }) {
  const spoken = EXAMPLE_FLOW.map((c) => `${copy.channels[c.key]}: ${copy.spent} ${c.spent ? usd(c.spent) : copy.free}, ${copy.received} ${usd(c.received)}`).join(". ");
  return (
    <figure className="m-0">
      <div role="img" aria-label={`${copy.label}. ${spoken}`}>
        {!compact && <Flow copy={copy} l={WIDE} className="hidden md:block" />}
        <Flow copy={copy} l={NARROW} className={compact ? "max-w-xl" : "md:hidden"} />
      </div>
      <figcaption className="mt-4 max-w-2xl text-[15px] leading-relaxed text-on-ink/75">{copy.caption}</figcaption>
    </figure>
  );
}
