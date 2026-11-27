import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { useCountUp } from '@/hooks/useCountUp';
import { cn } from '@/lib/utils';

const TONES = {
  primary: 'bg-primary/20 text-primary',
  teal: 'bg-chart-2/25 text-chart-2',
  coral: 'bg-destructive/18 text-destructive',
  ochre: 'bg-chart-3/35 text-foreground',
} as const;

type MetricProps = {
  title: string;
  icon: ReactNode;
  /** A number to animate (count up) on every mount. Omit and pass `display` for non-numeric values. */
  value?: number;
  /** Formats the animated number for display, e.g. currency or "n/total". Defaults to a rounded integer. */
  format?: (value: number) => string;
  /** Overrides the animated value entirely — for things like "Not set" that aren't a count. */
  display?: ReactNode;
  caption?: ReactNode;
  tone?: keyof typeof TONES;
  /**
   * False shows the number as it is, with no count-up. For a tile on a page people open
   * often, where counting from zero on every visit gets in the way.
   */
  animate?: boolean;
};

/** A single stat tile: title, tinted icon chip, a value that counts up on every visit, caption. */
export function Metric({
  title,
  icon,
  value,
  format,
  display,
  caption,
  tone = 'primary',
  animate = true,
}: MetricProps) {
  const animated = useCountUp(value ?? 0, undefined, animate);
  const shown =
    display ?? (value !== undefined ? (format ?? ((n) => String(Math.round(n))))(animated) : null);

  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{title}</span>
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-full',
            TONES[tone],
          )}
        >
          {icon}
        </span>
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-balance tabular-nums">
        {shown}
      </div>
      {caption ? <div className="mt-1 text-xs text-muted-foreground">{caption}</div> : null}
    </Card>
  );
}
