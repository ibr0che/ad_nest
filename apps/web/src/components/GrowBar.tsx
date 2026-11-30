import { useEffect, useState, type CSSProperties } from 'react';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { cn } from '@/lib/utils';

/** A meter/bar fill that grows in from 0 on every mount (so it replays on each page visit). */
export function GrowBar({
  percent,
  className,
  trackClassName,
  color,
}: {
  percent: number;
  className?: string;
  trackClassName?: string;
  /** The fill's colour (a CSS colour, such as one from usageColor); the main colour if absent. */
  color?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const clamped = Math.max(0, Math.min(100, percent));
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (reduced) return;
    let growFrame = 0;
    const resetFrame = requestAnimationFrame(() => {
      setWidth(0);
      growFrame = requestAnimationFrame(() => setWidth(clamped));
    });
    return () => {
      cancelAnimationFrame(resetFrame);
      cancelAnimationFrame(growFrame);
    };
  }, [clamped, reduced]);

  const shown = reduced ? clamped : width;

  return (
    <div className={cn('h-2 overflow-hidden rounded-full bg-foreground/10', trackClassName)}>
      <div
        className={cn(
          'h-full rounded-full bg-primary transition-[width] duration-700 ease-out',
          // A given colour arrives as a CSS variable, so it can be any CSS colour (color-mix too).
          color && 'bg-(--bar-fill)',
          className,
        )}
        style={{ width: `${shown}%`, ...(color ? { '--bar-fill': color } : {}) } as CSSProperties}
      />
    </div>
  );
}
