import { useId } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceArea,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { trendColor } from '@/components/charts';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

/**
 * The graphs with axes, drawn with Recharts (the owner's choice of a chart library,
 * 2026-12-02). **The only file that imports `recharts`**, and always loaded on demand
 * (`lazy(() => import(...))`), so the library is fetched after the page is on screen and only
 * where a graph is shown. The small charts without axes stay in components/charts.tsx.
 */

export type GraphRow = {
  /** Unique along the bottom axis (a bucket's first day). */
  key: string;
  /** In full, for the hover note: "Mon 30 Nov". */
  label: string;
  /** Short, under the axis: "30 Nov". */
  tick: string;
  /** False for the day, week or month still running. */
  complete: boolean;
  [series: string]: string | number | boolean;
};

export type GraphSeries = { key: string; name: string; color: string };

const AXIS_TICK = {
  fill: 'var(--muted-foreground)',
  fontSize: 13,
  fontFamily: 'var(--font-figure)',
};
const GRAPH_STYLE = { width: '100%', height: '100%' } as const;

/** The hover note: the day (or week, or month), the total, then each series with its key. */
function HoverNote({
  active,
  payload,
  format,
  showTotal,
}: Pick<TooltipContentProps, 'active' | 'payload'> & {
  format: (value: number) => string;
  showTotal: boolean;
}) {
  const row = payload?.[0]?.payload as GraphRow | undefined;
  if (!active || !row) return null;
  const items = (payload ?? []).filter((item) => Number(item.value) > 0);
  const total = (payload ?? []).reduce((sum, item) => sum + Number(item.value ?? 0), 0);
  return (
    <div className="rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm">
      <div className="text-muted-foreground">{row.label}</div>
      <div className="font-semibold tabular-nums">
        {format(total)}
        {row.complete ? null : <span className="font-normal text-muted-foreground"> so far</span>}
      </div>
      {showTotal
        ? [...items].reverse().map((item) => (
            <div key={String(item.dataKey)} className="mt-0.5 flex items-center gap-1.5">
              <span
                aria-hidden
                className="h-0.5 w-2.5 shrink-0 rounded-full"
                style={{ background: item.color }}
              />
              <span className="font-medium tabular-nums">{format(Number(item.value))}</span>
              <span className="max-w-40 truncate text-muted-foreground">{item.name}</span>
            </div>
          ))
        : null}
    </div>
  );
}

/**
 * Columns stacked by series (a campaign each), one per day, week or month. Pressing a column
 * chooses it; the chosen one stands on a soft band.
 */
export function StackedGraph({
  rows,
  series,
  chosen,
  onChoose,
  format,
  formatAxis,
  label,
}: {
  rows: GraphRow[];
  series: GraphSeries[];
  chosen: number;
  onChoose: (index: number) => void;
  format: (value: number) => string;
  formatAxis: (value: number) => string;
  label: string;
}) {
  const reduced = usePrefersReducedMotion();
  const chosenKey = rows[chosen]?.key;
  return (
    <div className="h-56 w-full" role="img" aria-label={label}>
      <BarChart
        responsive
        style={GRAPH_STYLE}
        data={rows}
        margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
        barCategoryGap="18%"
        onClick={(state) => {
          const at = state.activeTooltipIndex;
          if (at !== undefined && at !== null && Number.isInteger(Number(at))) {
            onChoose(Number(at));
          }
        }}
        className="cursor-pointer"
      >
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis
          dataKey="key"
          tickFormatter={(key: string) => rows.find((row) => row.key === key)?.tick ?? ''}
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={{ stroke: 'var(--border)' }}
          minTickGap={24}
          interval="preserveStartEnd"
        />
        <YAxis
          tickFormatter={formatAxis}
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          width={52}
          tickCount={4}
        />
        {chosenKey !== undefined ? (
          <ReferenceArea
            x1={chosenKey}
            x2={chosenKey}
            fill="var(--foreground)"
            fillOpacity={0.08}
            stroke="none"
            radius={4}
          />
        ) : null}
        <Tooltip
          cursor={{ fill: 'var(--foreground)', fillOpacity: 0.05 }}
          isAnimationActive={false}
          content={(props) => (
            <HoverNote {...props} format={format} showTotal={series.length > 1} />
          )}
        />
        {series.map((s, n) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.name}
            stackId="all"
            fill={s.color}
            maxBarSize={24}
            // The top of the stack is rounded; the baseline end stays square.
            radius={n === series.length - 1 ? [4, 4, 0, 0] : 0}
            isAnimationActive={!reduced}
            animationDuration={600}
            animationBegin={n * 80}
          />
        ))}
      </BarChart>
    </div>
  );
}

/** One figure over time as a line on a soft wash, with a dot for each point. */
export function HistoryGraph({
  rows,
  dataKey,
  name,
  format,
  formatAxis,
  label,
}: {
  rows: GraphRow[];
  dataKey: string;
  name: string;
  format: (value: number) => string;
  formatAxis: (value: number) => string;
  label: string;
}) {
  const reduced = usePrefersReducedMotion();
  const wash = useId();
  const color = trendColor(rows.map((row) => Number(row[dataKey])));
  return (
    <div className="h-56 w-full" role="img" aria-label={label}>
      <AreaChart
        responsive
        style={GRAPH_STYLE}
        data={rows}
        margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
      >
        <defs>
          <linearGradient id={wash} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis
          dataKey="key"
          tickFormatter={(key: string) => rows.find((row) => row.key === key)?.tick ?? ''}
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={{ stroke: 'var(--border)' }}
          minTickGap={24}
          interval="preserveStartEnd"
          padding={{ left: 12, right: 12 }}
        />
        <YAxis
          tickFormatter={formatAxis}
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          width={52}
          tickCount={4}
        />
        <Tooltip
          cursor={{ stroke: 'var(--muted-foreground)', strokeWidth: 1 }}
          isAnimationActive={false}
          content={(props) => <HoverNote {...props} format={format} showTotal={false} />}
        />
        <Area
          type="monotone"
          dataKey={dataKey}
          name={name}
          stroke={color}
          strokeWidth={2}
          fill={`url(#${wash})`}
          dot={
            rows.length <= 12 ? { r: 3, fill: color, stroke: 'var(--card)', strokeWidth: 2 } : false
          }
          activeDot={{ r: 4, fill: color, stroke: 'var(--card)', strokeWidth: 2 }}
          isAnimationActive={!reduced}
          animationDuration={900}
        />
      </AreaChart>
    </div>
  );
}
