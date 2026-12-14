import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';

/**
 * The small chart pieces the app draws itself (plain SVG and boxes, so they add almost
 * nothing to the page's weight): trend lines in tiles, split bars, colour keys. Graphs with
 * axes are in PerformanceGraphs.tsx, drawn with Recharts. Colours come from the `--series-*`
 * variables in index.css; the animation is the `chart-wipe` class there, played once.
 */

/** Colours for telling campaigns or parts apart, always handed out in this order. */
export const SERIES_COLORS = [
  'var(--series-1)',
  'var(--series-2)',
  'var(--series-3)',
  'var(--series-4)',
  'var(--series-5)',
] as const;
/** The slate grey for everything past the named series. */
export const OTHER_COLOR = 'var(--series-other)';

/**
 * Trend colours: green when the figure went up over the period, red when it went down, yellow
 * when it is stale (no change, or too few figures to tell). Matches the status colours.
 */
export const TREND_COLORS = {
  up: 'var(--success-solid)',
  down: 'var(--destructive-solid)',
  stale: 'var(--warning)',
} as const;

/** Up or down by the first and last known figures; stale when they are equal or fewer than two. */
export function trendColor(values: (number | null)[]): string {
  const known = values.filter((v): v is number => v !== null);
  if (known.length < 2) return TREND_COLORS.stale;
  const first = known[0]!;
  const last = known.at(-1)!;
  if (last > first) return TREND_COLORS.up;
  if (last < first) return TREND_COLORS.down;
  return TREND_COLORS.stale;
}

const SPARK_HEIGHT = 32;
const SPARK_PAD = 3;

/**
 * A small trend line over a soft wash, from zero at the bottom to the largest value at the
 * top, coloured by `trendColor`. A null value is a gap (nothing to work the figure out from),
 * never drawn as zero. `marker` puts a dot on one point. Decorative: the figure beside it
 * carries the meaning.
 */
export function Sparkline({
  values,
  marker,
  className,
}: {
  values: (number | null)[];
  marker?: number;
  className?: string;
}) {
  const color = trendColor(values);
  const known = values.filter((v): v is number => v !== null);
  const max = Math.max(0, ...known);
  const last = values.length - 1;
  const x = (i: number) => (last > 0 ? (i / last) * 100 : 50);
  const y = (v: number) =>
    max > 0 ? SPARK_PAD + (1 - v / max) * (SPARK_HEIGHT - SPARK_PAD * 2) : SPARK_HEIGHT - SPARK_PAD;

  // Runs of known values, each drawn as its own stretch of line.
  const runs: { i: number; v: number }[][] = [];
  let run: { i: number; v: number }[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push({ i, v });
  });
  if (run.length) runs.push(run);

  const marked = marker !== undefined ? values[marker] : undefined;
  // Nothing to draw a trend from: a quiet baseline keeps the tile's shape.
  const flat = known.length < 2 || max === 0;

  return (
    <div
      aria-hidden
      className={cn('relative h-8 w-full', className)}
      style={{ color } as CSSProperties}
    >
      {flat ? (
        <div className="absolute inset-x-0 bottom-[3px] border-t border-current opacity-40" />
      ) : (
        <svg
          viewBox={`0 0 100 ${SPARK_HEIGHT}`}
          preserveAspectRatio="none"
          className="chart-wipe absolute inset-0 size-full overflow-visible"
        >
          {runs.map((points) => {
            const line = points.map((p, n) => `${n ? 'L' : 'M'}${x(p.i)} ${y(p.v)}`).join(' ');
            const first = points[0]!;
            const end = points.at(-1)!;
            return (
              <g key={first.i}>
                {points.length > 1 ? (
                  <path
                    d={`${line} L${x(end.i)} ${SPARK_HEIGHT} L${x(first.i)} ${SPARK_HEIGHT} Z`}
                    fill="currentColor"
                    opacity={0.12}
                  />
                ) : null}
                <path
                  // A lone point between two gaps still shows, as a short dash.
                  d={points.length > 1 ? line : `M${x(first.i) - 1} ${y(first.v)} h2`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </svg>
      )}
      {!flat && marker !== undefined && marked !== null && marked !== undefined ? (
        <span
          className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-2 ring-card"
          style={{ left: `${x(marker)}%`, top: `${(y(marked) / SPARK_HEIGHT) * 100}%` }}
        />
      ) : null}
    </div>
  );
}

export type ChartPart = {
  name: string;
  /** The size of the part; a part at zero is not drawn. */
  value: number;
  color: string;
  /** The amount in words, for the hover note and screen readers ("$250.00"). */
  display: string;
};

/**
 * One whole split into parts, each as wide as its share. Thin by default (a rounded strip);
 * `tall` makes blocks with the share printed inside where it fits. Pair it with a
 * `ChartLegend`, which names the parts.
 */
export function SegmentedBar({
  parts,
  label,
  tall = false,
  className,
}: {
  parts: ChartPart[];
  /** What the whole is, for screen readers. */
  label: string;
  tall?: boolean;
  className?: string;
}) {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((sum, p) => sum + p.value, 0);
  if (total <= 0) {
    return <div className={cn('h-2 rounded-full bg-foreground/10', tall && 'h-7', className)} />;
  }
  const share = (value: number) => Math.round((value / total) * 100);
  return (
    <div
      role="img"
      aria-label={`${label}: ${shown.map((p) => `${p.name} ${p.display} (${share(p.value)}%)`).join(', ')}`}
      className={cn(
        'chart-wipe flex w-full gap-0.5',
        tall ? 'h-7' : 'h-2 overflow-hidden rounded-full',
        className,
      )}
    >
      {shown.map((part) => (
        <div
          key={part.name}
          title={`${part.name}: ${part.display} (${share(part.value)}%)`}
          className={cn(
            'min-w-0 bg-(--part)',
            tall &&
              'flex items-center overflow-hidden rounded-[4px] px-2 text-xs font-medium text-on-solid',
          )}
          style={{ flex: `${part.value} 0 0`, '--part': part.color } as CSSProperties}
        >
          {/* Printed only in a block wide enough to hold it. */}
          {tall && share(part.value) >= 12 ? `${share(part.value)}%` : null}
        </div>
      ))}
    </div>
  );
}

/** The key to a chart's colours: a swatch and a name for each, with an amount if given. */
export function ChartLegend({
  items,
  className,
}: {
  items: { name: string; color: string; display?: string }[];
  className?: string;
}) {
  return (
    <ul className={cn('flex flex-wrap gap-x-4 gap-y-1.5 text-xs', className)}>
      {items.map((item) => (
        <li key={item.name} className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-[3px] bg-(--part)"
            style={{ '--part': item.color } as CSSProperties}
          />
          <span className="max-w-44 truncate text-muted-foreground">{item.name}</span>
          {item.display ? <span className="font-medium tabular-nums">{item.display}</span> : null}
        </li>
      ))}
    </ul>
  );
}
