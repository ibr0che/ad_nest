import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';

/**
 * AdNest's signature: a few offset, open contour lines that loosely suggest a nest. Drawn
 * here in plain SVG with the theme's colours, so it costs no request and follows dark mode.
 * Decoration only: hidden from assistive technology. `nest-line` (index.css) lets the lines
 * settle into place once; with reduced motion they are drawn in place.
 */
const LINES = [
  { d: 'M14 96C40 148 196 150 226 92', tone: 'text-foreground/30', dx: -10, dy: 6 },
  { d: 'M28 80C64 132 184 136 214 74', tone: 'text-brand', dx: 8, dy: -6 },
  { d: 'M4 110C70 130 150 134 236 102', tone: 'text-foreground/20', dx: -6, dy: 10 },
  { d: 'M44 66C92 110 168 108 198 58', tone: 'text-foreground/30', dx: 12, dy: -4 },
  { d: 'M66 124C104 144 150 144 184 120', tone: 'text-foreground/15', dx: -4, dy: 8 },
] as const;

export function NestMark({
  className,
  fragment = false,
}: {
  className?: string;
  /** A smaller piece of the mark (two lines), for an empty state. */
  fragment?: boolean;
}) {
  const lines = fragment ? LINES.slice(0, 2) : LINES;
  return (
    <svg
      viewBox="0 0 240 160"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('pointer-events-none select-none', className)}
    >
      {lines.map((line) => (
        <path
          key={line.d}
          d={line.d}
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          className={cn('nest-line', line.tone)}
          style={{ '--nest-dx': `${line.dx}px`, '--nest-dy': `${line.dy}px` } as CSSProperties}
        />
      ))}
    </svg>
  );
}
