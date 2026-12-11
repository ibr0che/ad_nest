import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';

type MetricProps = {
  title: string;
  icon: ReactNode;
  /** The number to show. Omit and pass `display` for non-numeric values. */
  value?: number;
  /** Formats the number for display, e.g. currency or "n/total". Defaults to a rounded integer. */
  format?: (value: number) => string;
  /** Overrides the value entirely — for things like "Not set" that aren't a count. */
  display?: ReactNode;
  caption?: ReactNode;
  /** A small chart under the figures (a `Sparkline` or a `SegmentedBar`). */
  chart?: ReactNode;
};

/**
 * A single stat tile: title, tinted icon chip, value, caption. The value is shown as it is,
 * never counted up from zero (the owner's choice, 2026-11-30).
 */
export function Metric({ title, icon, value, format, display, caption, chart }: MetricProps) {
  const shown =
    display ?? (value !== undefined ? (format ?? ((n) => String(Math.round(n))))(value) : null);

  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{title}</span>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
          {icon}
        </span>
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-balance text-figure tabular-nums">
        {shown}
      </div>
      {caption ? <div className="mt-1 text-xs text-muted-foreground">{caption}</div> : null}
      {/* At the bottom of the tile, so a row of tiles lines its charts up. */}
      {chart ? <div className="mt-auto pt-3">{chart}</div> : null}
    </Card>
  );
}
