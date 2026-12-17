import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

type MetricProps = {
  title: string;
  icon?: ReactNode;
  /** The number to show. Omit and pass `display` for non-numeric values. */
  value?: number;
  /** Formats the number for display, e.g. currency or "n/total". Defaults to a rounded integer. */
  format?: (value: number) => string;
  /** Overrides the value entirely — for things like "Not set" that aren't a count. */
  display?: ReactNode;
  caption?: ReactNode;
  /** A small chart under the figures (a `Sparkline` or a `SegmentedBar`). */
  chart?: ReactNode;
  /** Where the figure is explained: the whole tile becomes that link. No links in `caption` then. */
  to?: string;
};

/**
 * A single stat tile: title, value, caption, and an icon when it helps. The value is shown as
 * it is, never counted up from zero (the owner's choice, 2026-11-30).
 */
export function Metric({ title, icon, value, format, display, caption, chart, to }: MetricProps) {
  const shown =
    display ?? (value !== undefined ? (format ?? ((n) => String(Math.round(n))))(value) : null);

  const body = (
    <Card
      className={cn(
        'h-full gap-0 p-5',
        to && 'press transition-colors group-hover/metric:border-foreground/40',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-muted-foreground">{title}</span>
        {icon ? (
          <span className="flex size-5 shrink-0 items-center justify-center text-(--icon) [&>svg]:size-5">
            {icon}
          </span>
        ) : null}
      </div>
      <div className="mt-2 text-[1.75rem] leading-tight font-semibold tracking-tight text-balance tabular-nums">
        {shown}
      </div>
      {caption ? <div className="mt-1 text-xs text-muted-foreground">{caption}</div> : null}
      {/* At the bottom of the tile, so a row of tiles lines its charts up. */}
      {chart ? <div className="mt-auto pt-3">{chart}</div> : null}
    </Card>
  );

  return to ? (
    <Link
      to={to}
      className="group/metric block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {body}
    </Link>
  ) : (
    body
  );
}
