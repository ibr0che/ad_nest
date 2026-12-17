import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';

/**
 * A meter/bar fill. The fill has its final width from the first frame and grows into it once,
 * by transform (`grow-x` in index.css), when it appears; a refetch with a new figure moves it
 * without replaying the growth. Reduced motion shows the finished bar.
 */
export function GrowBar({
  percent,
  className,
  trackClassName,
  color,
}: {
  percent: number;
  className?: string;
  trackClassName?: string;
  /** The fill's colour (any CSS colour); the main colour if absent. */
  color?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className={cn('h-2 overflow-hidden rounded-full bg-secondary', trackClassName)}>
      <div
        className={cn(
          'grow-x h-full rounded-full bg-primary',
          // A given colour arrives as a CSS variable, so it can be any CSS colour (color-mix too).
          color && 'bg-(--bar-fill)',
          className,
        )}
        style={{ width: `${clamped}%`, ...(color ? { '--bar-fill': color } : {}) } as CSSProperties}
      />
    </div>
  );
}
